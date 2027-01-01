# Underground

Why is your Mac so slow? Underground turns it into a little city, so you can see what it's doing and why.

![A green motherboard is redrawn in ink and becomes a city, where every building is something running on the Mac](docs/screenshots/intro.gif)

**[Try it in your browser](#try-it)** · **[Get it on your Mac](#get-it-on-your-mac)** · **[Questions](#questions)**

## Why
Your Mac gets slow, the battery drains, something is uploading, and Activity Monitor gives you a list of 600 names. Underground shows you the same Mac as a place. You can see what's big, what's busy and what just went wrong, then click it and ask why.

![Memory runs out and the streets flood. A notice names Chrome, the camera flies to it, and "Why?" lists the reasons](docs/screenshots/why.gif)

Here Chrome has filled the memory. The streets flood, a notice says who did it, and "Why?" explains it in plain sentences.

![The whole city with its labels: neighbourhoods of apps around the processor, memory, storage and battery](docs/screenshots/board-day.png)

## How to read the city

| You see | It means |
|---|---|
| A building | Something running on your Mac |
| Taller | It's using more memory |
| Wider | It has more threads |
| More colour and lit windows | It's using more CPU |
| A neighbourhood | One kind of app: browsers, chat, developer tools, media... |
| The big blocks in the middle | Your Mac's own parts, with one tower per processor core |
| Parcels on the cables | Work, files, internet traffic and power on the move |
| A cloud | A company your Mac is talking to |
| A crane | Something is being built, like `cargo build` or `npm install` |
| Rubble | Something crashed in the last 3 minutes |
| A fenced yard | A Docker container |
| Water in the streets | Memory is running out |
| Cracks in the ground | The disk is nearly full |
| Night | The battery is at 20% or less and not charging |

Drag to look around, scroll to zoom, and click anything.

## What it does

| Builds put up a crane | Crashes fall down |
|---|---|
| ![A crane over a cargo build, and a panel with its numbers](docs/screenshots/build.gif) | ![Blender's building turns red and collapses into rubble](docs/screenshots/crash.gif) |
| **See who your Mac talks to** | **Low battery turns day into night** |
| ![A cloud for each company, joined to the board by cables](docs/screenshots/network.png) | ![The city as a night blueprint](docs/screenshots/night.png) |
| **Get told when something happens** | **Play your whole day back** |
| ![The watch form, and a notice that Chrome went over the limit](docs/screenshots/watches.png) | ![A day of the city playing along the timeline](docs/screenshots/rewind.gif) |

- **Ask why.** Click a building, a crash or a container and press "Why?". The camera walks you through what it's doing, what started it and what happened just before. If there's no clear cause, it says so.
- **Find what's slowing you down.** The 5 busiest things are always listed. Click one to fly to it.
- **Notices.** It speaks up when memory runs out, something crashes, the disk is nearly full or a build takes far longer than usual. You can mute them.
- **Watches.** "Tell me if anything uploads more than 100 MB in 10 minutes." Also for downloads, CPU, memory, temperature, battery, builds and crashes. You get a Mac notification if you're in another app.
- **Rewind.** Drag back through the last 24 hours, or play the day in about 20 seconds.
- **Share.** Save a picture, or a clip of your day. App names are always left out.

All the pictures on this page use sample data.

## Try it
The quickest way is a sample city in your browser. All it needs is git and [Node](https://nodejs.org) (22.12 or newer):

```sh
git clone https://github.com/JeffreyWongg/underground.git
cd underground
npm install
npm run dev
```

Open http://localhost:1420. The menu at the top switches between scenes: a crash, a build, too many tabs, a busy network and more. This is made-up data with shorter "Why?" answers, and watches don't go off. For your own Mac you need the app.

## Get it on your Mac
There's no download yet, so you build it yourself. You need an Apple Silicon Mac (M1 or newer), [Node](https://nodejs.org), [Rust](https://rustup.rs) and Apple's command line tools (`xcode-select --install`). In the `underground` folder from above:

```sh
src-tauri/resources/geo/fetch.sh          # optional: lets it name the companies your Mac talks to
npm run tauri build -- --bundles app
open src-tauri/target/release/bundle/macos/Underground.app
```

## Questions

**Does anything leave my Mac?** No. There's no account, no tracking and no AI, and the app makes no network requests of its own. Company names come from a database file on your Mac.

**What does it save?** The last 24 hours of the city, so you can rewind. It stays on your Mac, never takes more than about 200 MB, and "Wipe" on the timeline deletes it. What you type into commands and what's in your files is never saved or shown.

**Can it break anything?** It only looks. It never quits or changes an app.

**Will it slow my Mac down?** Reading the Mac took 2.4% of one core with 617 things running, on an M2 MacBook Air. Drawing the city is extra. It ran at 57 frames a second there.

**Does it need my password?** No. macOS hides some details of its own processes, so those show up with a few numbers missing.

**Intel Mac, Windows or Linux?** Not the app. The sample city runs in a browser.

**Something broken, or an idea?** [Open an issue](https://github.com/JeffreyWongg/underground/issues).

## For developers
The app is Rust and [Tauri](https://tauri.app). The city is React and three.js. To work on it, use `npm run tauri dev`.

Tests: `npx vitest run`, and `cargo test` in `src-tauri/`.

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
