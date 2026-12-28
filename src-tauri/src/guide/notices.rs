//! Notices (PLAN.md Part 3, CONTRACTS.md `notice`): the city speaking up on its own when something
//! notable happens, one short sentence or two from a template, with somewhere for the camera to go.
//!
//! Quiet on purpose: at most one every `GAP_MS` unless something more serious than the last one
//! happens, and never the same thing twice within `REPEAT_MS`. Muted notices are dropped, not
//! saved up. Nothing is sent before the window is listening (`set_enabled`): the most serious
//! notice from the first moments waits for it, since a nearly full disk is noticed at startup.
//!
//! Watches are different: the user asked for those, so they always come through, muted or not (the
//! rule engine has its own cooldown). The city doesn't also mention an event a watch reported.

use std::collections::{HashMap, VecDeque};

use serde::Serialize;

use super::why::{self, StopId};
use super::words;
use crate::collector::Latest;
use crate::collector::record::{CityEvent, EventKind};
use crate::collector::watches::WatchFired;

/// Between two notices, unless the new one is more serious.
pub const GAP_MS: u64 = 3 * 60_000;
/// Before the same thing (this app crashing, memory at this level) is mentioned again.
pub const REPEAT_MS: u64 = 15 * 60_000;
/// A build this much longer than usual is worth a notice...
const SLOW_FACTOR: f64 = 2.0;
/// ...if it took at least this long (a 2 s check taking 5 s isn't news)...
const SLOW_MIN_S: f64 = 20.0;
/// ...and there are this many earlier ones to say what's usual.
const BUILDS_NEEDED: usize = 3;
const BUILDS_KEPT: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Warn,
    Serious,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Focus {
    pub target: &'static str,
    pub id: StopId,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Notice {
    pub notice_id: String,
    pub at_unix_ms: u64,
    /// `event | watch`
    pub source: &'static str,
    pub watch_id: Option<String>,
    pub text: String,
    pub focus: Option<Focus>,
    pub severity: Severity,
}

/// A notice before the rate limit: `key` names the thing it's about, for `REPEAT_MS`.
struct Draft {
    key: String,
    text: String,
    focus: Option<Focus>,
    severity: Severity,
}

#[derive(Default)]
pub struct Notices {
    /// `None` until the window is listening and has said whether notices are on.
    enabled: Option<bool>,
    waiting: Option<Notice>,
    waiting_watches: Vec<Notice>,
    /// Recent events a watch already reported.
    reported: VecDeque<String>,
    last: Option<(u64, Severity)>,
    said: HashMap<String, u64>,
    /// Recent build lengths by app and tool, since the app started.
    builds: HashMap<(u32, String), VecDeque<f64>>,
    /// The app (block) each running build belongs to: its process is gone when it finishes.
    running: HashMap<u32, u32>,
    next_id: u64,
}

impl Notices {
    /// The mute setting. Returns the notices that were waiting for the window.
    pub fn set_enabled(&mut self, on: bool) -> Vec<Notice> {
        self.enabled = Some(on);
        let mut out: Vec<Notice> = self.waiting.take().filter(|_| on).into_iter().collect();
        out.append(&mut self.waiting_watches);
        out
    }

    /// Call when a watch fires, before `on_event` for the event that set it off. `None` only while
    /// the window isn't listening yet; then it waits.
    pub fn on_watch(&mut self, f: &WatchFired, l: &Latest) -> Option<Notice> {
        let (text, focus, severity) = super::watching::notice(f, l);
        if let Some(e) = &f.event {
            self.reported.push_back(e.event_id.clone());
            if self.reported.len() > 50 {
                self.reported.pop_front();
            }
        }
        self.next_id += 1;
        let n = Notice {
            notice_id: format!("n{}", self.next_id),
            at_unix_ms: f.at_unix_ms,
            source: "watch",
            watch_id: Some(f.watch_id.clone()),
            text,
            focus,
            severity,
        };
        if self.enabled.is_none() {
            self.waiting_watches.push(n);
            return None;
        }
        Some(n)
    }

    /// Call with every city event; returns the notice to send now, if it deserves one.
    pub fn on_event(&mut self, e: &CityEvent, l: &Latest) -> Option<Notice> {
        // Always drafted, even when muted: build lengths are learned here.
        let d = self.draft(e, l)?;
        if self.enabled == Some(false) || self.reported.contains(&e.event_id) || !self.allowed(&d, e.at_unix_ms) {
            return None;
        }
        self.last = Some((e.at_unix_ms, d.severity));
        self.said.retain(|_, at| e.at_unix_ms.saturating_sub(*at) < REPEAT_MS);
        self.said.insert(d.key, e.at_unix_ms);
        self.next_id += 1;
        let n = Notice {
            notice_id: format!("n{}", self.next_id),
            at_unix_ms: e.at_unix_ms,
            source: "event",
            watch_id: None,
            text: d.text,
            focus: d.focus,
            severity: d.severity,
        };
        if self.enabled.is_none() {
            // `allowed` only lets a more serious one replace it.
            self.waiting = Some(n);
            return None;
        }
        Some(n)
    }

    fn allowed(&self, d: &Draft, now_ms: u64) -> bool {
        if self.said.get(&d.key).is_some_and(|at| now_ms.saturating_sub(*at) < REPEAT_MS) {
            return false;
        }
        self.last.is_none_or(|(at, sev)| now_ms.saturating_sub(at) >= GAP_MS || d.severity > sev)
    }

    fn draft(&mut self, e: &CityEvent, l: &Latest) -> Option<Draft> {
        let at_event = || Some(Focus { target: "event", id: StopId::Name(e.event_id.clone()) });
        match &e.kind {
            EventKind::MemoryPressureChanged { level } => {
                let (lead, severity) = match *level {
                    "warn" => ("Memory's getting tight.", Severity::Warn),
                    "critical" => ("Memory's nearly full.", Severity::Serious),
                    _ => return None,
                };
                let top = why::top_apps(l, |r| r.memory_bytes.map(|m| m as f64)).into_iter().next();
                let (text, focus) = match top {
                    Some((pid, name, sum, n)) => (
                        format!("{lead} {name} is using {}{}.", words::bytes(sum as u64), why::across(n)),
                        Some(Focus { target: "building", id: StopId::Pid(pid) }),
                    ),
                    None => (lead.to_string(), at_event()),
                };
                Some(Draft { key: format!("memory {level}"), text, focus, severity })
            }
            EventKind::Crash { process_name, pid, .. } => Some(Draft {
                key: format!("crash {process_name}"),
                text: format!("{process_name} crashed."),
                // Without a matched building there's no rubble to look at.
                focus: pid.and_then(|_| at_event()),
                severity: Severity::Warn,
            }),
            EventKind::Spike { pid, metric, value, sustained_s } => {
                let r = l.records.get(pid)?;
                let part = why::group_root(l, r).filter(|g| g.pid != *pid && g.name != r.name).map(|g| format!(", part of {},", g.name)).unwrap_or_default();
                let text = if *metric == "memory" {
                    format!("{}{part} has grown to {} of memory.", r.name, words::bytes(*value as u64))
                } else {
                    format!("{}{part} has been working hard for {}: {} now.", r.name, words::duration(*sustained_s), words::cpu(*value as f32))
                };
                Some(Draft { key: format!("{metric} {}", r.name), text, focus: Some(Focus { target: "building", id: StopId::Pid(*pid) }), severity: Severity::Info })
            }
            EventKind::DiskLow { disk_free_bytes } => Some(Draft {
                key: "disk".into(),
                text: format!("The disk is nearly full: {} left.", words::bytes(*disk_free_bytes)),
                focus: at_event(),
                severity: Severity::Warn,
            }),
            EventKind::BuildStarted { pid, group_id, .. } => {
                self.running.insert(*pid, *group_id);
                None
            }
            EventKind::BuildFinished { pid, tool, duration_s, exit_status } => {
                let app = self.running.remove(pid)?;
                // A failed build stops early, so it says nothing about how long they take.
                if exit_status.is_some_and(|s| s != 0) {
                    return None;
                }
                let past = self.builds.entry((app, tool.clone())).or_default();
                let usual = median(past);
                past.push_back(*duration_s);
                if past.len() > BUILDS_KEPT {
                    past.pop_front();
                }
                let usual = usual?;
                if *duration_s < SLOW_MIN_S || *duration_s < usual * SLOW_FACTOR {
                    return None;
                }
                Some(Draft {
                    key: format!("slow {app} {tool}"),
                    text: format!("That {} took {}. They usually take about {}.", words::build(tool), words::duration(*duration_s), words::duration(usual)),
                    // The build's own building is gone; the app it ran in is still there.
                    focus: l.records.contains_key(&app).then_some(Focus { target: "building", id: StopId::Pid(app) }),
                    severity: Severity::Info,
                })
            }
            EventKind::ContainerUp { .. } | EventKind::ContainerDown { .. } | EventKind::BatteryChanged { .. } => None,
        }
    }
}

/// The middle length, once there are enough builds to call anything usual.
fn median(past: &VecDeque<f64>) -> Option<f64> {
    if past.len() < BUILDS_NEEDED {
        return None;
    }
    let mut v: Vec<f64> = past.iter().copied().collect();
    v.sort_by(f64::total_cmp);
    Some(v[v.len() / 2])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::{District, Kind, ProcessRecord};

    const T: u64 = 1_766_035_300_000;
    const GB: u64 = 1024 * 1024 * 1024;

    fn rec(pid: u32, group: u32, name: &str, mem: u64) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid: if pid == group { 1 } else { group },
            name: name.into(),
            exe_path: format!("/bin/{name}"),
            kind: Kind::App,
            district: District::Browser,
            group_id: group,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(1.0),
            memory_bytes: Some(mem),
            threads: Some(4),
            disk_read_bytes_per_s: Some(0),
            disk_write_bytes_per_s: Some(0),
            started_at_unix_s: Some(T / 1000 - 600),
            restricted: false,
        }
    }

    fn city() -> Latest {
        let recs = [rec(10, 10, "Google Chrome", 3 * GB), rec(11, 10, "Google Chrome Helper", 6 * GB), rec(20, 20, "Terminal", GB)];
        Latest { records: recs.into_iter().map(|r| (r.pid, r)).collect(), ..Default::default() }
    }

    fn ev(at: u64, kind: EventKind) -> CityEvent {
        CityEvent { event_id: format!("e{at}"), at_unix_ms: at, kind }
    }

    fn pressure(at: u64, level: &'static str) -> CityEvent {
        ev(at, EventKind::MemoryPressureChanged { level })
    }

    fn crash(at: u64, name: &str, pid: Option<u32>) -> CityEvent {
        ev(at, EventKind::Crash { process_name: name.into(), pid, report_path: "/x.ips".into() })
    }

    fn on() -> Notices {
        let mut n = Notices::default();
        assert!(n.set_enabled(true).is_empty());
        n
    }

    #[test]
    fn memory_names_the_biggest_app_and_points_at_it() {
        let n = on().on_event(&pressure(T, "warn"), &city()).unwrap();
        assert_eq!(n.text, "Memory's getting tight. Google Chrome is using 9.0 GB across 2 processes.");
        assert_eq!(n.focus, Some(Focus { target: "building", id: StopId::Pid(10) }));
        assert_eq!(n.severity, Severity::Warn);
        assert!(on().on_event(&pressure(T, "normal"), &city()).is_none());
    }

    #[test]
    fn matches_the_contract_shape() {
        let n = on().on_event(&pressure(T, "critical"), &city()).unwrap();
        let v = serde_json::to_value(&n).unwrap();
        assert_eq!(v["notice_id"], "n1");
        assert_eq!(v["source"], "event");
        assert_eq!(v["severity"], "serious");
        assert!(v["watch_id"].is_null());
        assert_eq!(v["focus"], serde_json::json!({ "target": "building", "id": 10 }));
    }

    #[test]
    fn one_every_few_minutes_unless_more_serious() {
        let (mut n, l) = (on(), city());
        assert!(n.on_event(&pressure(T, "warn"), &l).is_some());
        assert!(n.on_event(&crash(T + 5_000, "Notes", Some(20)), &l).is_none(), "same severity, too soon");
        assert!(n.on_event(&pressure(T + 10_000, "critical"), &l).is_some(), "more serious gets through");
        assert!(n.on_event(&crash(T + 10_000 + GAP_MS, "Notes", Some(20)), &l).is_some(), "after the gap");
    }

    #[test]
    fn the_same_thing_is_not_repeated() {
        let (mut n, l) = (on(), city());
        assert!(n.on_event(&crash(T, "helper", None), &l).is_some());
        assert!(n.on_event(&crash(T + GAP_MS + 1, "helper", None), &l).is_none());
        assert!(n.on_event(&crash(T + REPEAT_MS, "helper", None), &l).is_some());
    }

    #[test]
    fn muted_notices_are_dropped_for_good() {
        let (mut n, l) = (Notices::default(), city());
        n.set_enabled(false);
        assert!(n.on_event(&pressure(T, "critical"), &l).is_none());
        assert!(n.set_enabled(true).is_empty(), "nothing saved up");
        // And a muted one doesn't use up the rate limit.
        assert!(n.on_event(&pressure(T + 1000, "critical"), &l).is_some());
    }

    #[test]
    fn startup_notices_wait_for_the_window() {
        let l = city();
        let disk = ev(T, EventKind::DiskLow { disk_free_bytes: 14 * GB });
        let mut n = Notices::default();
        assert!(n.on_event(&disk, &l).is_none());
        assert_eq!(n.set_enabled(true)[0].text, "The disk is nearly full: 14.0 GB left.");
        assert!(n.set_enabled(true).is_empty(), "sent once");
        let mut muted = Notices::default();
        muted.on_event(&disk, &l);
        assert!(muted.set_enabled(false).is_empty());
    }

    #[test]
    fn a_crash_without_a_building_has_nowhere_to_look() {
        let l = city();
        let n = on().on_event(&crash(T, "ghost", None), &l).unwrap();
        assert_eq!((n.text.as_str(), n.focus), ("ghost crashed.", None));
        assert!(on().on_event(&crash(T, "Terminal", Some(20)), &l).unwrap().focus.is_some());
    }

    #[test]
    fn spikes_say_how_hard_and_whose() {
        let l = city();
        let n = on().on_event(&ev(T, EventKind::Spike { pid: 11, metric: "cpu", value: 340.0, sustained_s: 10.0 }), &l).unwrap();
        assert_eq!(n.text, "Google Chrome Helper, part of Google Chrome, has been working hard for 10 seconds: 340% CPU (about 3.4 cores) now.");
        let gone = ev(T, EventKind::Spike { pid: 99, metric: "cpu", value: 100.0, sustained_s: 10.0 });
        assert!(on().on_event(&gone, &l).is_none(), "already quit");
    }

    fn build(n: &mut Notices, l: &Latest, at: u64, secs: f64, exit: Option<i32>) -> Option<Notice> {
        n.on_event(&ev(at, EventKind::BuildStarted { pid: 500, tool: "cargo".into(), group_id: 20, terminal_id: None }), l);
        n.on_event(&ev(at + 1, EventKind::BuildFinished { pid: 500, tool: "cargo".into(), duration_s: secs, exit_status: exit }), l)
    }

    #[test]
    fn a_build_twice_as_long_as_usual() {
        let (mut n, l) = (on(), city());
        assert!(build(&mut n, &l, T, 300.0, None).is_none(), "nothing to compare with yet");
        for s in [14.0, 15.0, 16.0] {
            assert!(build(&mut n, &l, T, s, None).is_none());
        }
        assert!(build(&mut n, &l, T, 2.0, Some(101)).is_none(), "failed: not counted");
        assert!(build(&mut n, &l, T, 28.0, None).is_none(), "longer, not twice");
        let got = build(&mut n, &l, T, 65.0, None).unwrap();
        assert_eq!(got.text, "That cargo build took 1 minute. They usually take about 16 seconds.");
        assert_eq!(got.focus, Some(Focus { target: "building", id: StopId::Pid(20) }));
    }

    #[test]
    fn short_builds_are_never_news() {
        let (mut n, l) = (on(), city());
        for _ in 0..3 {
            build(&mut n, &l, T, 2.0, None);
        }
        assert!(build(&mut n, &l, T, 12.0, None).is_none());
    }

    fn fired(rule: serde_json::Value, pid: Option<u32>, value: Option<f64>, event: Option<CityEvent>) -> WatchFired {
        use crate::collector::watches::{Matched, Watch};
        let watch = Watch { watch_id: "w1".into(), label: "label".into(), rule: serde_json::from_value(rule).unwrap(), cooldown_s: 900, enabled: true };
        WatchFired { watch_id: "w1".into(), at_unix_ms: T, matched: Matched { pid, value }, watch, event }
    }

    #[test]
    fn watches_say_what_was_measured() {
        let l = city();
        let text = |rule, pid, v| on().on_watch(&fired(rule, pid, Some(v), None), &l).unwrap().text;
        let up = serde_json::json!({ "metric": "upload_bytes_total", "value": 1.0, "window_s": 600 });
        let f = on().on_watch(&fired(up, Some(10), Some(110.0 * 1024.0 * 1024.0), None), &l).unwrap();
        assert_eq!(f.text, "Google Chrome has uploaded 110 MB in the last 10 minutes.");
        assert_eq!((f.source, f.watch_id.as_deref()), ("watch", Some("w1")));
        assert_eq!(f.focus, Some(Focus { target: "building", id: StopId::Pid(10) }));
        assert_eq!(text(serde_json::json!({ "metric": "cpu_percent", "value": 1.0, "window_s": 300 }), Some(20), 85.0), "Terminal has averaged 85% CPU over the last 5 minutes.");
        assert_eq!(text(serde_json::json!({ "metric": "cpu_percent", "value": 1.0, "window_s": 60 }), Some(20), 85.0), "Terminal has averaged 85% CPU over the last minute.");
        assert_eq!(text(serde_json::json!({ "metric": "memory_bytes", "value": 1.0 }), Some(10), 9.0 * GB as f64), "Google Chrome is using 9.0 GB of memory.");
        assert_eq!(text(serde_json::json!({ "metric": "battery_percent", "op": "<", "value": 20.0 }), None, 19.0), "The battery is at 19%.");
    }

    #[test]
    fn watches_get_through_mute_and_the_city_doesnt_repeat_them() {
        let (l, e) = (city(), crash(T, "Notes", None));
        let f = fired(serde_json::json!({ "metric": "event", "event_type": "crash" }), None, None, Some(e.clone()));
        let mut n = Notices::default();
        n.set_enabled(false);
        assert_eq!(n.on_watch(&f, &l).unwrap().text, "Notes crashed.");
        let mut n = on();
        assert!(n.on_watch(&f, &l).is_some());
        assert!(n.on_event(&e, &l).is_none(), "already said");
        let mut early = Notices::default();
        assert!(early.on_watch(&f, &l).is_none());
        assert_eq!(early.set_enabled(false).len(), 1, "waits for the window, muted or not");
    }
}
