# Underground

Your Mac as a living 3D city that reacts to what you do. Apps are districts, builds are construction sites, crashes are collapses, memory pressure floods the streets, network traffic drives out to the companies your Mac talks to, and you can rewind the last 24 hours. Click anything to see why it's happening. No AI model, no account: everything stays on your Mac.

![The city: a hand-drawn motherboard with every running app as a building](docs/screenshots/board-day.png)

Everything is worked out on the Mac itself: no account, no AI model, and the app makes no network requests of its own.

Status: in progress; docs/BUILD.md says what works and what's next.

## Run it
Needs an Apple Silicon Mac, the Xcode Command Line Tools, Rust (rustup) and Node LTS.
1. `npm install`
2. `src-tauri/resources/geo/fetch.sh` once, for the offline IP databases (optional: without them, the companies your Mac talks to show as unknown).
3. `npm run tauri dev`, or `npm run tauri build -- --bundles app` for the real app.

Tests: `npx vitest run`, and `cargo test` in `src-tauri/`.

## Layout
| Path | What |
|---|---|
| `src/world/` | The 3D city |
| `src/ui/` | Panels and notes |
| `src/app/` | The page, the store and live data (`data/`), fixtures and measuring (`dev/`) |
| `src-tauri/src/collector/` | Reads the Mac: `processes/`, `happenings/` (builds, crashes...), `sensors/`, `net/`, `history/` |
| `src-tauri/src/guide/` | "Why?" and notices: rules and templates |
| `src-tauri/src/` | The app shell: commands, notifications |
| `src-tauri/examples/` | Small programs that check the collector against the real Mac |
| `src-tauri/scenes/` | Recorded moments the "Why?" tests run on |
| `docs/` | The plan, build log, contracts, design rules, specs, screenshots |
| `tools/` | `next` (where the project is) and `board` (the message board) |

## For agents
Start with CLAUDE.md. It loads the plan, the lanes, the contracts and the build steps.
