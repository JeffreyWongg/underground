//! Recorded scenes (PLAN.md Part 3, "Proof"): real moments on a real Mac, saved so the why chains
//! can be checked against what is known to have happened. `examples/record_scenes` stages and
//! records them; the files are in `src-tauri/scenes/`.
//!
//! The files are public, so nothing personal goes in. Only the staged processes, what they belong
//! to and macOS's own keep their names; every other app becomes "Other app N", home folders become
//! /Users/demo, addresses come from the ranges reserved for documentation, and connections of
//! other apps are left out.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{Value, json};

use super::why::{StopId, Target};
use crate::collector::Latest;
use crate::collector::network::{ConnectionOut, Connections, DestinationOut};
use crate::collector::record::{CityEvent, EventKind, ProcessRecord};

/// Processes kept besides the staged ones: this many of the busiest and of the biggest.
const KEEP_TOP: usize = 40;

pub struct Scene {
    pub name: String,
    /// What was really going on, written by whoever staged it.
    pub what: String,
    pub now_ms: u64,
    pub target: Target,
    /// Who is who among the staged processes: "compiler" -> pid.
    pub roles: BTreeMap<String, u32>,
    pub latest: Latest,
}

/// Everything a pid belongs to: its ancestors and their blocks' apps.
fn belongs(l: &Latest, pid: u32, out: &mut HashSet<u32>) {
    let mut cur = pid;
    while let Some(r) = l.records.get(&cur) {
        out.insert(r.group_id);
        out.extend(r.terminal_id);
        if !out.insert(cur) && cur != r.group_id || r.ppid <= 1 {
            break;
        }
        cur = r.ppid;
    }
}

fn is_macos(path: &str) -> bool {
    // Its apps (Messages, Notes...) would say what the user had open.
    !path.starts_with("/System/Applications/") && ["/System/", "/usr/libexec/", "/usr/sbin/", "/sbin/"].iter().any(|p| path.starts_with(p))
}

/// The scene as it may be saved: only what's needed, with nothing personal in it.
pub fn save(s: &Scene, user: &str) -> Value {
    let l = &s.latest;
    let mut staged = HashSet::new();
    for pid in s.roles.values() {
        belongs(l, *pid, &mut staged);
    }
    let mut keep = staged.clone();
    let mut v: Vec<&ProcessRecord> = l.records.values().collect();
    v.sort_by(|a, b| b.cpu_percent.unwrap_or(0.0).total_cmp(&a.cpu_percent.unwrap_or(0.0)));
    keep.extend(v.iter().take(KEEP_TOP).map(|r| r.pid));
    v.sort_by_key(|r| std::cmp::Reverse(r.memory_bytes.unwrap_or(0)));
    keep.extend(v.iter().take(KEEP_TOP).map(|r| r.pid));
    // A kept process keeps its block's app too, or it would lose its name.
    let apps: Vec<u32> = keep.iter().filter_map(|p| l.records.get(p)).map(|r| r.group_id).collect();
    keep.extend(apps);

    let mut others: HashMap<u32, usize> = HashMap::new();
    let mut records: Vec<ProcessRecord> = l.records.values().filter(|r| keep.contains(&r.pid)).cloned().collect();
    records.sort_by_key(|r| r.pid);
    for r in &mut records {
        r.exe_path = without_temp_folder(&r.exe_path);
        if !staged.contains(&r.pid) && !is_macos(&r.exe_path) {
            let next = others.len() + 1;
            let n = *others.entry(r.group_id).or_insert(next);
            r.name = format!("Other app {n}");
            r.exe_path = format!("/Applications/Other app {n}.app/Contents/MacOS/Other app {n}");
        }
    }
    let ours = |name: &str| s.roles.values().any(|p| l.records.get(p).is_some_and(|r| r.name == name)) || s.roles.contains_key(name);
    let events: Vec<&CityEvent> = l
        .events
        .iter()
        .filter(|e| match &e.kind {
            // Only a tool's name ("cargo"), and unrelated builds are what a chain could wrongly blame.
            EventKind::BuildStarted { .. } | EventKind::BuildFinished { .. } => true,
            EventKind::Spike { pid, .. } => keep.contains(pid) || s.roles.values().any(|p| p == pid),
            EventKind::Crash { process_name, pid, .. } => ours(process_name) || pid.is_some_and(|p| s.roles.values().any(|x| *x == p)),
            EventKind::ContainerUp { .. } | EventKind::ContainerDown { .. } => false,
            EventKind::MemoryPressureChanged { .. } | EventKind::DiskLow { .. } | EventKind::BatteryChanged { .. } => true,
        })
        .collect();
    let connections = l.connections.as_ref().map(|c| {
        let list: Vec<ConnectionOut> = c
            .connections
            .iter()
            .filter(|x| staged.contains(&x.pid))
            .enumerate()
            .map(|(i, x)| {
                let n = i % 250 + 1;
                let remote_ip = if x.remote_ip.contains(':') { format!("2001:db8::{n:x}") } else { format!("192.0.2.{n}") };
                ConnectionOut { remote_ip, ..x.clone() }
            })
            .collect();
        let used: HashSet<&str> = list.iter().map(|x| x.destination_id.as_str()).collect();
        let destinations = c.destinations.iter().filter(|d| used.contains(d.destination_id.as_str())).cloned().collect();
        Connections { at_unix_ms: c.at_unix_ms, destinations, connections: list.clone() }
    });
    let target = match &s.target {
        Target::Building(p) => json!({ "target": "building", "id": p }),
        Target::Event(e) => json!({ "target": "event", "id": e }),
    };
    let out = json!({
        "name": s.name, "what": s.what, "at_unix_ms": s.now_ms, "target": target, "roles": s.roles,
        "records": records, "events": events, "connections": connections,
    });
    scrub(out, user)
}

