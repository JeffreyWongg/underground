//! Tauri commands from CONTRACTS.md ("Commands"). Lane: shell.

/// `resync`: the frontend asks for a fresh `snapshot` event. Stub until the collector exists.
#[tauri::command]
pub fn resync() {}
