//! Tauri commands from CONTRACTS.md ("Commands"). Lane: shell.

use tauri::State;

use crate::collector;

/// `resync`: the frontend asks for a fresh `snapshot` event (after a tick gap, or when it starts
/// listening). The collector loop sends it on its next tick.
#[tauri::command]
pub fn resync(collector: State<'_, collector::Handle>) {
    collector.resync();
}