/// macOS's per-user temporary folder (`/private/var/folders/ab/<id>/T/`) has an id in it.
fn without_temp_folder(path: &str) -> String {
    match path.split_once("/var/folders/").and_then(|(_, rest)| rest.split_once("/T/")) {
        Some((_, rest)) => format!("/tmp/{rest}"),
        None => path.to_string(),
    }
}

/// Replaces the user's name wherever it appears, whatever its case.
fn scrub(v: Value, user: &str) -> Value {
    match v {
        Value::String(s) if !user.is_empty() && s.to_lowercase().contains(&user.to_lowercase()) => {
            let (low, u) = (s.to_lowercase(), user.to_lowercase());
            // Only safe to cut by position when lowercasing kept every byte in place.
            if low.len() != s.len() {
                return Value::String("removed".into());
            }
            let mut out = String::new();
            let mut at = 0;
            while let Some(i) = low[at..].find(&u) {
                out.push_str(&s[at..at + i]);
                out.push_str("demo");
                at += i + u.len();
            }
            out.push_str(&s[at..]);
            Value::String(out)
        }
        Value::Array(a) => Value::Array(a.into_iter().map(|x| scrub(x, user)).collect()),
        Value::Object(o) => Value::Object(o.into_iter().map(|(k, x)| (k, scrub(x, user))).collect()),
        other => other,
    }
}

pub fn load(text: &str) -> Result<Scene, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let missing = |k: &str| format!("scene has no usable {k}");
    let text_of = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| missing(k));
    let target = match (v["target"]["target"].as_str(), &v["target"]["id"]) {
        (Some("building"), id) => Target::Building(id.as_u64().ok_or_else(|| missing("target"))? as u32),
        (Some("event"), id) => Target::Event(id.as_str().ok_or_else(|| missing("target"))?.to_string()),
        _ => return Err(missing("target")),
    };
    let records: Vec<ProcessRecord> = serde_json::from_value(v["records"].clone()).map_err(|e| e.to_string())?;
    let events = v["events"].as_array().ok_or_else(|| missing("events"))?.iter().map(event).collect::<Result<_, _>>()?;
    Ok(Scene {
        name: text_of("name")?,
        what: text_of("what")?,
        now_ms: v["at_unix_ms"].as_u64().ok_or_else(|| missing("at_unix_ms"))?,
        target,
        roles: serde_json::from_value(v["roles"].clone()).map_err(|e| e.to_string())?,
        latest: Latest { records: records.into_iter().map(|r| (r.pid, r)).collect(), events, connections: connections(&v["connections"])? },
    })
}

fn connections(v: &Value) -> Result<Option<Connections>, String> {
    if v.is_null() {
        return Ok(None);
    }
    let destinations: Vec<DestinationOut> = serde_json::from_value(v["destinations"].clone()).map_err(|e| e.to_string())?;
    let list = v["connections"].as_array().ok_or("connections has no list")?;
    let connections = list
        .iter()
        .map(|c| ConnectionOut {
            pid: c["pid"].as_u64().unwrap_or(0) as u32,
            destination_id: c["destination_id"].as_str().unwrap_or("unknown").into(),
            remote_ip: c["remote_ip"].as_str().unwrap_or("").into(),
            remote_port: c["remote_port"].as_u64().unwrap_or(0) as u16,
            protocol: if c["protocol"] == "udp" { "udp" } else { "tcp" },
            bytes_per_s: c["bytes_per_s"].as_f64(),
        })
        .collect();
    Ok(Some(Connections { at_unix_ms: v["at_unix_ms"].as_u64().unwrap_or(0), destinations, connections }))
}

