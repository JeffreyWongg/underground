//! One moment of history as one line of JSON holding only what changed since the line before
//! (docs/specs/2026-12-28-history.md). A key line starts from nothing, so reading can begin there.
//!
//! The writer keeps its picture of the past by applying its own lines, exactly as a reader will,
//! so the two can't drift apart. Values are the measured ones; a change too small for the drawing
//! to show isn't written.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::collector::net::network::{ConnectionOut, Connections, DestinationOut};
use crate::collector::record::{District, Kind, ProcessRecord, Vitals};

/// Memory and rates are written again once they're this far from the last written value.
const STEP: f64 = 0.02;
/// Rates under this are drawn as nothing.
const QUIET_RATE: f64 = 4096.0;

/// A process record without field names (they'd be most of the file).
#[derive(Serialize, Deserialize)]
struct Rec(u32, u32, String, String, Kind, District, u32, Option<u32>, Numbers, Option<u32>, Option<u64>, bool);
/// CPU, memory, disk read, disk write.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
struct Numbers(Option<f32>, Option<u64>, Option<u64>, Option<u64>);
/// Number within the file, pid, destination, address, port, is it UDP, bytes a second.
#[derive(Serialize, Deserialize)]
struct Conn(u32, u32, String, String, u16, bool, Option<f64>);

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Line {
    pub t: u64,
    /// Forget everything before this line.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    key: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    new: Vec<Rec>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    gone: Vec<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    now: Vec<(u32, Numbers)>,
    #[serde(skip_serializing_if = "Map::is_empty")]
    vitals: Map<String, Value>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    dest: Vec<DestinationOut>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    conn: Vec<Conn>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rate: Vec<(u32, Option<f64>)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    closed: Vec<u32>,
}

/// CONTRACTS.md `history_frame`.
#[derive(Debug, Clone, Serialize)]
pub struct Frame {
    pub at_unix_ms: u64,
    pub processes: Vec<ProcessRecord>,
    pub vitals: Option<Value>,
    pub connections: Connections,
}

/// Everything known at one moment, built up line by line.
#[derive(Default, Clone)]
pub struct State {
    pub at: u64,
    records: HashMap<u32, ProcessRecord>,
    vitals: Map<String, Value>,
    dests: BTreeMap<String, DestinationOut>,
    conns: BTreeMap<u32, ConnectionOut>,
    next_conn: u32,
}

fn numbers(r: &ProcessRecord) -> Numbers {
    Numbers(r.cpu_percent, r.memory_bytes, r.disk_read_bytes_per_s, r.disk_write_bytes_per_s)
}

fn moved(a: Option<f64>, b: Option<f64>, quiet: f64) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => !(a < quiet && b < quiet) && (a - b).abs() > a.abs().max(b.abs()) * STEP,
        (a, b) => a.is_some() != b.is_some(),
    }
}

fn worth_writing(a: Numbers, b: Numbers) -> bool {
    let f = |v: Option<u64>| v.map(|v| v as f64);
    a.0.map(f32::round) != b.0.map(f32::round) || moved(f(a.1), f(b.1), 0.0) || moved(f(a.2), f(b.2), QUIET_RATE) || moved(f(a.3), f(b.3), QUIET_RATE)
}

/// Same process, same place in the city. Anything else is written out whole again.
fn same(a: &ProcessRecord, b: &ProcessRecord) -> bool {
    a.ppid == b.ppid && a.started_at_unix_s == b.started_at_unix_s && a.group_id == b.group_id && a.terminal_id == b.terminal_id
        && a.restricted == b.restricted && a.kind == b.kind && a.district == b.district && a.name == b.name && a.exe_path == b.exe_path
}

/// Core loads to a whole percent, temperatures and watts to a tenth: they jitter every second.
fn calm(v: Value) -> Value {
    match v {
        Value::Number(n) if n.is_f64() => {
            let f = n.as_f64().unwrap_or(0.0);
            serde_json::json!((f * 10.0).round() / 10.0)
        }
        Value::Array(a) => Value::Array(a.into_iter().map(calm).collect()),
        Value::Object(mut o) => {
            if let Some(p) = o.get("percent").and_then(Value::as_f64) {
                o.insert("percent".into(), serde_json::json!(p.round() as u64));
            }
            Value::Object(o)
        }
        v => v,
    }
}

impl State {
    /// The line that takes this state to the given moment, applied to itself. `key` starts afresh.
    pub fn advance(&mut self, at: u64, key: bool, records: &HashMap<u32, ProcessRecord>, vitals: Option<&Vitals>, connections: Option<&Connections>) -> Line {
        if key {
            *self = State::default();
        }
        let mut line = Line { t: at, key, ..Default::default() };
        for r in records.values() {
            match self.records.get(&r.pid) {
                Some(b) if same(b, r) => {
                    if worth_writing(numbers(b), numbers(r)) {
                        line.now.push((r.pid, numbers(r)));
                    }
                }
                _ => {
                    let r = r.clone();
                    let n = numbers(&r);
                    line.new.push(Rec(r.pid, r.ppid, r.name, r.exe_path, r.kind, r.district, r.group_id, r.terminal_id, n, r.threads, r.started_at_unix_s, r.restricted));
                }
            }
        }
        line.gone = self.records.keys().filter(|p| !records.contains_key(p)).copied().collect();

        if let Some(Value::Object(o)) = vitals.and_then(|v| serde_json::to_value(v).ok()) {
            line.vitals = o.into_iter().map(|(k, v)| (k, calm(v))).filter(|(k, v)| k != "at_unix_ms" && self.vitals.get(k) != Some(v)).collect();
        }
        if let Some(c) = connections {
            self.connections(c, &mut line);
        }
        // Go through JSON's own rounding, so writer and reader hold the very same numbers.
        self.apply(&line);
        line
    }

