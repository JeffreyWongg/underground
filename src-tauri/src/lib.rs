use std::sync::{Arc, Mutex, mpsc};

use guide::notices::Notices;
use tauri::{Emitter, Manager};

pub mod collector;
mod about;
mod commands;
mod config;
pub mod guide;
mod notify;
mod pictures;

/// What the notices thread is told about.
enum ForGuide {
    Event(collector::record::CityEvent),
    Watch(Box<collector::watches::WatchFired>),
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    config::load_dotenv();

    tauri::Builder::default()
        .menu(about::menu)
        .setup(|app| {
            // The collector runs on its own thread and pushes docs/CONTRACTS.md events to the webview.
            let handle = app.handle().clone();
            let (to_guide, events) = mpsc::channel::<ForGuide>();
            let collector = collector::spawn(move |out| {
                let sent = match out {
                    collector::Output::Snapshot(s) => handle.emit("snapshot", s),
                    collector::Output::Delta(d) => handle.emit("delta", d),
                    collector::Output::Vitals(v) => handle.emit("vitals", v),
                    collector::Output::CityEvent(e) => {
                        // The city hears about it first, so a notice can point at it.
                        let sent = handle.emit("city_event", &e);
                        let _ = to_guide.send(ForGuide::Event(e));
                        sent
                    }
                    collector::Output::WatchFired(f) => {
                        let sent = handle.emit("watch_fired", &f);
                        let _ = to_guide.send(ForGuide::Watch(f));
                        sent
                    }
                    collector::Output::FeatureOff(f) => handle.emit("feature_off", f),
                    collector::Output::Connections(c) => handle.emit("connections", c),
                };
                sent.is_ok()
            });
            app.manage(collector.clone());
            let saved = app.path().app_data_dir().map_err(|e| e.to_string()).and_then(|d| collector.watches().load(d.join("watches.json")));
            if let Err(e) = saved {
                eprintln!("[underground] watches: {e}");
            }

            let handle = app.handle().clone();
            // A measuring run plays made-up cities next to the real app: it keeps out of its history.
            let dir = if commands::perf_mode() {
                Err("measuring run".to_string())
            } else {
                app.path().app_data_dir().map(|d| d.join("history")).map_err(|e| e.to_string())
            };
            app.manage(collector::history::start(collector.clone(), dir, move |f| {
                let _ = handle.emit("feature_off", f);
            }));

            // Notices are worded on their own thread, so the collector never waits for them.
            let notices = Arc::new(Mutex::new(Notices::default()));
            app.manage(notices.clone());
            let handle = app.handle().clone();
            std::thread::Builder::new().name("notices".into()).spawn(move || {
                while let Ok(first) = events.recv() {
                    // A moment for a watch on the same event to arrive: it speaks instead.
                    std::thread::sleep(std::time::Duration::from_millis(100));
                    let batch: Vec<ForGuide> = std::iter::once(first).chain(events.try_iter()).collect();
                    for f in batch.iter().filter_map(|b| if let ForGuide::Watch(f) = b { Some(f) } else { None }) {
                        let Some(n) = collector.read(|l| notices.lock().ok()?.on_watch(f, l)).flatten() else { continue };
                        let in_front = handle.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
                        if !in_front {
                            notify::send(&format!("{}-{}", f.watch_id, f.at_unix_ms), &f.watch.label, &n.text);
                        }
                        let _ = handle.emit("notice", n);
                    }
                    for e in batch.iter().filter_map(|b| if let ForGuide::Event(e) = b { Some(e) } else { None }) {
                        if let Some(n) = collector.read(|l| notices.lock().ok()?.on_event(e, l)).flatten() {
                            let _ = handle.emit("notice", n);
                        }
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
        .invoke_handler(tauri::generate_handler![commands::resync, commands::process_details, commands::why_chain, commands::set_settings, commands::create_watch, commands::list_watches, commands::remove_watch, commands::history_range, commands::history_frame, commands::history_frames, commands::wipe_history, commands::save_screenshot, commands::save_clip, commands::show_in_finder, commands::perf_mode, commands::perf_report])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
