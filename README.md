# Underground

Why is your Mac so slow? Underground turns it into a little city, so you can see what it's doing and why.

![A green motherboard is redrawn in ink and becomes a city, where every building is something running on the Mac](docs/screenshots/intro.gif)

**[Try it in your browser](#try-it)** · **[Get it on your Mac](#get-it-on-your-mac)** · **[Questions](#questions)**

## Why
Your Mac gets slow, the battery drains, something is uploading, and Activity Monitor gives you a list of 600 names. Underground shows you the same Mac as a place. You can see what's big, what's busy and what just went wrong, then click it and ask why.

![Memory runs out and the streets flood. A notice names Chrome, the camera flies to it, and "Why?" lists the reasons](docs/screenshots/why.gif)

Here Chrome has filled the memory. The streets flood, a notice says who did it, and "Why?" explains it in plain sentences.

![The whole city with its labels: neighbourhoods of apps around the processor, memory, storage and battery](docs/screenshots/board-day.png)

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
