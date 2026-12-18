// Prevents an extra console window on Windows in release (from the Tauri template).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    underground_lib::run()
}
