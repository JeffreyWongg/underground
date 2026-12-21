use tauri::{Emitter, Manager};

mod agent;
pub mod collector;
mod commands;
mod config;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    config::load_dotenv();
    let agent_status = agent::key_status(std::env::var("ANTHROPIC_API_KEY").ok().as_deref());
    if let Some(off) = &agent_status {
        // feature_off is emitted to the frontend once the event wiring lands (M1 "wire real events").
        eprintln!("[underground] feature_off {}: {}", off.feature, off.message);
    }

    tauri::Builder::default()
        .setup(|app| {
            // The collector runs on its own thread and pushes CONTRACTS.md events to the webview.
            let handle = app.handle().clone();
            let collector = collector::spawn(move |out| {
                let sent = match out {
                    collector::Output::Snapshot(s) => handle.emit("snapshot", s),
                    collector::Output::Delta(d) => handle.emit("delta", d),
                    collector::Output::Vitals(v) => handle.emit("vitals", v),
                    collector::Output::CityEvent(e) => handle.emit("city_event", e),
                    collector::Output::FeatureOff(f) => handle.emit("feature_off", f),
                    collector::Output::Connections(c) => handle.emit("connections", c),
                };
                sent.is_ok()
            });
            app.manage(collector);
            // Perf runs keep the window on top, so macOS doesn't throttle a covered window.
            if commands::perf_mode()
                && let Some(w) = app.get_webview_window("main")
            {
                // On the main display, so the run measures the screen the user is looking at.
                if let Ok(Some(m)) = w.primary_monitor() {
                    let p = m.position();
                    let _ = w.set_position(tauri::PhysicalPosition::new(p.x + 80, p.y + 80));
                }
                let _ = w.set_always_on_top(true);
                let _ = w.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![commands::resync, commands::process_details, commands::perf_mode, commands::perf_report])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