    fn connections(&mut self, c: &Connections, line: &mut Line) {
        line.dest = c.destinations.iter().filter(|d| self.dests.get(&d.destination_id) != Some(d)).cloned().collect();
        // A process can hold several sockets to one address: match them up one for one.
        type Key<'a> = (u32, &'a str, &'a str, u16, &'a str);
        fn key(x: &ConnectionOut) -> Key<'_> {
            (x.pid, &x.destination_id, &x.remote_ip, x.remote_port, x.protocol)
        }
        let mut open: HashMap<Key, Vec<u32>> = HashMap::new();
        for (id, x) in self.conns.iter().rev() {
            open.entry(key(x)).or_default().push(*id);
        }
        let mut next = self.next_conn;
        for x in &c.connections {
            match open.get_mut(&key(x)).and_then(Vec::pop) {
                Some(id) => {
                    if moved(self.conns[&id].bytes_per_s, x.bytes_per_s, 1024.0) {
                        line.rate.push((id, x.bytes_per_s.map(f64::round)));
                    }
                }
                None => {
                    line.conn.push(Conn(next, x.pid, x.destination_id.clone(), x.remote_ip.clone(), x.remote_port, x.protocol == "udp", x.bytes_per_s.map(f64::round)));
                    next += 1;
                }
            }
        }
        line.closed = open.into_values().flatten().collect();
    }

    pub fn apply(&mut self, line: &Line) {
        if line.key {
            *self = State::default();
        }
        self.at = line.t;
        for p in &line.gone {
            self.records.remove(p);
        }
        for Rec(pid, ppid, name, exe_path, kind, district, group_id, terminal_id, n, threads, started_at_unix_s, restricted) in &line.new {
            let r = ProcessRecord {
                pid: *pid,
                ppid: *ppid,
                name: name.clone(),
                exe_path: exe_path.clone(),
                kind: *kind,
                district: *district,
                group_id: *group_id,
                terminal_id: *terminal_id,
                container_id: None,
                cpu_percent: n.0,
                memory_bytes: n.1,
                threads: *threads,
                disk_read_bytes_per_s: n.2,
                disk_write_bytes_per_s: n.3,
                started_at_unix_s: *started_at_unix_s,
                restricted: *restricted,
            };
            self.records.insert(*pid, r);
        }
        for (pid, n) in &line.now {
            if let Some(r) = self.records.get_mut(pid) {
                (r.cpu_percent, r.memory_bytes, r.disk_read_bytes_per_s, r.disk_write_bytes_per_s) = (n.0, n.1, n.2, n.3);
            }
        }
        self.vitals.extend(line.vitals.clone());
        for d in &line.dest {
            self.dests.insert(d.destination_id.clone(), d.clone());
        }
        for Conn(id, pid, dest, ip, port, udp, rate) in &line.conn {
            let protocol = if *udp { "udp" } else { "tcp" };
            let c = ConnectionOut { pid: *pid, destination_id: dest.clone(), remote_ip: ip.clone(), remote_port: *port, protocol, bytes_per_s: *rate };
            self.conns.insert(*id, c);
            self.next_conn = self.next_conn.max(id + 1);
        }
        for (id, rate) in &line.rate {
            if let Some(c) = self.conns.get_mut(id) {
                c.bytes_per_s = *rate;
            }
        }
        for id in &line.closed {
            self.conns.remove(id);
        }
    }

    pub fn frame(&self) -> Frame {
        let mut processes: Vec<ProcessRecord> = self.records.values().cloned().collect();
        processes.sort_by_key(|r| r.pid);
        let connections: Vec<ConnectionOut> = self.conns.values().cloned().collect();
        // A company stays known after its last connection closes, but it isn't in the picture then.
        let destinations = self.dests.values().filter(|d| connections.iter().any(|c| c.destination_id == d.destination_id)).cloned().collect();
        let vitals = (!self.vitals.is_empty()).then(|| {
            let mut v = self.vitals.clone();
            v.insert("at_unix_ms".into(), self.at.into());
            Value::Object(v)
        });
        Frame { at_unix_ms: self.at, processes, vitals, connections: Connections { at_unix_ms: self.at, destinations, connections } }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn rec(pid: u32, cpu: f32, memory: u64) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid: 1,
            name: format!("p{pid}"),
            exe_path: format!("/bin/p{pid}"),
            kind: Kind::App,
            district: District::Dev,
            group_id: pid,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(cpu),
            memory_bytes: Some(memory),
            threads: Some(3),
            disk_read_bytes_per_s: Some(0),
            disk_write_bytes_per_s: None,
            started_at_unix_s: Some(100),
            restricted: false,
        }
    }

    pub fn city(list: &[ProcessRecord]) -> HashMap<u32, ProcessRecord> {
        list.iter().map(|r| (r.pid, r.clone())).collect()
    }

    fn conn(pid: u32, dest: &str, rate: f64) -> ConnectionOut {
        ConnectionOut { pid, destination_id: dest.into(), remote_ip: "192.0.2.1".into(), remote_port: 443, protocol: "tcp", bytes_per_s: Some(rate) }
    }

    fn net(list: Vec<ConnectionOut>) -> Connections {
        let destinations = list.iter().map(|c| c.destination_id.clone()).collect::<std::collections::BTreeSet<_>>();
        let destinations = destinations.into_iter().map(|d| DestinationOut { org: Some(d.clone()), destination_id: d, country_code: None, bearing_deg: Some(259.28363) }).collect();
        Connections { at_unix_ms: 0, destinations, connections: list }
    }

    /// Writes the moments, reads the text back, and returns both ends' last picture.
    fn there_and_back(moments: &[(HashMap<u32, ProcessRecord>, Option<Vitals>, Connections)]) -> (State, State, Vec<String>) {
        let (mut w, mut r, mut text) = (State::default(), State::default(), Vec::new());
        for (i, (p, v, c)) in moments.iter().enumerate() {
            let s = serde_json::to_string(&w.advance(i as u64, i == 0, p, v.as_ref(), Some(c))).unwrap();
            r.apply(&serde_json::from_str(&s).unwrap());
            assert_eq!(serde_json::to_value(w.frame()).unwrap(), serde_json::to_value(r.frame()).unwrap(), "after {s}");
            text.push(s);
        }
        (w, r, text)
    }

    #[test]
    fn what_comes_back_is_what_went_in() {
        let v = |t: f32| Some(Vitals { cpu_temp_c: Some(t), battery_percent: Some(50.0), on_charger: Some(false), ..Default::default() });
        let reparented = ProcessRecord { ppid: 9, group_id: 9, ..rec(3, 0.0, 10) };
        let (_, r, text) = there_and_back(&[
            (city(&[rec(1, 0.0, 1000), rec(2, 33.3, 1000), rec(3, 0.0, 10)]), v(60.0), net(vec![conn(1, "A", 0.0), conn(1, "A", 5000.0)])),
            (city(&[rec(1, 0.0, 1000), rec(2, 80.0, 9000), rec(3, 0.0, 10)]), v(60.0), net(vec![conn(1, "A", 0.0), conn(1, "A", 9000.0)])),
            (city(&[rec(2, 80.0, 9000), rec(4, 1.0, 5), reparented.clone()]), v(71.26), net(vec![conn(2, "B", 7.0), conn(1, "A", 9000.0)])),
        ]);
        let f = r.frame();
        assert_eq!(f.processes, vec![rec(2, 80.0, 9000), reparented, rec(4, 1.0, 5)]);
        let mut rates: Vec<_> = f.connections.connections.iter().map(|c| (c.pid, c.destination_id.as_str(), c.bytes_per_s.unwrap())).collect();
        rates.sort_by_key(|r| r.0);
        assert_eq!((rates[0].0, rates[0].1, rates[1]), (1, "A", (2, "B", 7.0)));
        assert_eq!(rates.len(), 2);
        assert_eq!(f.vitals.unwrap()["cpu_temp_c"], 71.3);
        assert!(!text[1].contains("battery"), "unchanged vitals aren't written again: {}", text[1]);
    }

    #[test]
    fn nothing_changed_is_next_to_nothing_and_slow_drift_still_shows() {
        let moments: Vec<_> = (0..200u64).map(|i| (city(&[rec(1, 0.2, 1_000_000 + i * 1000)]), None, net(vec![]))).collect();
        let (_, r, text) = there_and_back(&moments);
        assert_eq!(text[1], r#"{"t":1}"#);
        let got = r.frame().processes[0].memory_bytes.unwrap() as f64;
        assert!((got / 1_199_000.0 - 1.0).abs() < 0.021, "within a step of the truth: {got}");
    }

    #[test]
    fn a_key_line_forgets_what_came_before() {
        let mut w = State::default();
        w.advance(0, true, &city(&[rec(1, 0.0, 1)]), None, None);
        let key = w.advance(1, true, &city(&[rec(2, 0.0, 1)]), None, None);
        let mut r = State::default();
        r.apply(&key);
        assert_eq!(r.frame().processes, vec![rec(2, 0.0, 1)]);
        assert_eq!(w.frame().processes, r.frame().processes);
    }

    #[test]
    fn no_arguments_or_environment_can_get_in() {
        let mut w = State::default();
        let v: Value = serde_json::to_value(w.advance(0, true, &city(&[rec(1, 0.0, 1)]), None, None)).unwrap();
        assert_eq!(v["new"][0].as_array().unwrap().len(), 12, "a new field in the saved record needs a privacy look");
    }
}
