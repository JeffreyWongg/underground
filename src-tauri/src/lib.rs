use std::sync::{Arc, Mutex, mpsc};

use guide::notices::Notices;
use tauri::{Emitter, Manager};

pub mod collector;
mod commands;
mod config;
pub mod guide;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    config::load_dotenv();

    tauri::Builder::default()
        .setup(|app| {
            // The collector runs on its own thread and pushes CONTRACTS.md events to the webview.
            let handle = app.handle().clone();
            let (to_guide, events) = mpsc::channel::<collector::record::CityEvent>();
            let collector = collector::spawn(move |out| {
                let sent = match out {
                    collector::Output::Snapshot(s) => handle.emit("snapshot", s),
                    collector::Output::Delta(d) => handle.emit("delta", d),
                    collector::Output::Vitals(v) => handle.emit("vitals", v),
                    collector::Output::CityEvent(e) => {
                        // The city hears about it first, so a notice can point at it.
                        let sent = handle.emit("city_event", &e);
                        let _ = to_guide.send(e);
                        sent
                    }
                    collector::Output::FeatureOff(f) => handle.emit("feature_off", f),
                    collector::Output::Connections(c) => handle.emit("connections", c),
                };
                sent.is_ok()
            });
            app.manage(collector.clone());

            // Notices are worded on their own thread, so the collector never waits for them.
            let notices = Arc::new(Mutex::new(Notices::default()));
            app.manage(notices.clone());
            let handle = app.handle().clone();
            std::thread::Builder::new().name("notices".into()).spawn(move || {
                for e in events {
                    let notice = collector.read(|l| notices.lock().ok()?.on_event(&e, l)).flatten();
                    if let Some(n) = notice {
                        let _ = handle.emit("notice", n);
                    }
                }
            })?;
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
        .invoke_handler(tauri::generate_handler![commands::resync, commands::process_details, commands::why_chain, commands::set_settings, commands::perf_mode, commands::perf_report])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