fn event(v: &Value) -> Result<CityEvent, String> {
    let pid = v["pid"].as_u64().map(|p| p as u32);
    let need = || pid.ok_or("event has no pid");
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let kind = match v["type"].as_str().unwrap_or("") {
        "build_started" => EventKind::BuildStarted {
            pid: need()?,
            tool: s("tool"),
            group_id: v["group_id"].as_u64().unwrap_or(0) as u32,
            terminal_id: v["terminal_id"].as_u64().map(|t| t as u32),
        },
        "build_finished" => EventKind::BuildFinished {
            pid: need()?,
            tool: s("tool"),
            duration_s: v["duration_s"].as_f64().unwrap_or(0.0),
            exit_status: v["exit_status"].as_i64().map(|x| x as i32),
        },
        "crash" => EventKind::Crash { process_name: s("process_name"), pid, report_path: s("report_path") },
        "spike" => EventKind::Spike {
            pid: need()?,
            metric: if v["metric"] == "memory" { "memory" } else { "cpu" },
            value: v["value"].as_f64().unwrap_or(0.0),
            sustained_s: v["sustained_s"].as_f64().unwrap_or(0.0),
        },
        "memory_pressure_changed" => EventKind::MemoryPressureChanged {
            level: match v["level"].as_str() {
                Some("critical") => "critical",
                Some("warn") => "warn",
                _ => "normal",
            },
        },
        "disk_low" => EventKind::DiskLow { disk_free_bytes: v["disk_free_bytes"].as_u64().unwrap_or(0) },
        "battery_changed" => EventKind::BatteryChanged {
            battery_percent: v["battery_percent"].as_f64().unwrap_or(0.0) as f32,
            on_charger: v["on_charger"].as_bool().unwrap_or(false),
        },
        other => return Err(format!("unknown event {other}")),
    };
    Ok(CityEvent { event_id: s("event_id"), at_unix_ms: v["at_unix_ms"].as_u64().unwrap_or(0), kind })
}

/// True if a stop is about this process.
pub fn is_pid(id: &StopId, pid: u32) -> bool {
    *id == StopId::Pid(pid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::{District, Kind};

    fn rec(pid: u32, ppid: u32, group: u32, name: &str, path: &str) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid,
            name: name.into(),
            exe_path: path.into(),
            kind: Kind::App,
            district: District::Other,
            group_id: group,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(1.5),
            memory_bytes: Some(1000),
            threads: Some(1),
            disk_read_bytes_per_s: None,
            disk_write_bytes_per_s: Some(3),
            started_at_unix_s: Some(5),
            restricted: false,
        }
    }

    fn scene() -> Scene {
        let conn = |pid, ip: &str, dest: &str| ConnectionOut { pid, destination_id: dest.into(), remote_ip: ip.into(), remote_port: 443, protocol: "tcp", bytes_per_s: Some(1.0) };
        let dest = |id: &str| DestinationOut { destination_id: id.into(), org: Some(id.into()), country_code: None, bearing_deg: None };
        let ev = |id: &str, kind| CityEvent { event_id: id.into(), at_unix_ms: 1, kind };
        Scene {
            name: "t".into(),
            what: "test".into(),
            now_ms: 9,
            target: Target::Building(3),
            roles: BTreeMap::from([("tool".to_string(), 3), ("part".to_string(), 4)]),
            latest: Latest {
                records: [
                    rec(2, 1, 2, "Shell", "/Users/JaneDoe/Shell"),
                    rec(3, 2, 2, "tool", "/Users/janedoe/bin/tool"),
                    rec(4, 3, 2, "part", "/private/var/folders/x0/perusercode/T/part"),
                    rec(7, 1, 7, "Secret Diary", "/Applications/Secret Diary.app/x"),
                    rec(8, 7, 7, "Secret Diary Helper", "/Applications/Secret Diary.app/y"),
                    rec(9, 1, 9, "cfprefsd", "/usr/sbin/cfprefsd"),
                ]
                .into_iter()
                .map(|r| (r.pid, r))
                .collect(),
                events: [
                    ev("a", EventKind::Spike { pid: 3, metric: "memory", value: 7.0, sustained_s: 10.0 }),
                    ev("b", EventKind::Crash { process_name: "Secret Diary".into(), pid: Some(7), report_path: "/x".into() }),
                    ev("c", EventKind::ContainerUp { container_id: "1".into(), container_name: "clientdb".into(), image: "x".into() }),
                ]
                .into(),
                connections: Some(Connections { at_unix_ms: 1, destinations: vec![dest("Mine"), dest("Clinic")], connections: vec![conn(3, "142.250.1.1", "Mine"), conn(7, "8.8.4.4", "Clinic")] }),
            },
        }
    }

    #[test]
    fn nothing_personal_is_saved() {
        let text = save(&scene(), "janedoe").to_string();
        for private in ["anedoe", "aneDoe", "Diary", "clientdb", "Clinic", "142.250", "8.8.4.4", "perusercode"] {
            assert!(!text.contains(private), "{private} was saved");
        }
        assert!(text.contains("/Users/demo/bin/tool") && text.contains("Other app 1") && text.contains("cfprefsd"));
    }

    #[test]
    fn a_saved_scene_loads_back_the_same() {
        let once = save(&scene(), "janedoe");
        let back = load(&once.to_string()).unwrap();
        assert_eq!(back.latest.records[&3].name, "tool");
        assert_eq!(back.latest.events.len(), 1);
        assert_eq!(save(&back, "janedoe"), once);
    }
}
