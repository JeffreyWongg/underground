//! The `connections` stream (docs/CONTRACTS.md): every remote socket, its
//! destination (DB-IP Lite, offline) and its traffic (nettop, every 2 s).
//!
//! Sockets come from `proc_pidfdinfo` for our own user's processes. For the
//! processes macOS won't show us that way (root and other users'), nettop's
//! own socket list fills in, so system daemons still get roads.

use std::collections::{BTreeMap, HashMap};
use std::net::IpAddr;

use serde::Serialize;

use super::geo::Geo;
use super::sockets;
use super::traffic::{Sample, TrafficReader};
use crate::collector::watches::Moved;

#[derive(Debug, Clone, Serialize, serde::Deserialize, PartialEq)]
pub struct DestinationOut {
    pub destination_id: String,
    pub org: Option<String>,
    pub country_code: Option<String>,
    /// Direction from the home city to the destination's country (0 = north, clockwise).
    /// `null` for local and unknown destinations and countries without a position.
    pub bearing_deg: Option<f32>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ConnectionOut {
    pub pid: u32,
    pub destination_id: String,
    pub remote_ip: String,
    pub remote_port: u16,
    pub protocol: &'static str,
    /// In + out. `null` when nettop isn't running.
    pub bytes_per_s: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Connections {
    pub at_unix_ms: u64,
    pub destinations: Vec<DestinationOut>,
    pub connections: Vec<ConnectionOut>,
}

type Key = (u32, &'static str, IpAddr, u16);

/// The home city until settings can change it (docs/CONTRACTS.md: default Toronto).
pub const HOME: (f32, f32) = (43.65, -79.38);

/// Initial great-circle bearing from `from` to `to` (degrees latitude, longitude), 0-360.
pub fn bearing_deg(from: (f32, f32), to: (f32, f32)) -> f32 {
    let (p1, p2) = ((from.0 as f64).to_radians(), (to.0 as f64).to_radians());
    let dl = ((to.1 - from.1) as f64).to_radians();
    let y = dl.sin() * p2.cos();
    let x = p1.cos() * p2.sin() - p1.sin() * p2.cos() * dl.cos();
    (y.atan2(x).to_degrees().rem_euclid(360.0)) as f32
}

pub struct Network {
    geo: Geo,
    traffic: Option<TrafficReader>,
    last: Option<Sample>,
    dest_cache: HashMap<IpAddr, super::geo::Destination>,
    /// Bytes moved since the last call, when nettop had a new sample.
    moved: Option<Vec<Moved>>,
}

impl Network {
    /// Second value: features that are off (`geoip`, `asn`, `traffic`) with why.
    pub fn start() -> (Self, Vec<(&'static str, String)>) {
        let (geo, problems) = Geo::open();
        let mut off: Vec<(&'static str, String)> = problems
            .into_iter()
            .map(|p| {
                let (f, m) = p.split_once(": ").unwrap_or(("geoip", &p));
                (if f == "asn" { "asn" } else { "geoip" }, m.to_string())
            })
            .collect();
        let traffic = match TrafficReader::start() {
            Ok(t) => Some(t),
            Err(e) => {
                off.push(("traffic", format!("Can't read network traffic ({e}), so cars run at a steady pace.")));
                None
            }
        };
        (Network { geo, traffic, last: None, dest_cache: HashMap::new(), moved: None }, off)
    }

    /// Traffic since the last call, once per nettop sample.
    pub fn take_moved(&mut self) -> Option<Vec<Moved>> {
        self.moved.take()
    }

    /// Reads every socket of `pids` now. Takes a few milliseconds.
    pub fn read(&mut self, pids: impl IntoIterator<Item = u32>, at_unix_ms: u64) -> Connections {
        if let Some(s) = self.traffic.as_ref().and_then(TrafficReader::poll) {
            self.moved = Some(moved(&s, |ip| self.dest_cache.entry(ip).or_insert_with(|| self.geo.lookup(ip)).destination_id.clone()));
            self.last = Some(s);
        }
        let mut seen: Vec<Key> = Vec::new();
        let mut hidden: Vec<u32> = Vec::new();
        for pid in pids {
            match sockets::of_process(pid) {
                Some(list) => seen.extend(list.into_iter().map(|s| (s.pid, s.protocol, s.remote_ip, s.remote_port))),
                None => hidden.push(pid),
            }
        }
        // Processes we can't read ourselves: take nettop's word for their sockets.
        if let Some(sample) = &self.last {
            hidden.sort_unstable();
            for c in &sample.connections {
                if let (Ok(_), Some(ip), Some(port)) = (hidden.binary_search(&c.pid), c.remote_ip, c.remote_port)
                    && port != 0
                {
                    seen.push((c.pid, c.protocol, ip, port));
                }
            }
        }
        if self.dest_cache.len() > 20_000 {
            self.dest_cache.clear();
        }
        let geo = &self.geo;
        let cache = &mut self.dest_cache;
        build(seen, self.last.as_ref(), |ip| cache.entry(ip).or_insert_with(|| geo.lookup(ip)).clone(), at_unix_ms)
    }
}

/// Bytes by process, and by process and destination (for the watches).
fn moved(s: &Sample, mut destination: impl FnMut(IpAddr) -> String) -> Vec<Moved> {
    let mut out: Vec<Moved> =
        s.processes.iter().map(|(pid, (i, o))| Moved { pid: *pid, destination_id: None, bytes_in: *i, bytes_out: *o }).collect();
    for c in s.connections.iter().filter(|c| c.bytes_in + c.bytes_out > 0) {
        if let Some(ip) = c.remote_ip {
            out.push(Moved { pid: c.pid, destination_id: Some(destination(ip)), bytes_in: c.bytes_in, bytes_out: c.bytes_out });
        }
    }
    out
}

/// Pure part: merges duplicate sockets, attaches traffic and destinations.
fn build(
    sockets: Vec<Key>,
    traffic: Option<&Sample>,
    mut lookup: impl FnMut(IpAddr) -> super::geo::Destination,
    at_unix_ms: u64,
) -> Connections {
    // Bytes per socket key from nettop (several sockets to one place add up).
    let mut bytes: HashMap<Key, u64> = HashMap::new();
    if let Some(t) = traffic {
        for c in &t.connections {
            if let (Some(ip), Some(port)) = (c.remote_ip, c.remote_port) {
                *bytes.entry((c.pid, c.protocol, ip, port)).or_default() += c.bytes_in + c.bytes_out;
            }
        }
    }
    let mut merged: BTreeMap<Key, ()> = BTreeMap::new();
    for k in sockets {
        merged.insert(k, ());
    }
    let mut dests: BTreeMap<String, DestinationOut> = BTreeMap::new();
    let mut connections = Vec::with_capacity(merged.len());
    for (k @ (pid, protocol, ip, port), ()) in merged {
        let d = lookup(ip);
        let bytes_per_s = traffic.map(|t| {
            let b = bytes.get(&k).copied().unwrap_or(0) as f64;
            if t.secs > 0.0 { b / t.secs } else { 0.0 }
        });
        dests.entry(d.destination_id.clone()).or_insert_with(|| DestinationOut {
            destination_id: d.destination_id.clone(),
            org: d.org.clone(),
            country_code: d.country_code.clone(),
            bearing_deg: d.country_code.as_deref().and_then(super::countries::position).map(|to| bearing_deg(HOME, to)),
        });
        connections.push(ConnectionOut {
            pid,
            destination_id: d.destination_id,
            remote_ip: ip.to_string(),
            remote_port: port,
            protocol,
            bytes_per_s,
        });
    }
    Connections { at_unix_ms, destinations: dests.into_values().collect(), connections }
}

#[cfg(test)]
mod tests {
    use super::super::geo::Destination;
    use super::super::traffic::Conn;
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    fn fake(ip: IpAddr) -> Destination {
        let doc = ip.to_string().starts_with("198.51.100.");
        Destination {
            destination_id: if doc { "AS64500".into() } else { "local".into() },
            org: doc.then(|| "Example Org".into()),
            country_code: doc.then(|| "CA".into()),
        }
    }

    #[test]
    fn merges_duplicates_and_groups_destinations() {
        let s = vec![
            (10, "tcp", ip("198.51.100.5"), 443),
            (10, "tcp", ip("198.51.100.5"), 443),
            (11, "tcp", ip("198.51.100.9"), 443),
            (12, "udp", ip("192.168.1.1"), 53),
        ];
        let c = build(s, None, fake, 7);
        assert_eq!(c.connections.len(), 3);
        assert_eq!(c.destinations.len(), 2);
        assert!(c.connections.iter().all(|c| c.bytes_per_s.is_none()));
        let d = c.destinations.iter().find(|d| d.destination_id == "AS64500").unwrap();
        assert_eq!(d.org.as_deref(), Some("Example Org"));
        // CA's position is north-west of Toronto.
        let b = d.bearing_deg.expect("CA has a position");
        assert!((270.0..360.0).contains(&b), "{b}");
        let local = c.destinations.iter().find(|d| d.destination_id == "local").unwrap();
        assert_eq!(local.bearing_deg, None);
    }

    #[test]
    fn bearings() {
        let near = |a: f32, b: f32| (a - b).abs() < 0.01 || (a - b).abs() > 359.99;
        assert!(near(bearing_deg((0.0, 0.0), (10.0, 0.0)), 0.0));
        assert!(near(bearing_deg((0.0, 0.0), (0.0, 10.0)), 90.0));
        assert!(near(bearing_deg((0.0, 0.0), (-10.0, 0.0)), 180.0));
        assert!(near(bearing_deg((0.0, 0.0), (0.0, -10.0)), 270.0));
        // Toronto to Germany heads north-east; to Brazil south-east; to Japan over the pole (north-west).
        let to = |cc| bearing_deg(HOME, super::super::countries::position(cc).unwrap());
        assert!((30.0..70.0).contains(&to("DE")), "{}", to("DE"));
        assert!((120.0..170.0).contains(&to("BR")), "{}", to("BR"));
        assert!((300.0..360.0).contains(&to("JP")), "{}", to("JP"));
    }

    #[test]
    fn country_table_is_sorted_and_findable() {
        use super::super::countries::{position, POSITIONS};
        assert!(POSITIONS.windows(2).all(|w| w[0].0 < w[1].0));
        assert!(position("US").is_some() && position("SG").is_none() && position("ZZ").is_none());
    }

    #[test]
    fn traffic_per_socket_from_nettop() {
        let conn = |pid, ipv: &str, port, i, o| Conn {
            pid,
            local: String::new(),
            protocol: "tcp",
            remote_ip: Some(ip(ipv)),
            remote_port: Some(port),
            bytes_in: i,
            bytes_out: o,
        };
        let sample = Sample {
            secs: 2.0,
            processes: HashMap::new(),
            connections: vec![conn(10, "198.51.100.5", 443, 3000, 1000), conn(10, "198.51.100.5", 443, 500, 500)],
        };
        let c = build(vec![(10, "tcp", ip("198.51.100.5"), 443), (11, "tcp", ip("198.51.100.9"), 443)], Some(&sample), fake, 0);
        let by = |pid| c.connections.iter().find(|c| c.pid == pid).unwrap().bytes_per_s;
        assert_eq!(by(10), Some(2500.0));
        assert_eq!(by(11), Some(0.0), "no traffic seen: zero, not unknown");
    }
}
