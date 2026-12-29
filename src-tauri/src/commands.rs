//! Tauri commands from CONTRACTS.md ("Commands"). Lane: shell.

use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, State};

use crate::collector;
use crate::collector::watches::{Rule, Watch};
use crate::guide::notices::Notices;
use crate::guide::why;

/// `resync`: the frontend asks for a fresh `snapshot` event (after a tick gap, or when it starts
/// listening). The collector loop sends it on its next tick.
#[tauri::command]
pub fn resync(collector: State<'_, collector::Handle>) {
    collector.resync();
}

/// Dev-only: true when the app was started with UNDERGROUND_PERF=1 (the perf-check skill).
#[tauri::command]
pub fn perf_mode() -> bool {
    std::env::var("UNDERGROUND_PERF").is_ok_and(|v| v == "1")
}

/// Dev-only: a line of perf results from the webview, printed to the app's stderr.
#[tauri::command]
pub fn perf_report(text: String) {
    eprintln!("[underground] {text}");
}

/// `process_details`: the newest record for `pid` plus its children, open file count and recent
/// city events (CONTRACTS.md, "Commands"). An error if the process isn't running.
#[tauri::command]
pub fn process_details(
    collector: State<'_, collector::Handle>,
    pid: u32,
) -> Result<collector::processes::details::ProcessDetails, String> {
    collector.process_details(pid).ok_or_else(|| format!("process {pid} isn't running"))
}

/// `why_chain`: the stops that explain a building or a city event, nearest cause first
/// (CONTRACTS.md, "Why chains"). An empty list when nothing is known about it.
#[tauri::command]
pub fn why_chain(collector: State<'_, collector::Handle>, target: String, id: serde_json::Value) -> Result<why::WhyChain, String> {
    let t = match (target.as_str(), &id) {
        ("building", serde_json::Value::Number(n)) => why::Target::Building(n.as_u64().ok_or("a building id is a pid")? as u32),
        ("event", serde_json::Value::String(s)) => why::Target::Event(s.clone()),
        _ => return Err(format!("why_chain takes a building pid or an event id, not {target} {id}")),
    };
    let now = collector::now_ms();
    let stops = collector.read(|l| why::chain(l, &t, now)).unwrap_or_default();
    Ok(why::WhyChain { stops })
}

/// `set_settings`: only `notices` (on, or muted) does anything so far; labels and the home city
/// come with their own steps. The window keeps the settings and sends them once it's listening,
/// which also lets a notice from startup through.
#[tauri::command]
pub fn set_settings(app: AppHandle, state: State<'_, Arc<Mutex<Notices>>>, notices: Option<bool>) -> Result<serde_json::Value, String> {
    if let Some(on) = notices {
        let waiting = state.lock().map_err(|e| e.to_string())?.set_enabled(on);
        for n in waiting {
            app.emit("notice", n).map_err(|e| e.to_string())?;
        }
    }
    Ok(serde_json::json!({ "ok": true }))
}

/// `create_watch`: stores the watch and starts checking it, or says why the rule won't work. macOS
/// asks about notifications the first time, when it's clear what they're for.
#[tauri::command(rename_all = "snake_case")]
pub fn create_watch(collector: State<'_, collector::Handle>, label: String, rule: Rule, cooldown_s: u64) -> Result<Watch, String> {
    let w = collector.watches().create(&label, rule, cooldown_s)?;
    crate::notify::ask();
    Ok(w)
}

#[tauri::command]
pub fn list_watches(collector: State<'_, collector::Handle>) -> Vec<Watch> {
    collector.watches().list()
}

#[tauri::command(rename_all = "snake_case")]
pub fn remove_watch(collector: State<'_, collector::Handle>, watch_id: String) -> Result<serde_json::Value, String> {
    collector.watches().remove(&watch_id)?;
    Ok(serde_json::json!({ "ok": true }))
}
