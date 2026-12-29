//! Why chains (PLAN.md Part 3, CONTRACTS.md "Why chains"): the stops the camera flies through to
//! show what caused something, nearest cause first, one plain sentence each. Rules and templates
//! over what the collector measured; every number comes from a field it sent, and when nothing
//! lines up the chain says so instead of guessing.

use std::collections::HashMap;

use serde::Serialize;

use super::words;
use crate::collector::Latest;
use crate::collector::record::{CityEvent, EventKind, ProcessRecord};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stop {
    /// `building | destination | event | district`
    pub target: &'static str,
    pub id: StopId,
    pub text: String,
}

/// A PID for buildings; a string for destinations, events and districts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum StopId {
    Pid(u32),
    Name(String),
}

#[derive(Debug, Clone, Serialize)]
pub struct WhyChain {
    pub stops: Vec<Stop>,
}

#[derive(Debug, Clone)]
pub enum Target {
    Building(u32),
    Event(String),
}

/// launchd: macOS starts apps and background services through it.
const LAUNCHD: u32 = 1;
/// A city event this long before a process started counts as "just before" it.
const JUST_BEFORE_MS: u64 = 60_000;
/// A spike or memory climb this long before a crash counts as leading up to it.
const BEFORE_CRASH_MS: u64 = 5 * 60_000;
/// Disk and network rates under this aren't worth a sentence.
const NOTABLE_RATE: f64 = 256.0 * 1024.0;
const MAX_STOPS: usize = 6;

pub fn chain(l: &Latest, target: &Target, now_ms: u64) -> Vec<Stop> {
    let mut stops = match target {
        Target::Building(pid) => building_chain(l, *pid, now_ms, None),
        Target::Event(id) => event_chain(l, id, now_ms),
    };
    stops.truncate(MAX_STOPS);
    stops
}

fn building(pid: u32, text: String) -> Stop {
    Stop { target: "building", id: StopId::Pid(pid), text }
}

fn event(e: &CityEvent, text: String) -> Stop {
    Stop { target: "event", id: StopId::Name(e.event_id.clone()), text }
}

fn ago(now_ms: u64, at_ms: u64) -> String {
    words::duration(now_ms.saturating_sub(at_ms) as f64 / 1000.0)
}

fn started_ms(r: &ProcessRecord) -> Option<u64> {
    r.started_at_unix_s.map(|s| s * 1000)
}

/// The block's app: the record at `group_id`, if it's alive.
pub(super) fn group_root<'a>(l: &'a Latest, r: &ProcessRecord) -> Option<&'a ProcessRecord> {
    l.records.get(&r.group_id)
}

/// Bytes per second over the network for one process, if traffic is known.
fn net_rate(l: &Latest, pid: u32) -> Option<f64> {
    let c = l.connections.as_ref()?;
    let mut sum = None;
    for x in c.connections.iter().filter(|x| x.pid == pid) {
        if let Some(b) = x.bytes_per_s {
            *sum.get_or_insert(0.0) += b;
        }
    }
    sum
}

/// "Safari is using 24% CPU and 1.2 GB of memory": the two most telling measured facts.
fn doing_now(l: &Latest, r: &ProcessRecord) -> String {
    if r.restricted && r.cpu_percent.is_none() && r.memory_bytes.is_none() {
        return format!("{}: macOS doesn't show what it's doing without admin rights", r.name);
    }
    let mut facts: Vec<String> = Vec::new();
    if let Some(c) = r.cpu_percent.filter(|c| *c >= 1.0) {
        facts.push(format!("using {}", words::cpu(c)));
    }
    if let Some(w) = r.disk_write_bytes_per_s.filter(|w| *w as f64 >= NOTABLE_RATE) {
        facts.push(format!("writing {} to disk", words::rate(w as f64)));
    }
    if let Some(rd) = r.disk_read_bytes_per_s.filter(|v| *v as f64 >= NOTABLE_RATE) {
        facts.push(format!("reading {} from disk", words::rate(rd as f64)));
    }
    if let Some(n) = net_rate(l, r.pid).filter(|n| *n >= NOTABLE_RATE) {
        facts.push(format!("moving {} over the network", words::rate(n)));
    }
    if let Some(m) = r.memory_bytes {
        facts.push(format!("holding {} of memory", words::bytes(m)));
    }
    facts.truncate(2);
    match facts.len() {
        0 => format!("{} is idle right now", r.name),
        1 => format!("{} is {}", r.name, facts[0]),
        _ => format!("{} is {} and {}", r.name, facts[0], facts[1]),
    }
}

