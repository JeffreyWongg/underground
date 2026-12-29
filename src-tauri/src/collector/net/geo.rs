//! Offline lookups from a remote address to a destination: the organisation
//! (ASN) and country, from DB-IP's free Lite databases (CC BY 4.0, attribution
//! to DB-IP.com required; see resources/geo/README.md). Never an online lookup.
//!
//! Files are found in `$UNDERGROUND_GEO_DIR`, then the app bundle's
//! Resources/geo, then src-tauri/resources/geo (development). Either database
//! may be missing: lookups then fall back (`CC:<country>`, then `unknown`) and
//! the collector sends `feature_off asn` / `geoip`.

use std::net::IpAddr;
use std::path::{Path, PathBuf};

use maxminddb::{geoip2, Reader};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Destination {
    /// `AS<number>`, else `CC:<country>`, else `local` or `unknown` (docs/CONTRACTS.md).
    pub destination_id: String,
    pub org: Option<String>,
    pub country_code: Option<String>,
}

pub struct Geo {
    country: Option<Reader<Vec<u8>>>,
    asn: Option<Reader<Vec<u8>>>,
}

impl Geo {
    /// Opens whatever databases are found. Second value: problems, for feature_off.
    pub fn open() -> (Self, Vec<String>) {
        let dir = find_dir();
        Self::open_in(dir.as_deref())
    }

    pub fn open_in(dir: Option<&Path>) -> (Self, Vec<String>) {
        let mut problems = Vec::new();
        let country = open_newest(dir, "dbip-country-lite-");
        let asn = open_newest(dir, "dbip-asn-lite-");
        if country.is_none() {
            problems.push("geoip: no DB-IP country database found, so destinations have no country.".to_string());
        }
        if asn.is_none() {
            problems.push("asn: no DB-IP ASN database found, so destinations are countries instead of companies.".to_string());
        }
        (Geo { country, asn }, problems)
    }

    pub fn lookup(&self, ip: IpAddr) -> Destination {
        if is_local(ip) {
            return Destination { destination_id: "local".into(), org: None, country_code: None };
        }
        let country_code = self.country.as_ref().and_then(|r| {
            let c: geoip2::Country = r.lookup(ip).ok()?.decode().ok()??;
            c.country.iso_code.map(str::to_string)
        });
        let asn = self.asn.as_ref().and_then(|r| {
            let a: geoip2::Asn = r.lookup(ip).ok()?.decode().ok()??;
            Some((a.autonomous_system_number?, a.autonomous_system_organization.map(str::to_string)))
        });
        let destination_id = match (&asn, &country_code) {
            (Some((n, _)), _) => format!("AS{n}"),
            (None, Some(cc)) => format!("CC:{cc}"),
            _ => "unknown".into(),
        };
        Destination { destination_id, org: asn.and_then(|(_, o)| o), country_code }
    }
}

fn find_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("UNDERGROUND_GEO_DIR") {
        return Some(PathBuf::from(d));
    }
    // Built app: Contents/MacOS/underground -> Contents/Resources/geo
    if let Ok(exe) = std::env::current_exe()
        && let Some(res) = exe.parent().and_then(|p| p.parent()).map(|c| c.join("Resources/geo"))
        && res.is_dir()
    {
        return Some(res);
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/geo");
    dev.is_dir().then_some(dev)
}

/// The newest `<prefix>YYYY-MM.mmdb` in the folder (names sort by date).
fn open_newest(dir: Option<&Path>, prefix: &str) -> Option<Reader<Vec<u8>>> {
    let mut names: Vec<PathBuf> = std::fs::read_dir(dir?)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix) && n.ends_with(".mmdb"))
        })
        .collect();
    names.sort();
    names.into_iter().rev().find_map(|p| Reader::open_readfile(p).ok())
}

/// Addresses that never leave this network: private, loopback, link-local,
/// carrier-grade NAT, multicast, unique-local IPv6.
fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || (o[0] == 100 && (o[1] & 0xc0) == 64)
        }
        IpAddr::V6(v6) => {
            let s = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s & 0xfe00) == 0xfc00
                || (s & 0xffc0) == 0xfe80
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn local_addresses() {
        for s in ["10.0.0.5", "192.168.1.1", "172.16.4.4", "127.0.0.1", "169.254.1.1", "100.64.0.1", "::1", "fe80::1", "fd00::1", "224.0.0.251"] {
            assert!(is_local(ip(s)), "{s}");
        }
        for s in ["8.8.8.8", "100.128.0.1", "2001:4860:4860::8888", "172.32.0.1"] {
            assert!(!is_local(ip(s)), "{s}");
        }
    }

    #[test]
    fn without_databases_everything_is_unknown_or_local() {
        let (g, problems) = Geo::open_in(None);
        assert_eq!(problems.len(), 2);
        assert_eq!(g.lookup(ip("8.8.8.8")).destination_id, "unknown");
        assert_eq!(g.lookup(ip("192.168.0.2")).destination_id, "local");
    }

    /// Runs against the real files when they're present (fetched, not in git).
    #[test]
    fn real_databases_when_present() {
        let (g, problems) = Geo::open();
        if !problems.is_empty() {
            eprintln!("skipped: {problems:?}");
            return;
        }
        // Well-known anycast resolvers, stable for years.
        let google = g.lookup(ip("8.8.8.8"));
        assert_eq!(google.destination_id, "AS15169", "{google:?}");
        assert!(google.org.as_deref().unwrap_or("").contains("Google"), "{google:?}");
        let cf = g.lookup(ip("1.1.1.1"));
        assert_eq!(cf.destination_id, "AS13335", "{cf:?}");
        let v6 = g.lookup(ip("2001:4860:4860::8888"));
        assert_eq!(v6.destination_id, "AS15169", "{v6:?}");
        assert!(g.lookup(ip("8.8.8.8")).country_code.is_some());
    }
}
