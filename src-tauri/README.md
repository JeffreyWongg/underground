# src-tauri/: the Rust side

Tauri v2 app. `src/collector/` and `src/agent/` are their own lanes (see their READMEs). Everything else in `src/` (main, lib, commands, events, settings, keychain) is the shell lane. Commands and events must match CONTRACTS.md exactly.