/// An app's main process is often a small part of it: when the rest of its block holds at least
/// as much memory again, say what they hold together (the figure a memory notice gives).
fn whole_app(l: &Latest, r: &ProcessRecord) -> Option<String> {
    if r.group_id != r.pid {
        return None;
    }
    let own = r.memory_bytes?;
    let rest: Vec<u64> = l.records.values().filter(|x| x.group_id == r.pid && x.pid != r.pid).filter_map(|x| x.memory_bytes).collect();
    let sum: u64 = rest.iter().sum();
    let others = if rest.len() == 1 { "1 other process".to_string() } else { format!("{} other processes", rest.len()) };
    let most = top_apps(l, |x| x.memory_bytes.map(|m| m as f64)).first().is_some_and(|a| a.0 == r.pid);
    let most = if most { ", the most of any app" } else { "" };
    (!rest.is_empty() && sum >= own).then(|| format!("With its {others}, it holds {} of memory{most}", words::bytes(own + sum)))
}

/// The process and its ancestors that are still alive, nearest first.
fn ancestry(l: &Latest, pid: u32) -> Vec<u32> {
    let mut out = vec![pid];
    let mut cur = pid;
    while let Some(r) = l.records.get(&cur) {
        if r.ppid == cur || r.ppid <= LAUNCHD || out.contains(&r.ppid) || out.len() > 32 {
            break;
        }
        out.push(r.ppid);
        cur = r.ppid;
    }
    out
}

/// A build still running that this process is (or is under).
fn running_build(l: &Latest, pid: u32) -> Option<(&CityEvent, u32, &str)> {
    let line = ancestry(l, pid);
    let mut found = None;
    for e in &l.events {
        match &e.kind {
            EventKind::BuildStarted { pid: b, tool, .. } if line.contains(b) => found = Some((e, *b, tool.as_str())),
            EventKind::BuildFinished { pid: b, .. } if found.is_some_and(|(_, fb, _)| fb == *b) => found = None,
            _ => {}
        }
    }
    found
}

fn spike_text(metric: &str, value: f64, sustained_s: f64) -> String {
    if metric == "memory" {
        format!("Grew past {} of memory and stayed there for {}", words::bytes(value as u64), words::duration(sustained_s))
    } else {
        format!("Ran at {} for {} straight, a spike", words::cpu(value as f32), words::duration(sustained_s))
    }
}

/// Under this many bytes a second a connection is just being kept open.
const FLOWING: f64 = 1024.0;

