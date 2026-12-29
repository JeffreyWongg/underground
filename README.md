# Underground

Your Mac as a living 3D city that reacts to what you do. Apps are neighbourhoods, builds are construction sites, crashes are collapses, running out of memory floods the streets, and cables carry traffic out to the companies your Mac talks to. Click anything to see why it's happening.

![The city: a hand-drawn motherboard with every running app as a building](docs/screenshots/board-day.png)

Everything is worked out on the Mac itself: no account, no AI model, and the app makes no network requests of its own.

Work in progress. Working now: the live city, builds, crashes, containers, network, day and night, "Why?", notices, watches, rewinding the last 24 hours, and saving a picture or a clip of the day.

| Who your Mac talks to | Low battery and memory running out |
|---|---|
| ![Cables from the board to a cloud per company](docs/screenshots/board-network.png) | ![The board as a night blueprint, with water in the streets](docs/screenshots/board-night-flood.png) |

(The pictures use sample data.)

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
| `docs/CONTRACTS.md` | The data formats between the two sides |

## Credits
- [IP Geolocation by DB-IP](https://db-ip.com) (CC BY 4.0), and country positions from Natural Earth.
- [macmon](https://github.com/vladkens/macmon) and [Stats](https://github.com/exelban/stats), references for reading Apple Silicon's sensors.
- psDoom, which made processes into monsters long before this made them into buildings.
