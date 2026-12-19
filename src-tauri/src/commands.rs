//! Tauri commands from CONTRACTS.md ("Commands"). Lane: shell.

use tauri::State;

use crate::collector;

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
) -> Result<collector::details::ProcessDetails, String> {
    collector.process_details(pid).ok_or_else(|| format!("process {pid} isn't running"))
}