/// What the process talks to most (by traffic, else by connection count), if it has a road. When
/// nothing flows there's no "most", so it says there are others.
fn top_destination(l: &Latest, pid: u32) -> Option<Stop> {
    let c = l.connections.as_ref()?;
    let mut by: HashMap<&str, (usize, f64, bool)> = HashMap::new();
    for x in c.connections.iter().filter(|x| x.pid == pid) {
        let e = by.entry(x.destination_id.as_str()).or_default();
        e.0 += 1;
        if let Some(b) = x.bytes_per_s {
            e.1 += b;
            e.2 = true;
        }
    }
    let mut best: Option<(&str, (usize, f64, bool))> = None;
    let mut roads = 0;
    for (id, v) in by {
        let d = c.destinations.iter().find(|d| d.destination_id == id)?;
        if d.bearing_deg.is_none() {
            continue; // local, unknown, or no road on the horizon
        }
        roads += 1;
        let rank = |id: &str, v: (usize, f64, bool)| (if v.1 >= FLOWING { v.1 } else { 0.0 }, v.0, std::cmp::Reverse(id.to_string()));
        if best.is_none_or(|(b_id, b)| rank(id, v) > rank(b_id, b)) {
            best = Some((id, v));
        }
    }
    let (id, (n, bytes, known)) = best?;
    let d = c.destinations.iter().find(|d| d.destination_id == id)?;
    let who = d.org.clone().unwrap_or_else(|| id.to_string());
    let place = d.country_code.as_deref().map(|cc| format!(" ({cc})")).unwrap_or_default();
    let text = if known && bytes >= FLOWING {
        format!("Talking to {who}{place} at {}", words::rate(bytes))
    } else if roads > 1 {
        let others = if roads == 2 { "1 other place".to_string() } else { format!("{} other places", roads - 1) };
        let quiet = if known { ", with next to nothing moving" } else { "" };
        format!("Connected to {who}{place} and {others}{quiet}")
    } else if n == 1 {
        format!("Connected to {who}{place}")
    } else {
        format!("Connected to {who}{place} ({n} connections)")
    };
    Some(Stop { target: "destination", id: StopId::Name(id.to_string()), text })
}

fn event_sentence(e: &CityEvent, now_ms: u64) -> String {
    match &e.kind {
        EventKind::BuildStarted { tool, .. } => format!("{} started {} ago", words::capital(&words::a_build(tool)), ago(now_ms, e.at_unix_ms)),
        EventKind::BuildFinished { tool, duration_s, exit_status, .. } => match exit_status {
            Some(s) if *s != 0 => format!("{} failed (exit status {s}) after {}", words::capital(&words::a_build(tool)), words::duration(*duration_s)),
            _ => format!("{} finished after {}", words::capital(&words::a_build(tool)), words::duration(*duration_s)),
        },
        EventKind::Crash { process_name, .. } => format!("{process_name} crashed {} ago", ago(now_ms, e.at_unix_ms)),
        EventKind::Spike { metric, value, sustained_s, .. } => spike_text(metric, *value, *sustained_s),
        EventKind::ContainerUp { container_name, image, .. } => {
            format!("Docker container {container_name} ({image}) started {} ago", ago(now_ms, e.at_unix_ms))
        }
        EventKind::ContainerDown { container_name, .. } => format!("Docker container {container_name} stopped {} ago", ago(now_ms, e.at_unix_ms)),
        EventKind::MemoryPressureChanged { level } => format!("Memory pressure went to {level} {} ago", ago(now_ms, e.at_unix_ms)),
        EventKind::DiskLow { disk_free_bytes } => format!("The disk is nearly full: {} free", words::bytes(*disk_free_bytes)),
        EventKind::BatteryChanged { battery_percent, on_charger } => {
            let plug = if *on_charger { "on the charger" } else { "on battery" };
            format!("Battery at {}%, {plug}", battery_percent.round())
        }
    }
}

