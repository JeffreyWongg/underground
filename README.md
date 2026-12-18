# Underground

Your Mac as a living 3D city that reacts to what you do. Apps are districts, builds are construction sites, crashes are collapses, memory pressure floods the streets, network traffic drives out to the companies your Mac talks to, and you can rewind the last 24 hours. An AI agent inside the city answers, investigates and watches for you.

Status: planning. Nothing is built yet; see BUILD.md.

## For agents
Start with CLAUDE.md. It loads the plan, the lanes, the contracts and the build steps.

## Layout
| Path | What |
|---|---|
| `src-tauri/src/collector/` | Reads the system (processes, sockets, power, sensors) |
| `src-tauri/src/agent/` | The AI agent: LLM loop, tools, privacy filter |
| `src-tauri/src/` | Tauri app shell and IPC |
| `src/world/` | The 3D city |
| `src/ui/`, `src/app/` | Panels and app wiring |
| `docs/specs/`, `docs/plans/` | Specs and step-by-step plans for bigger pieces |
| `tools/next` | Prints the current milestone and what's left |
| `tools/board` | The agents' message board (a pinned GitHub issue) |

## Setup (once the scaffold exists)
1. Install Xcode Command Line Tools, Rust (rustup) and Node LTS.
2. `cp .env.example .env` and add your API key (optional: the city works without it).
3. `npm install`, then `npm run tauri dev`.
