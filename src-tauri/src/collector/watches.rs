//! Watches (docs/CONTRACTS.md "Watches"): rules the user set, checked every tick. When one matches,
//! `watch_fired` goes out; the guide words the notice.
//!
//! CPU, memory and traffic are added up per app (a block: the app and its helpers), since that's
//! what people mean by "Chrome". A watch speaks once when something crosses its line, and again
//! only after it dropped back and `cooldown_s` has passed. Averages wait until they've seen the
//! whole window; totals don't have to, a total can only grow.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use super::record::{CityEvent, District, EventKind, ProcessRecord, Vitals};

const MAX_WATCHES: usize = 50;
const MAX_WINDOW_S: u64 = 24 * 3600;
const MIN_COOLDOWN_S: u64 = 60;
/// A window is kept as at most this many buckets, whatever its length.
const BUCKETS: u64 = 60;
const EVENT_TYPES: [&str; 9] = [
    "build_started",
    "build_finished",
    "crash",
    "container_up",
    "container_down",
    "spike",
    "memory_pressure_changed",
    "disk_low",
    "battery_changed",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Metric {
    UploadBytesTotal,
    DownloadBytesTotal,
    CpuPercent,
    MemoryBytes,
    BuildDurationS,
    TemperatureC,
    BatteryPercent,
    Event,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Scope {
    pub pid: Option<u32>,
    /// An app's or a process's name, whatever the letter case.
    pub process_name: Option<String>,
    pub district: Option<String>,
    pub destination_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rule {
    pub metric: Metric,
    #[serde(default)]
    pub scope: Scope,
    /// `>` or `<`
    #[serde(default = "more_than")]
    pub op: String,
    #[serde(default)]
    pub value: Option<f64>,
    #[serde(default)]
    pub window_s: Option<u64>,
    #[serde(default)]
    pub event_type: Option<String>,
}

fn more_than() -> String {
    ">".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Watch {
    pub watch_id: String,
    pub label: String,
    pub rule: Rule,
    pub cooldown_s: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Matched {
    /// The app, process or build it was about; `null` for the whole Mac.
    pub pid: Option<u32>,
    pub value: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WatchFired {
    pub watch_id: String,
    pub at_unix_ms: u64,
    pub matched: Matched,
    /// For wording the notice; not part of the event.
    #[serde(skip)]
    pub watch: Watch,
    #[serde(skip)]
    pub event: Option<CityEvent>,
}

/// Bytes moved since the last sample, by process and destination.
#[derive(Debug, Clone, PartialEq)]
pub struct Moved {
    pub pid: u32,
    /// `None`: the process's own total (use this unless a watch is about one destination).
    pub destination_id: Option<String>,
    pub bytes_in: u64,
    pub bytes_out: u64,
}

/// Why a rule can't be watched, in words the form shows.
pub fn check(rule: &Rule) -> Result<(), String> {
    let no_scope = rule.scope == Scope::default();
    let total = matches!(rule.metric, Metric::UploadBytesTotal | Metric::DownloadBytesTotal);
    if rule.metric == Metric::Event {
        let t = rule.event_type.as_deref().ok_or("Pick what should happen.")?;
        if !EVENT_TYPES.contains(&t) {
            return Err(format!("There's no event called {t}."));
        }
        if rule.scope.destination_id.is_some() {
            return Err("Events aren't about a destination.".into());
        }
        // These are about the whole Mac, or their process is gone by the time they happen.
        if !no_scope && !matches!(t, "crash" | "spike" | "build_started") {
            return Err("That can't be watched for one app only.".into());
        }
        if t == "crash" && rule.scope.district.is_some() {
            return Err("Crashes can be watched for one app or all of them, not a district.".into());
        }
        return Ok(());
    }
    if rule.event_type.is_some() {
        return Err("Only event watches have an event type.".into());
    }
    if !rule.value.is_some_and(|v| v.is_finite() && v > 0.0) {
        return Err("Set an amount above zero.".into());
    }
    if rule.op != ">" && rule.op != "<" {
        return Err("A watch can be for more than or less than an amount.".into());
    }
    if rule.window_s.is_some_and(|w| w == 0 || w > MAX_WINDOW_S) {
        return Err("The time window can be up to 24 hours.".into());
    }
    if total && rule.window_s.is_none() {
        return Err("Uploads and downloads need a time window.".into());
    }
    if total && rule.op != ">" {
        return Err("Uploads and downloads can only be watched for more than an amount.".into());
    }
    if !total && rule.scope.destination_id.is_some() {
        return Err("Only uploads and downloads can be watched for one destination.".into());
    }
    if rule.metric == Metric::BuildDurationS && !no_scope {
        return Err("Build lengths can't be watched for one app only.".into());
    }
    if rule.metric == Metric::BuildDurationS && rule.window_s.is_some() {
        return Err("A build's length doesn't need a time window.".into());
    }
    if matches!(rule.metric, Metric::TemperatureC | Metric::BatteryPercent) && !no_scope {
        return Err("Temperature and battery are for the whole Mac, not one app.".into());
    }
    if let Some(d) = &rule.scope.district
        && serde_json::from_value::<District>(serde_json::Value::String(d.clone())).is_err()
    {
        return Err(format!("There's no {d} district."));
    }
    Ok(())
}

/// What one watch has seen of one app (or of the whole Mac).
#[derive(Default)]
struct Series {
    /// (start of the bucket, sum, how many samples)
    buckets: VecDeque<(u64, f64, u32)>,
    since_ms: u64,
}

impl Series {
    fn add(&mut self, now: u64, window_ms: u64, v: f64) {
        if self.since_ms == 0 {
            self.since_ms = now;
        }
        let width = (window_ms / BUCKETS).max(1);
        match self.buckets.back_mut() {
            Some(b) if now.saturating_sub(b.0) < width => {
                b.1 += v;
                b.2 += 1;
            }
            _ => self.buckets.push_back((now, v, 1)),
        }
        self.trim(now, window_ms);
    }

    fn trim(&mut self, now: u64, window_ms: u64) {
        while self.buckets.front().is_some_and(|b| now.saturating_sub(b.0) >= window_ms) {
            self.buckets.pop_front();
        }
    }

    fn total(&self) -> f64 {
        self.buckets.iter().map(|b| b.1).sum()
    }

    /// `None` until the whole window has been seen.
    fn average(&self, now: u64, window_ms: u64) -> Option<f64> {
        let n: u32 = self.buckets.iter().map(|b| b.2).sum();
        (n > 0 && now.saturating_sub(self.since_ms) >= window_ms).then(|| self.total() / f64::from(n))
    }
}

/// The whole Mac, as a key beside pids.
const MAC: u32 = u32::MAX;

#[derive(Default)]
struct State {
    series: HashMap<u32, Series>,
    /// Already reported and still past the line.
    over: HashSet<u32>,
    last_fired_ms: Option<u64>,
}

#[derive(Default)]
pub struct Engine {
    watches: Vec<Watch>,
    state: HashMap<String, State>,
    path: Option<PathBuf>,
}

impl Engine {
    /// Reads the saved watches and saves changes there from now on. A file that can't be read is
    /// set aside, never overwritten. Watches for one pid don't survive a restart: the number may
    /// belong to something else by then.
    pub fn load(&mut self, path: PathBuf) -> Result<(), String> {
        let read = match std::fs::read(&path) {
            Ok(b) => serde_json::from_slice::<Vec<Watch>>(&b).map_err(|e| e.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => return Err(format!("can't read the saved watches ({e})")),
        };
        self.path = Some(path.clone());
        match read {
            Ok(w) => {
                self.watches = w.into_iter().filter(|w| w.rule.scope.pid.is_none() && check(&w.rule).is_ok()).collect();
                Ok(())
            }
            Err(e) => {
                let aside = path.with_extension("json.unreadable");
                std::fs::rename(&path, &aside).map_err(|e| e.to_string())?;
                Err(format!("the saved watches couldn't be read ({e}); the file was kept as {}", aside.display()))
            }
        }
    }

    fn save(&self) -> Result<(), String> {
        let Some(path) = &self.path else { return Ok(()) };
        let write = || -> std::io::Result<()> {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let tmp = path.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec_pretty(&self.watches)?)?;
            std::fs::rename(&tmp, path)
        };
        write().map_err(|e| format!("The watch couldn't be saved ({e})."))
    }

    pub fn list(&self) -> Vec<Watch> {
        self.watches.clone()
    }

    pub fn create(&mut self, label: &str, rule: Rule, cooldown_s: u64) -> Result<Watch, String> {
        check(&rule)?;
        let label = label.trim();
        if label.is_empty() || label.chars().count() > 200 {
            return Err("Give the watch a short description.".into());
        }
        if self.watches.len() >= MAX_WATCHES {
            return Err(format!("There are already {MAX_WATCHES} watches. Remove one first."));
        }
        let next = self.watches.iter().filter_map(|w| w.watch_id.strip_prefix('w')?.parse::<u64>().ok()).max().unwrap_or(0) + 1;
        let w = Watch { watch_id: format!("w{next}"), label: label.into(), rule, cooldown_s: cooldown_s.max(MIN_COOLDOWN_S), enabled: true };
        self.watches.push(w.clone());
        if let Err(e) = self.save() {
            self.watches.pop();
            return Err(e);
        }
        // An id can come round again after its watch was removed: start clean.
        self.state.remove(&w.watch_id);
        Ok(w)
    }

    pub fn remove(&mut self, watch_id: &str) -> Result<(), String> {
        let i = self.watches.iter().position(|w| w.watch_id == watch_id).ok_or("That watch is already gone.")?;
        let w = self.watches.remove(i);
        if let Err(e) = self.save() {
            self.watches.insert(i, w);
            return Err(e);
        }
        self.state.remove(watch_id);
        Ok(())
    }

    /// Every tick. `moved` only when there's a new traffic sample.
    pub fn tick(&mut self, now: u64, records: &HashMap<u32, ProcessRecord>, vitals: Option<&Vitals>, moved: Option<&[Moved]>) -> Vec<WatchFired> {
        let mut out = Vec::new();
        for w in self.watches.iter().filter(|w| w.enabled) {
            let Some(limit) = w.rule.value else { continue };
            let st = self.state.entry(w.watch_id.clone()).or_default();
            let window_ms = w.rule.window_s.map(|s| s * 1000);
            // What it is right now, by app (or for the whole Mac).
            let mut now_by: HashMap<u32, f64> = HashMap::new();
            match w.rule.metric {
                Metric::CpuPercent | Metric::MemoryBytes => {
                    for r in records.values().filter(|r| in_scope(&w.rule.scope, r, records)) {
                        let v = if w.rule.metric == Metric::CpuPercent { r.cpu_percent.map(f64::from) } else { r.memory_bytes.map(|m| m as f64) };
                        if let Some(v) = v {
                            *now_by.entry(subject(&w.rule.scope, r)).or_default() += v;
                        }
                    }
                }
                Metric::TemperatureC => now_by.extend(vitals.and_then(|v| v.cpu_temp_c).map(|t| (MAC, f64::from(t)))),
                Metric::BatteryPercent => now_by.extend(vitals.and_then(|v| v.battery_percent).map(|b| (MAC, f64::from(b)))),
                Metric::UploadBytesTotal | Metric::DownloadBytesTotal => {
                    let window = window_ms.unwrap_or(1000);
                    for m in moved.unwrap_or_default().iter().filter(|m| m.destination_id == w.rule.scope.destination_id) {
                        let Some(r) = records.get(&m.pid).filter(|r| in_scope(&w.rule.scope, r, records)) else { continue };
                        let v = if w.rule.metric == Metric::UploadBytesTotal { m.bytes_out } else { m.bytes_in };
                        if v > 0 {
                            st.series.entry(subject(&w.rule.scope, r)).or_default().add(now, window, v as f64);
                        }
                    }
                    st.series.retain(|_, s| {
                        s.trim(now, window);
                        !s.buckets.is_empty()
                    });
                    now_by.extend(st.series.iter().map(|(k, s)| (*k, s.total())));
                }
                Metric::BuildDurationS | Metric::Event => continue,
            }
            if let Some(window) = window_ms.filter(|_| matches!(w.rule.metric, Metric::CpuPercent | Metric::MemoryBytes | Metric::TemperatureC | Metric::BatteryPercent)) {
                st.series.retain(|k, _| now_by.contains_key(k));
                now_by = now_by
                    .into_iter()
                    .filter_map(|(k, v)| {
                        let s = st.series.entry(k).or_default();
                        s.add(now, window, v);
                        s.average(now, window).map(|a| (k, a))
                    })
                    .collect();
            }
            let past = |v: f64| if w.rule.op == "<" { v < limit } else { v > limit };
            st.over.retain(|k| now_by.get(k).is_some_and(|v| past(*v)));
            // The furthest past the line speaks for the watch.
            let worst = now_by
                .iter()
                .filter(|(k, v)| past(**v) && !st.over.contains(*k))
                .max_by(|a, b| if w.rule.op == "<" { b.1.total_cmp(a.1) } else { a.1.total_cmp(b.1) })
                .map(|(k, v)| (*k, *v));
            if let Some((k, v)) = worst
                && rested(st, w, now)
            {
                st.over.insert(k);
                st.last_fired_ms = Some(now);
                out.push(fired(w, now, (k != MAC).then_some(k), Some(v), None));
            }
        }
        out
    }

    /// Every city event, as it happens.
    pub fn on_event(&mut self, e: &CityEvent, records: &HashMap<u32, ProcessRecord>) -> Vec<WatchFired> {
        let now = e.at_unix_ms;
        let kind = serde_json::to_value(&e.kind).ok().and_then(|v| v["type"].as_str().map(str::to_string)).unwrap_or_default();
        let mut out = Vec::new();
        for w in self.watches.iter().filter(|w| w.enabled) {
            let value = match (&w.rule.metric, &e.kind) {
                (Metric::Event, _) if w.rule.event_type.as_deref() == Some(&kind) => None,
                (Metric::BuildDurationS, EventKind::BuildFinished { duration_s, .. }) => {
                    let limit = w.rule.value.unwrap_or(f64::INFINITY);
                    if !(if w.rule.op == "<" { *duration_s < limit } else { *duration_s > limit }) {
                        continue;
                    }
                    Some(*duration_s)
                }
                _ => continue,
            };
            if !event_in_scope(&w.rule.scope, e, records) {
                continue;
            }
            let st = self.state.entry(w.watch_id.clone()).or_default();
            if rested(st, w, now) {
                st.last_fired_ms = Some(now);
                out.push(fired(w, now, e.pid(), value, Some(e.clone())));
            }
        }
        out
    }
}

fn rested(st: &State, w: &Watch, now: u64) -> bool {
    st.last_fired_ms.is_none_or(|t| now.saturating_sub(t) >= w.cooldown_s * 1000)
}

fn fired(w: &Watch, now: u64, pid: Option<u32>, value: Option<f64>, event: Option<CityEvent>) -> WatchFired {
    WatchFired { watch_id: w.watch_id.clone(), at_unix_ms: now, matched: Matched { pid, value }, watch: w.clone(), event }
}

/// Who a process's numbers count toward: its app, or itself when the watch is about one pid.
fn subject(s: &Scope, r: &ProcessRecord) -> u32 {
    if s.pid.is_some() { r.pid } else { r.group_id }
}

fn in_scope(s: &Scope, r: &ProcessRecord, records: &HashMap<u32, ProcessRecord>) -> bool {
    s.pid.is_none_or(|p| p == r.pid)
        && s.district.as_ref().is_none_or(|d| serde_json::to_value(r.district).is_ok_and(|v| v == d.as_str()))
        && s.process_name.as_ref().is_none_or(|n| same(n, &r.name) || records.get(&r.group_id).is_some_and(|g| same(n, &g.name)))
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// An event's process may be gone already, so a crash is also matched by the name it carries.
fn event_in_scope(s: &Scope, e: &CityEvent, records: &HashMap<u32, ProcessRecord>) -> bool {
    if *s == Scope::default() || e.pid().and_then(|p| records.get(&p)).is_some_and(|r| in_scope(s, r, records)) {
        return true;
    }
    match &e.kind {
        EventKind::Crash { process_name, pid, .. } => {
            s.district.is_none() && s.pid.is_none_or(|p| Some(p) == *pid) && s.process_name.as_ref().is_none_or(|n| same(n, process_name))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::super::record::Kind;
    use super::*;

    const T: u64 = 1_766_035_300_000;
    const MB: u64 = 1024 * 1024;

    fn rec(pid: u32, group: u32, name: &str) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid: 1,
            name: name.into(),
            exe_path: String::new(),
            kind: Kind::App,
            district: District::Browser,
            group_id: group,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(40.0),
            memory_bytes: Some(600 * MB),
            threads: None,
            disk_read_bytes_per_s: None,
            disk_write_bytes_per_s: None,
            started_at_unix_s: None,
            restricted: false,
        }
    }

    /// Chrome (10) with a helper (11), and Dropbox (20).
    fn city() -> HashMap<u32, ProcessRecord> {
        [rec(10, 10, "Google Chrome"), rec(11, 10, "Google Chrome Helper"), rec(20, 20, "Dropbox")].into_iter().map(|r| (r.pid, r)).collect()
    }

    fn rule(metric: Metric, value: f64, window_s: Option<u64>) -> Rule {
        Rule { metric, scope: Scope::default(), op: ">".into(), value: Some(value), window_s, event_type: None }
    }

    fn with(r: Rule, cooldown_s: u64) -> Engine {
        let mut e = Engine::default();
        e.create("test", r, cooldown_s).unwrap();
        e
    }

    fn sent(pid: u32, mb: u64) -> Moved {
        Moved { pid, destination_id: None, bytes_in: 0, bytes_out: mb * MB }
    }

    #[test]
    fn uploads_add_up_per_app_over_the_window() {
        let l = city();
        let mut e = with(rule(Metric::UploadBytesTotal, (100 * MB) as f64, Some(600)), 60);
        assert!(e.tick(T, &l, None, Some(&[sent(10, 60), sent(20, 60)])).is_empty(), "two apps, 60 MB each");
        let f = e.tick(T + 2000, &l, None, Some(&[sent(11, 50)]));
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].matched, Matched { pid: Some(10), value: Some((110 * MB) as f64) });
        // Still past the line: said once, even after the cooldown.
        assert!(e.tick(T + 100_000, &l, None, Some(&[sent(10, 5)])).is_empty());
        // The window empties, then it happens again.
        assert!(e.tick(T + 900_000, &l, None, Some(&[])).is_empty());
        assert_eq!(e.tick(T + 902_000, &l, None, Some(&[sent(10, 101)])).len(), 1);
    }

    #[test]
    fn slow_uploads_outside_the_window_dont_count() {
        let l = city();
        let mut e = with(rule(Metric::UploadBytesTotal, (100 * MB) as f64, Some(60)), 60);
        for i in 0..20 {
            assert!(e.tick(T + i * 30_000, &l, None, Some(&[sent(20, 40)])).is_empty(), "at most 80 MB a minute");
        }
    }

    #[test]
    fn a_destination_watch_counts_only_that_destination() {
        let l = city();
        let mut r = rule(Metric::UploadBytesTotal, (10 * MB) as f64, Some(600));
        r.scope.destination_id = Some("AS15169".into());
        let mut e = with(r, 60);
        let to = |d: &str| Moved { destination_id: Some(d.into()), ..sent(10, 20) };
        assert!(e.tick(T, &l, None, Some(&[sent(10, 20), to("AS13335")])).is_empty());
        assert_eq!(e.tick(T + 2000, &l, None, Some(&[sent(10, 20), to("AS15169")])).len(), 1);
    }

    #[test]
    fn right_now_adds_up_the_app_and_a_name_narrows_it() {
        let l = city();
        assert_eq!(with(rule(Metric::CpuPercent, 70.0, None), 60).tick(T, &l, None, None)[0].matched, Matched { pid: Some(10), value: Some(80.0) });
        let mut r = rule(Metric::MemoryBytes, (500 * MB) as f64, None);
        r.scope.process_name = Some("dropbox".into());
        assert_eq!(with(r, 60).tick(T, &l, None, None)[0].matched.pid, Some(20));
        let mut r = rule(Metric::CpuPercent, 30.0, None);
        r.scope.pid = Some(11);
        assert_eq!(with(r, 60).tick(T, &l, None, None)[0].matched, Matched { pid: Some(11), value: Some(40.0) });
    }

    #[test]
    fn averages_wait_for_the_whole_window() {
        let l = city();
        let mut e = with(rule(Metric::CpuPercent, 70.0, Some(60)), 60);
        let mut at = None;
        for s in 0..90 {
            if !e.tick(T + s * 1000, &l, None, None).is_empty() {
                at.get_or_insert(s);
            }
        }
        assert_eq!(at, Some(60));
    }

    #[test]
    fn the_cooldown_holds_back_the_next_one() {
        let mut l = city();
        let mut e = with(rule(Metric::CpuPercent, 70.0, None), 300);
        assert_eq!(e.tick(T, &l, None, None).len(), 1);
        l.get_mut(&20).unwrap().cpu_percent = Some(99.0);
        assert!(e.tick(T + 1000, &l, None, None).is_empty(), "another app, too soon");
        let f = e.tick(T + 300_000, &l, None, None);
        assert_eq!(f[0].matched.pid, Some(20), "and it's not forgotten");
    }

    fn vitals(battery: f32, temp: f32) -> Vitals {
        Vitals {
            at_unix_ms: T, cpu_cores: None, cpu_temp_c: Some(temp), gpu_temp_c: None, fan_rpm: None, cpu_power_w: None, gpu_power_w: None,
            memory_used_bytes: None, memory_total_bytes: None, memory_pressure: None, battery_percent: Some(battery), on_charger: Some(false),
            disk_free_bytes: None, disk_total_bytes: None,
        }
    }

    #[test]
    fn battery_below_and_temperature_above() {
        let l = city();
        let mut e = with(Rule { op: "<".into(), ..rule(Metric::BatteryPercent, 20.0, None) }, 60);
        assert!(e.tick(T, &l, Some(&vitals(21.0, 60.0)), None).is_empty());
        assert_eq!(e.tick(T + 1000, &l, Some(&vitals(19.0, 60.0)), None)[0].matched, Matched { pid: None, value: Some(19.0) });
        assert_eq!(with(rule(Metric::TemperatureC, 90.0, None), 60).tick(T, &l, Some(&vitals(50.0, 95.0)), None).len(), 1);
        assert!(with(rule(Metric::TemperatureC, 90.0, None), 60).tick(T, &l, None, None).is_empty(), "no reading yet");
    }

    #[test]
    fn events_and_build_lengths() {
        let l = city();
        let crash = |name: &str| CityEvent { event_id: "c1".into(), at_unix_ms: T, kind: EventKind::Crash { process_name: name.into(), pid: None, report_path: String::new() } };
        let any = Rule { event_type: Some("crash".into()), value: None, ..rule(Metric::Event, 1.0, None) };
        assert_eq!(with(any.clone(), 60).on_event(&crash("Notes"), &l).len(), 1);
        let notes = Rule { scope: Scope { process_name: Some("notes".into()), ..Default::default() }, ..any };
        assert_eq!(with(notes.clone(), 60).on_event(&crash("Notes"), &l).len(), 1, "gone, but the event has its name");
        assert!(with(notes, 60).on_event(&crash("Mail"), &l).is_empty());
        let build = |s: f64| CityEvent { event_id: "b1".into(), at_unix_ms: T, kind: EventKind::BuildFinished { pid: 9, tool: "cargo".into(), duration_s: s, exit_status: None } };
        let mut e = with(rule(Metric::BuildDurationS, 300.0, None), 60);
        assert!(e.on_event(&build(299.0), &l).is_empty());
        assert_eq!(e.on_event(&build(301.0), &l)[0].matched, Matched { pid: Some(9), value: Some(301.0) });
    }

    #[test]
    fn rules_that_make_no_sense_say_why() {
        let bad = |r: Rule| check(&r).unwrap_err();
        assert!(bad(rule(Metric::UploadBytesTotal, 1.0, None)).contains("time window"));
        assert!(bad(rule(Metric::CpuPercent, 0.0, None)).contains("above zero"));
        assert!(bad(rule(Metric::Event, 1.0, None)).contains("what should happen"));
        let mut r = rule(Metric::BatteryPercent, 20.0, None);
        r.scope.process_name = Some("Mail".into());
        assert!(bad(r).contains("whole Mac"));
        let mut r = rule(Metric::CpuPercent, 5.0, None);
        r.scope.district = Some("atlantis".into());
        assert!(bad(r).contains("atlantis"));
    }

    #[test]
    fn the_contract_example_is_a_valid_rule() {
        let r: Rule = serde_json::from_str(
            r#"{ "metric": "upload_bytes_total", "scope": { "pid": null, "process_name": null, "district": null, "destination_id": null },
                 "op": ">", "value": 104857600, "window_s": 600, "event_type": null }"#,
        )
        .unwrap();
        check(&r).unwrap();
        let f = with(r, 900).tick(T, &city(), None, Some(&[sent(10, 101)]));
        assert_eq!(serde_json::to_value(&f[0]).unwrap(), serde_json::json!({ "watch_id": "w1", "at_unix_ms": T, "matched": { "pid": 10, "value": 105906176.0 } }));
    }

    #[test]
    fn saved_and_read_back() {
        let dir = std::env::temp_dir().join(format!("underground-watches-{}", std::process::id()));
        let path = dir.join("watches.json");
        let mut e = Engine::default();
        e.load(path.clone()).unwrap();
        e.create("one", rule(Metric::CpuPercent, 5.0, None), 1).unwrap();
        let two = e.create("two", rule(Metric::CpuPercent, 6.0, None), 900).unwrap();
        let mut one_pid = rule(Metric::CpuPercent, 7.0, None);
        one_pid.scope.pid = Some(10);
        e.create("three", one_pid, 900).unwrap();
        e.remove("w1").unwrap();
        assert!(e.remove("w1").is_err());
        let mut again = Engine::default();
        again.load(path.clone()).unwrap();
        assert_eq!(again.list(), vec![two], "the pid watch stays behind");
        std::fs::write(&path, "not json").unwrap();
        assert!(Engine::default().load(path.clone()).unwrap_err().contains("kept as"));
        assert!(dir.join("watches.json.unreadable").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