/// `skip`: an event already shown (when a building's chain follows its own event's stop).
fn building_chain(l: &Latest, pid: u32, now_ms: u64, skip: Option<&str>) -> Vec<Stop> {
    let Some(r) = l.records.get(&pid) else { return Vec::new() };
    let mut stops = vec![building(pid, doing_now(l, r))];
    let whole = whole_app(l, r);
    // An app that's big because of its many processes has its answer right there.
    let mut has_cause = whole.is_some();
    stops.extend(whole.map(|t| building(pid, t)));
    let shown = |e: &CityEvent| skip == Some(e.event_id.as_str());

    // A spike on this building, newest first.
    if let Some(e) = l.events.iter().rev().find(|e| matches!(e.kind, EventKind::Spike { pid: p, .. } if p == pid))
        && !shown(e)
    {
        stops.push(event(e, event_sentence(e, now_ms)));
        has_cause = true;
    }

    // A build it's part of.
    if let Some((e, build_pid, tool)) = running_build(l, pid)
        && !shown(e)
    {
        let text = if build_pid == pid {
            format!("This is {}, started {} ago", words::a_build(tool), ago(now_ms, e.at_unix_ms))
        } else {
            format!("Part of {} that started {} ago", words::a_build(tool), ago(now_ms, e.at_unix_ms))
        };
        stops.push(event(e, text));
        has_cause = true;
    }

    if let Some(d) = top_destination(l, pid) {
        stops.push(d);
    }

    // Who started it.
    let since = started_ms(r).map(|s| format!(" {} ago", ago(now_ms, s))).unwrap_or_default();
    let terminal = r.terminal_id.filter(|t| *t != pid).and_then(|t| l.records.get(&t));
    let parent = l.records.get(&r.ppid).filter(|p| p.pid != pid && r.ppid > LAUNCHD);
    if let Some(t) = terminal {
        let app = group_root(l, t).map(|a| a.name.as_str()).unwrap_or("a terminal");
        stops.push(building(t.pid, format!("Started{since} from a terminal session in {app}")));
        has_cause = true;
    } else if let Some(p) = parent {
        stops.push(building(p.pid, format!("Started by {}{since}", p.name)));
        has_cause = true;
        if let Some(g) = group_root(l, r).filter(|g| g.pid != pid && g.pid != p.pid) {
            stops.push(building(g.pid, format!("Part of {}", g.name)));
        }
    } else if r.ppid == LAUNCHD && r.exe_path.contains(".app/Contents/MacOS/") {
        // Every app is started by launchd; saying so explains nothing.
        stops.push(building(pid, if since.is_empty() { "Opened as an app of its own".to_string() } else { format!("Opened{since}") }));
    } else if r.ppid == LAUNCHD {
        stops.push(building(pid, format!("Started by launchd, the macOS launcher that opens apps and background services,{since}")));
    }

    // City events in its block or terminal just before it started.
    if let Some(start) = started_ms(r) {
        let near = |e: &&CityEvent| {
            e.at_unix_ms <= start + 1000
                && e.at_unix_ms + JUST_BEFORE_MS >= start
                && !shown(e)
                && match &e.kind {
                    // Only a build it came out of (`cargo run` starting what it built). One that
                    // merely started nearby in the same app or terminal is a coincidence.
                    EventKind::BuildStarted { pid: b, .. } => *b != pid && ancestry(l, pid).contains(b),
                    EventKind::MemoryPressureChanged { .. } => true,
                    _ => false,
                }
        };
        if let Some(e) = l.events.iter().rev().find(near)
            && !stops.iter().any(|s| s.id == StopId::Name(e.event_id.clone()))
        {
            let gap = words::duration(start.saturating_sub(e.at_unix_ms) as f64 / 1000.0);
            let what = event_sentence(e, now_ms);
            let what = what.split(" started ").next().unwrap_or(&what).to_string();
            let text = match &e.kind {
                EventKind::BuildStarted { .. } => format!("{what} started {gap} before it"),
                EventKind::MemoryPressureChanged { level } => format!("Memory pressure went to {level} {gap} before it started"),
                _ => what,
            };
            stops.push(event(e, text));
            has_cause = true;
        }
    }

    if !has_cause {
        stops.push(building(pid, "No build, crash or spike lines up with it, so there's no clearer cause than that".to_string()));
    }
    stops
}

/// The apps (blocks) using the most of something right now, biggest first.
pub(super) fn top_apps(l: &Latest, value: impl Fn(&ProcessRecord) -> Option<f64>) -> Vec<(u32, String, f64, usize)> {
    let mut by: HashMap<u32, (f64, usize)> = HashMap::new();
    for r in l.records.values() {
        if let Some(v) = value(r) {
            let e = by.entry(r.group_id).or_default();
            e.0 += v;
            e.1 += 1;
        }
    }
    let mut v: Vec<(u32, String, f64, usize)> = by
        .into_iter()
        .filter_map(|(g, (sum, n))| {
            let name = l.records.get(&g).map(|r| r.name.clone())?;
            Some((g, name, sum, n))
        })
        .collect();
    v.sort_by(|a, b| b.2.total_cmp(&a.2));
    v
}

pub(super) fn across(n: usize) -> String {
    if n > 1 { format!(" across {n} processes") } else { String::new() }
}

