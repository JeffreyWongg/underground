//! Words for a watch that fired: what happened, from the measured value and the rule. No LLM.

use super::notices::{Focus, Severity};
use super::why::StopId;
use super::words;
use crate::collector::Latest;
use crate::collector::record::EventKind;
use crate::collector::watches::{Metric, WatchFired};

/// The notice's text, where the camera can go, and how serious it is.
pub fn notice(f: &WatchFired, l: &Latest) -> (String, Option<Focus>, Severity) {
    let building = f.matched.pid.filter(|p| l.records.contains_key(p)).map(|p| Focus { target: "building", id: StopId::Pid(p) });
    if let Some(e) = &f.event {
        let at_event = Some(Focus { target: "event", id: StopId::Name(e.event_id.clone()) });
        // A crash nobody matched to a building has no rubble to look at.
        let focus = if matches!(e.kind, EventKind::Crash { pid: None, .. }) { None } else { building.or(at_event) };
        return (event_text(&e.kind, l), focus, Severity::Warn);
    }
    let v = f.matched.value.unwrap_or_default();
    let who = f.matched.pid.and_then(|p| l.records.get(&p)).map_or("An app", |r| r.name.as_str());
    let window = f.watch.rule.window_s.map(|s| span(s as f64));
    let place = f.watch.rule.scope.destination_id.as_ref().map(|d| format!(" to {}", destination(d, l))).unwrap_or_default();
    let text = match (f.watch.rule.metric, window) {
        (Metric::UploadBytesTotal, Some(w)) => format!("{who} has uploaded {}{place} in the last {w}.", words::bytes(v as u64)),
        (Metric::DownloadBytesTotal, Some(w)) => {
            format!("{who} has downloaded {}{} in the last {w}.", words::bytes(v as u64), place.replacen(" to ", " from ", 1))
        }
        (Metric::CpuPercent, Some(w)) => format!("{who} has averaged {} over the last {w}.", words::cpu(v as f32)),
        (Metric::CpuPercent, None) => format!("{who} is using {}.", words::cpu(v as f32)),
        (Metric::MemoryBytes, Some(w)) => format!("{who} has averaged {} of memory over the last {w}.", words::bytes(v as u64)),
        (Metric::MemoryBytes, None) => format!("{who} is using {} of memory.", words::bytes(v as u64)),
        (Metric::TemperatureC, Some(w)) => format!("The processor has averaged {} °C over the last {w}.", v.round()),
        (Metric::TemperatureC, None) => format!("The processor is at {} °C.", v.round()),
        (Metric::BatteryPercent, Some(w)) => format!("The battery has averaged {}% over the last {w}.", v.round()),
        (Metric::BatteryPercent, None) => format!("The battery is at {}%.", v.round()),
        // Not reached (totals always have a window, the rest are events): the user's own words.
        _ => f.watch.label.clone(),
    };
    (text, building, Severity::Warn)
}

/// A window after "the last": "minute", "10 minutes".
fn span(s: f64) -> String {
    let w = words::duration(s);
    w.strip_prefix("1 ").map(str::to_string).unwrap_or(w)
}

fn destination(id: &str, l: &Latest) -> String {
    l.connections
        .as_ref()
        .and_then(|c| c.destinations.iter().find(|d| d.destination_id == id))
        .and_then(|d| d.org.clone())
        .unwrap_or_else(|| id.to_string())
}

fn event_text(k: &EventKind, l: &Latest) -> String {
    match k {
        EventKind::BuildStarted { tool, .. } => format!("{} started.", words::capital(&words::a_build(tool))),
        EventKind::BuildFinished { tool, duration_s, .. } => format!("{} finished after {}.", words::capital(&words::a_build(tool)), words::duration(*duration_s)),
        EventKind::Crash { process_name, .. } => format!("{process_name} crashed."),
        EventKind::ContainerUp { container_name, .. } => format!("The container {container_name} started."),
        EventKind::ContainerDown { container_name, .. } => format!("The container {container_name} stopped."),
        EventKind::Spike { pid, metric, value, .. } => {
            let who = l.records.get(pid).map_or("An app", |r| r.name.as_str());
            if *metric == "memory" {
                format!("{who} has grown to {} of memory.", words::bytes(*value as u64))
            } else {
                format!("{who} is working hard: {}.", words::cpu(*value as f32))
            }
        }
        EventKind::MemoryPressureChanged { level } => match *level {
            "warn" => "Memory's getting tight.".into(),
            "critical" => "Memory's nearly full.".into(),
            _ => "Memory pressure is back to normal.".into(),
        },
        EventKind::DiskLow { disk_free_bytes } => format!("The disk is nearly full: {} left.", words::bytes(*disk_free_bytes)),
        EventKind::BatteryChanged { battery_percent, on_charger } => {
            format!("The battery is at {}%, {} the charger.", battery_percent.round(), if *on_charger { "on" } else { "off" })
        }
    }
}
