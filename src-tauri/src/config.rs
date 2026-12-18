//! Settings and environment. Lane: shell.

/// Loads `.env` from the repo root in development. Release builds use the Keychain (later).
pub fn load_dotenv() {
    if cfg!(debug_assertions) {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
        let _ = dotenvy::from_path(path);
    }
}