fn event_chain(l: &Latest, id: &str, now_ms: u64) -> Vec<Stop> {
    let Some(e) = l.events.iter().find(|e| e.event_id == id) else { return Vec::new() };
    let mut stops = vec![event(e, event_sentence(e, now_ms))];
    match &e.kind {
        EventKind::BuildStarted { pid, .. } | EventKind::BuildFinished { pid, .. } | EventKind::Spike { pid, .. } => {
            stops.extend(building_chain(l, *pid, now_ms, Some(id)));
        }
        EventKind::Crash { pid, .. } => {
            // What led up to it: a spike on the same building shortly before.
            let before = pid.and_then(|p| {
                l.events.iter().rev().find(|x| {
                    x.at_unix_ms <= e.at_unix_ms
                        && x.at_unix_ms + BEFORE_CRASH_MS >= e.at_unix_ms
                        && matches!(x.kind, EventKind::Spike { pid: sp, .. } if sp == p)
                })
            });
            match (before, pid) {
                (Some(s), _) => {
                    let gap = words::duration(e.at_unix_ms.saturating_sub(s.at_unix_ms) as f64 / 1000.0);
                    let EventKind::Spike { metric, value, .. } = &s.kind else { unreachable!() };
                    let text = if *metric == "memory" {
                        format!("{gap} before, it had grown past {} of memory", words::bytes(*value as u64))
                    } else {
                        format!("{gap} before, it was running at {}", words::cpu(*value as f32))
                    };
                    stops.push(event(s, text));
                }
                (None, Some(_)) => stops.push(event(e, "No spike came before it, so there's no clearer cause than the crash report".to_string())),
                (None, None) => stops.push(event(e, "macOS wrote a crash report, but it didn't match a building we'd seen".to_string())),
            }
        }
        EventKind::ContainerUp { .. } | EventKind::ContainerDown { .. } => {
            if let Some(d) = l.records.values().find(|r| r.exe_path.contains("/Docker.app/")).and_then(|r| group_root(l, r)) {
                stops.push(building(d.pid, format!("Run by {}", d.name)));
            }
        }
        EventKind::MemoryPressureChanged { .. } => {
            for (k, (g, name, sum, n)) in top_apps(l, |r| r.memory_bytes.map(|m| m as f64)).into_iter().take(2).enumerate() {
                let text = if k == 0 {
                    format!("{name} is using {} of memory{}, the most of any app", words::bytes(sum as u64), across(n))
                } else {
                    format!("Next is {name}, with {}{}", words::bytes(sum as u64), across(n))
                };
                stops.push(building(g, text));
            }
        }
        EventKind::DiskLow { .. } => {
            let writers = top_apps(l, |r| r.disk_write_bytes_per_s.map(|w| w as f64));
            match writers.first().filter(|w| w.2 >= NOTABLE_RATE) {
                Some((g, name, sum, n)) => stops.push(building(*g, format!("{name} is writing {} to disk{}, the most right now", words::rate(*sum), across(*n)))),
                None => stops.push(event(e, "No app is writing much to it right now".to_string())),
            }
        }
        EventKind::BatteryChanged { .. } => {
            if let Some((g, name, sum, n)) = top_apps(l, |r| r.cpu_percent.map(f64::from)).into_iter().next().filter(|a| a.2 >= 5.0) {
                stops.push(building(g, format!("{name} is using the most CPU: {}{}", words::cpu(sum as f32), across(n))));
            }
        }
    }
    stops
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::net::network::{ConnectionOut, Connections, DestinationOut};
    use crate::collector::record::{District, Kind};

    const NOW: u64 = 1_766_035_300_000;

    fn rec(pid: u32, ppid: u32, name: &str, group: u32) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid,
            name: name.into(),
            exe_path: format!("/bin/{name}"),
            kind: Kind::App,
            district: District::Dev,
            group_id: group,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(0.5),
            memory_bytes: Some(50 * 1024 * 1024),
            threads: Some(4),
            disk_read_bytes_per_s: Some(0),
            disk_write_bytes_per_s: Some(0),
            started_at_unix_s: Some(NOW / 1000 - 600),
            restricted: false,
        }
    }

    fn latest(recs: Vec<ProcessRecord>, events: Vec<CityEvent>) -> Latest {
        Latest { records: recs.into_iter().map(|r| (r.pid, r)).collect(), events: events.into(), connections: None }
    }

    fn ev(id: &str, at: u64, kind: EventKind) -> CityEvent {
        CityEvent { event_id: id.into(), at_unix_ms: at, kind }
    }

    /// Terminal.app -> login -> zsh -> cargo -> rustc, with a build event for cargo.
    fn build_scene() -> Latest {
        let mut term = rec(100, 1, "Terminal", 100);
        term.started_at_unix_s = Some(NOW / 1000 - 7200);
        let mut login = rec(200, 100, "login", 100);
        login.terminal_id = Some(200);
        let mut zsh = rec(201, 200, "zsh", 100);
        zsh.terminal_id = Some(200);
        let mut cargo = rec(300, 201, "cargo", 100);
        cargo.terminal_id = Some(200);
        cargo.started_at_unix_s = Some(NOW / 1000 - 12);
        let mut rustc = rec(301, 300, "rustc", 100);
        rustc.terminal_id = Some(200);
        rustc.cpu_percent = Some(340.0);
        rustc.memory_bytes = Some(900 * 1024 * 1024);
        rustc.started_at_unix_s = Some(NOW / 1000 - 3);
        let build = ev("e1", NOW - 12_000, EventKind::BuildStarted { pid: 300, tool: "cargo".into(), group_id: 100, terminal_id: Some(200) });
        latest(vec![term, login, zsh, cargo, rustc], vec![build])
    }

    #[test]
    fn a_busy_compiler_names_its_build_and_terminal() {
        let l = build_scene();
        let s = chain(&l, &Target::Building(301), NOW);
        assert_eq!(s[0].id, StopId::Pid(301));
        assert_eq!(s[0].text, "rustc is using 340% CPU (about 3.4 cores) and holding 900 MB of memory");
        assert_eq!(s[1].target, "event");
        assert_eq!(s[1].text, "Part of a cargo build that started 12 seconds ago");
        assert_eq!(s[2], building(200, "Started 3 seconds ago from a terminal session in Terminal".into()));
        assert!(!s.iter().any(|x| x.text.contains("no clearer cause")));
    }

    #[test]
    fn the_build_tool_itself() {
        let l = build_scene();
        let s = chain(&l, &Target::Building(300), NOW);
        assert_eq!(s[1].text, "This is a cargo build, started 12 seconds ago");
    }

    #[test]
    fn a_finished_build_no_longer_counts() {
        let mut l = build_scene();
        l.events.push_back(ev("e2", NOW - 1000, EventKind::BuildFinished { pid: 300, tool: "cargo".into(), duration_s: 11.0, exit_status: None }));
        let s = chain(&l, &Target::Building(301), NOW);
        assert!(!s.iter().any(|x| x.text.contains("Part of a cargo build")));
    }

    #[test]
    fn a_build_next_door_is_not_blamed_but_the_one_it_came_from_is() {
        let mut l = build_scene();
        let mut other = rec(400, 201, "other", 100);
        other.terminal_id = Some(200);
        other.started_at_unix_s = Some(NOW / 1000 - 8);
        l.records.insert(400, other);
        let s = chain(&l, &Target::Building(400), NOW);
        assert!(!s.iter().any(|x| x.text.contains("build")), "{s:?}");
        // cargo run: the build is over and its product runs under cargo.
        l.events.push_back(ev("e2", NOW - 9000, EventKind::BuildFinished { pid: 300, tool: "cargo".into(), duration_s: 3.0, exit_status: None }));
        l.records.get_mut(&400).unwrap().ppid = 300;
        let s = chain(&l, &Target::Building(400), NOW);
        assert!(s.iter().any(|x| x.text == "A cargo build started 4 seconds before it"), "{s:?}");
    }

    #[test]
    fn a_build_event_leads_with_itself_then_the_building() {
        let l = build_scene();
        let s = chain(&l, &Target::Event("e1".into()), NOW);
        assert_eq!(s[0].text, "A cargo build started 12 seconds ago");
        assert_eq!(s[1].id, StopId::Pid(300));
        // The event isn't repeated further down.
        assert_eq!(s.iter().filter(|x| x.id == StopId::Name("e1".into())).count(), 1);
    }

    #[test]
    fn a_child_of_an_app_names_parent_and_app() {
        let app = rec(10, 1, "Google Chrome", 10);
        let helper = rec(11, 10, "Google Chrome Helper", 10);
        let mut renderer = rec(12, 11, "Google Chrome Helper (Renderer)", 10);
        renderer.started_at_unix_s = Some(NOW / 1000 - 240);
        let l = latest(vec![app, helper, renderer], vec![]);
        let s = chain(&l, &Target::Building(12), NOW);
        assert_eq!(s[1], building(11, "Started by Google Chrome Helper 4 minutes ago".into()));
        assert_eq!(s[2], building(10, "Part of Google Chrome".into()));
    }

    #[test]
    fn an_app_counts_its_helpers_like_the_memory_notice_does() {
        let mut app = rec(10, 1, "Google Chrome", 10);
        app.memory_bytes = Some(322 * 1024 * 1024);
        let mut helper = rec(11, 10, "Google Chrome Helper", 10);
        helper.memory_bytes = Some(5 * 1024 * 1024 * 1024);
        let mut l = latest(vec![app, helper], vec![]);
        let s = chain(&l, &Target::Building(10), NOW);
        assert_eq!(s[1].text, "With its 1 other process, it holds 5.3 GB of memory, the most of any app");
        assert!(!s.iter().any(|x| x.text.contains("no clearer cause")), "it just gave the cause: {s:?}");
        l.records.get_mut(&10).unwrap().exe_path = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".into();
        assert_eq!(chain(&l, &Target::Building(10), NOW)[2].text, "Opened 10 minutes ago");
        let s = chain(&l, &Target::Building(11), NOW);
        assert!(!s.iter().any(|x| x.text.starts_with("With its")), "a helper speaks for itself");
    }

    #[test]
    fn says_so_when_nothing_lines_up() {
        let mut d = rec(50, 1, "mds_stores", 50);
        d.started_at_unix_s = Some(NOW / 1000 - 3 * 3600);
        let l = latest(vec![d], vec![]);
        let s = chain(&l, &Target::Building(50), NOW);
        assert!(s[1].text.starts_with("Started by launchd"));
        assert!(s[1].text.ends_with("3 hours ago"));
        assert!(s.last().unwrap().text.contains("no clearer cause"));
    }

    #[test]
    fn unknown_targets_give_an_empty_chain() {
        let l = build_scene();
        assert!(chain(&l, &Target::Building(9999), NOW).is_empty());
        assert!(chain(&l, &Target::Event("nope".into()), NOW).is_empty());
    }

    #[test]
    fn memory_pressure_names_the_biggest_app() {
        let mut chrome = rec(10, 1, "Google Chrome", 10);
        chrome.memory_bytes = Some(3 * 1024 * 1024 * 1024);
        let mut r1 = rec(11, 10, "Google Chrome Helper (Renderer)", 10);
        r1.memory_bytes = Some(6 * 1024 * 1024 * 1024);
        let mut code = rec(20, 1, "Code", 20);
        code.memory_bytes = Some(2 * 1024 * 1024 * 1024);
        let e = ev("m1", NOW - 5000, EventKind::MemoryPressureChanged { level: "warn" });
        let l = latest(vec![chrome, r1, code], vec![e]);
        let s = chain(&l, &Target::Event("m1".into()), NOW);
        assert_eq!(s[0].text, "Memory pressure went to warn 5 seconds ago");
        assert_eq!(s[1], building(10, "Google Chrome is using 9.0 GB of memory across 2 processes, the most of any app".into()));
        assert_eq!(s[2], building(20, "Next is Code, with 2.0 GB".into()));
    }

    #[test]
    fn a_crash_after_a_memory_climb() {
        let s_ev = ev("s1", NOW - 40_000, EventKind::Spike { pid: 7, metric: "memory", value: 2.5 * 1024.0 * 1024.0 * 1024.0, sustained_s: 10.0 });
        let c = ev("c1", NOW - 10_000, EventKind::Crash { process_name: "hog".into(), pid: Some(7), report_path: "/x.ips".into() });
        let l = latest(vec![], vec![s_ev, c]);
        let s = chain(&l, &Target::Event("c1".into()), NOW);
        assert_eq!(s[0].text, "hog crashed 10 seconds ago");
        assert_eq!(s[1].text, "30 seconds before, it had grown past 2.5 GB of memory");
    }

    #[test]
    fn names_the_busiest_destination_with_a_road() {
        let mut l = build_scene();
        l.connections = Some(Connections {
            at_unix_ms: NOW,
            destinations: vec![
                DestinationOut { destination_id: "AS15169".into(), org: Some("Google".into()), country_code: Some("US".into()), bearing_deg: Some(259.0) },
                DestinationOut { destination_id: "local".into(), org: None, country_code: None, bearing_deg: None },
            ],
            connections: vec![
                ConnectionOut { pid: 301, destination_id: "AS15169".into(), remote_ip: "192.0.2.1".into(), remote_port: 443, protocol: "tcp", bytes_per_s: Some(52_000.0) },
                ConnectionOut { pid: 301, destination_id: "local".into(), remote_ip: "10.0.0.2".into(), remote_port: 80, protocol: "tcp", bytes_per_s: Some(900_000.0) },
            ],
        });
        let s = chain(&l, &Target::Building(301), NOW);
        let d = s.iter().find(|x| x.target == "destination").unwrap();
        assert_eq!(d.id, StopId::Name("AS15169".into()));
        assert_eq!(d.text, "Talking to Google (US) at 51 KB/s");
    }

    #[test]
    fn quiet_connections_are_never_called_the_busiest() {
        let mut l = build_scene();
        let dest = |id: &str| DestinationOut { destination_id: id.into(), org: Some(id.into()), country_code: None, bearing_deg: Some(1.0) };
        let conn = |id: &str| ConnectionOut { pid: 301, destination_id: id.into(), remote_ip: "192.0.2.1".into(), remote_port: 443, protocol: "tcp", bytes_per_s: Some(0.0) };
        l.connections = Some(Connections { at_unix_ms: NOW, destinations: vec![dest("B"), dest("A")], connections: vec![conn("B"), conn("A")] });
        for _ in 0..20 {
            let s = chain(&l, &Target::Building(301), NOW);
            let d = s.iter().find(|x| x.target == "destination").unwrap();
            assert_eq!(d.text, "Connected to A and 1 other place, with next to nothing moving");
        }
        // Traffic it couldn't measure is not the same as none.
        for x in &mut l.connections.as_mut().unwrap().connections {
            x.bytes_per_s = None;
        }
        assert!(chain(&l, &Target::Building(301), NOW).iter().any(|x| x.text == "Connected to A and 1 other place"));
        // Two connections beat one when neither moves anything.
        l.connections.as_mut().unwrap().connections.push(conn("B"));
        assert_eq!(chain(&l, &Target::Building(301), NOW).iter().find(|x| x.target == "destination").unwrap().id, StopId::Name("B".into()));
    }

    #[test]
    fn no_text_states_a_number_it_was_not_given() {
        // A restricted process with nothing known says so, with no numbers.
        let mut r = rec(60, 1, "secretd", 60);
        r.restricted = true;
        r.cpu_percent = None;
        r.memory_bytes = None;
        r.started_at_unix_s = None;
        let l = latest(vec![r], vec![]);
        let s = chain(&l, &Target::Building(60), NOW);
        assert!(s[0].text.contains("admin rights"));
        for stop in &s {
            assert!(!stop.text.chars().any(|c| c.is_ascii_digit()), "{}", stop.text);
        }
    }
}
