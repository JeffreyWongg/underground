# src-tauri/: the Rust side

Tauri v2 app. `src/collector/` reads the Mac, `src/guide/` words the explanations, and the rest of `src/` is the app shell (commands, events, notifications). Commands and events match docs/CONTRACTS.md exactly. `examples/` checks the collector against the real Mac; `scenes/` holds recorded moments for the "Why?" tests.
