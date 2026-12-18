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
        .invoke_handler(tauri::generate_handler![commands::resync])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
