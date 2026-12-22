# Underground

Your Mac as a living 3D city that reacts to what you do. Apps are districts, builds are construction sites, crashes are collapses, memory pressure floods the streets, network traffic drives out to the companies your Mac talks to, and you can rewind the last 24 hours. Click anything to see why it's happening. No AI model, no account: everything stays on your Mac.

Status: in progress; see BUILD.md.

## For agents
Start with CLAUDE.md. It loads the plan, the lanes, the contracts and the build steps.

## Layout
| Path | What |
|---|---|
| `src-tauri/src/collector/` | Reads the system (processes, sockets, power, sensors) |
| `src-tauri/src/guide/` | Why chains and notices (rules and templates) |
| `src-tauri/src/` | Tauri app shell and IPC |
| `src/world/` | The 3D city |
| `src/ui/`, `src/app/` | Panels and app wiring |
| `docs/specs/`, `docs/plans/` | Specs and step-by-step plans for bigger pieces |
| `tools/next` | Prints the current milestone and what's left |
| `tools/board` | The agents' message board (a pinned GitHub issue) |

## Setup (once the scaffold exists)
1. Install Xcode Command Line Tools, Rust (rustup) and Node LTS.
2. `src-tauri/resources/geo/fetch.sh` once, for the offline IP databases (optional: without them destinations show as unknown).
3. `npm install`, then `npm run tauri dev`.
