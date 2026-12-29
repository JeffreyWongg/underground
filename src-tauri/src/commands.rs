//! Tauri commands from docs/CONTRACTS.md ("Commands").

use crate::collector::history::{self, History, line::Frame};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, State};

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

/// Dev-only: true when the app was started with UNDERGROUND_PERF=1.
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
/// city events (docs/CONTRACTS.md, "Commands"). An error if the process isn't running.
#[tauri::command]
pub fn process_details(
    collector: State<'_, collector::Handle>,
    pid: u32,
) -> Result<collector::processes::details::ProcessDetails, String> {
    collector.process_details(pid).ok_or_else(|| format!("process {pid} isn't running"))
}

/// `why_chain`: the stops that explain a building or a city event, nearest cause first
/// (docs/CONTRACTS.md, "Why chains"). An empty list when nothing is known about it.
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

/// `history_range`: how far back the city can be rewound, and what happened in that time.
#[tauri::command]
pub fn history_range(history: State<'_, Arc<History>>) -> history::Range {
    history.range()
}

/// `history_frame`: the saved moment nearest to a time. Reads files, so not on the main thread.
#[tauri::command(async, rename_all = "snake_case")]
pub fn history_frame(history: State<'_, Arc<History>>, at_unix_ms: u64) -> Result<Frame, String> {
    history.frame(at_unix_ms).ok_or_else(|| "nothing is saved yet".to_string())
}

/// `history_frames`: moments evenly spread over a stretch, for playing it back.
#[tauri::command(async, rename_all = "snake_case")]
pub fn history_frames(history: State<'_, Arc<History>>, from_unix_ms: u64, to_unix_ms: u64, max_frames: usize) -> Vec<Frame> {
    history.frames(from_unix_ms, to_unix_ms, max_frames)
}

/// `wipe_history`: deletes everything saved, for good. The page asks first.
#[tauri::command(async)]
pub fn wipe_history(history: State<'_, Arc<History>>) -> Result<serde_json::Value, String> {
    history.wipe()?;
    Ok(serde_json::json!({ "ok": true }))
}

fn pictures_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().picture_dir().map(|d| d.join("Underground")).map_err(|e| e.to_string())
}

/// `save_screenshot`: a PNG of the city, in Pictures/Underground. `labels` says whether names are
/// in it; the page drew it, so there's nothing to do with that here.
#[tauri::command(async, rename_all = "snake_case")]
pub fn save_screenshot(app: AppHandle, png_base64: String, labels: bool) -> Result<serde_json::Value, String> {
    let _ = labels;
    Ok(serde_json::json!({ "path": crate::pictures::save(&pictures_dir(&app)?, "png", &png_base64)? }))
}

/// `save_clip`: the same for an MP4.
#[tauri::command(async, rename_all = "snake_case")]
pub fn save_clip(app: AppHandle, mp4_base64: String, labels: bool) -> Result<serde_json::Value, String> {
    let _ = labels;
    Ok(serde_json::json!({ "path": crate::pictures::save(&pictures_dir(&app)?, "mp4", &mp4_base64)? }))
}

/// `show_in_finder`: selects a saved picture or clip in the Finder. Nothing else can be shown.
#[tauri::command(async)]
pub fn show_in_finder(app: AppHandle, path: std::path::PathBuf) -> Result<(), String> {
    if !crate::pictures::is_ours(&pictures_dir(&app)?, &path) {
        return Err("that isn't one of this app's pictures".to_string());
    }
    std::process::Command::new("/usr/bin/open").arg("-R").arg(&path).status().map(|_| ()).map_err(|e| e.to_string())
}
