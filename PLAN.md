# Underground: the full plan (every agent reads this)

This is the complete spec. BUILD.md says what to do next; this file says what we're building and how. CONTRACTS.md defines how the parts talk. If anything here conflicts with CONTRACTS.md, CONTRACTS.md wins; post on the board addressed `to:jeffrey`.

Working name: **Underground** (also considered: Skyline, Procville, Lumen). Jeffrey decides before launch.

## The idea

Underground is a native macOS app that turns everything happening on your computer into a living 3D city that reacts to what you do. Every process is a building. Apps cluster into districts. A build is a construction site with cranes. A crash is a building collapsing. Running out of memory floods the streets. Network traffic is cars on highways out to distant cities, one per company your Mac talks to. Battery is daylight. You can rewind the city to any moment in the last 24 hours, or play your whole day back in 20 seconds.

The city explains itself. Click anything and ask why: the camera steps along the chain of cause ("fan loud, because Spotlight is indexing, because your last install added 40,000 files"). It speaks up on its own with short notices when something notable happens, and keeps watches you set ("tell me if anything uploads more than 100 MB"). There is no AI model and no account: everything is worked out on the Mac by plain rules (decided by Jeffrey, 2026-12-22).

One-liner: "Your Mac, as a living city that shows you why."

Why it matters: Activity Monitor is a spreadsheet of numbers nobody reads. Underground makes the machine legible: you see what it's doing, how that changed over the day, and why, in a form you'd actually leave open.

Prior art to name in the launch: psDoom (late 1990s), where processes were Doom monsters. The menu-bar app Stats and the Rust tool macmon read the same sensors we do. What's new: a city with real events, roads and history built from macOS internals, plus a city that explains itself: click anything to see why it's happening, and set watches that tell you when something changes.

## Goals (in priority order)

1. **Alive and dynamic.** Things *happen* in the city. It is never a static bar chart in 3D.
2. **Actually useful daily.** It answers "what is my Mac doing and why?" better than any existing tool.
3. **Real systems depth.** Data comes from macOS internals (libproc, IOKit/SMC, IOReport, FSEvents, power sources), not only a high-level wrapper.
4. **Shareable.** Screenshots, day timelapses, and (wave 2) replay links anyone can open.

## Scope: v1 and wave 2

**v1 (the first launch):** the living city, districts, city events, network roads, weather and daylight, time travel with the day timelapse, and the guide (why chains with camera stops, notices, watches).

**Wave 2 (the second launch post):** lenses, street-level mode (walk or skate through your processes), the web replay viewer, the daily report, the privileged helper, Endpoint Security (local only).

## Non-goals

- Windows or Linux. macOS on Apple Silicon only.
- App Store distribution, notarization, auto-update.
- Any backend or account. Everything runs locally (in wave 2, replay files the user chooses to upload are the one exception).
- An AI chatbot or any language model in the app (cut 2026-12-22). Explanations come from rules over real data.

## The experience

1. **Open the app.** The camera drifts down over a night city. Buildings rise district by district as the first snapshot arrives.
2. **Watch it live.** Buildings colour in as they get busy. Parcels run along the cables. Run `npm install` and a construction site appears in the dev district. Fill your memory and water creeps into the streets. Unplug the charger and the sun starts to set.
3. **Click anything.** A building, a road, a construction site or a flood: a panel explains what it is with live numbers.
4. **Ask why.** "Why?" in the panel steps the camera through what caused it: the app that started it, what happened just before, what it's doing now. Each stop has one plain sentence.
5. **Let it watch.** Short notices when something notable happens, and watches you set from a small form, with a macOS notification if the app is in the background.
6. **Rewind.** Drag the timeline back to 3am to see what was running. Press play on the day timelapse.
7. **Share.** Screenshot or timelapse clip, labels off by default.

## Architecture

```
┌──────────────────────── Rust (Tauri backend) ────────────────────────┐
│ collector/  tick loop 5–10 Hz, off the main thread                   │
│   processes   libproc (proc_pidinfo, proc_pid_rusage)                │
│   sockets     proc_pidfdinfo;  traffic: nettop parser (v1)           │
│   destinations offline GeoIP + ASN (org) lookup                      │
│   vitals      SMC (temps, fans), IOReport (power), power sources     │
│               (battery), memory pressure, disk free                  │
│   events      build detector, crash reports (FSEvents on             │
│               DiagnosticReports), Docker containers, terminals       │
│   history     24 h store (SQLite), downsampled, for time travel      │
│   watches     rule engine: evaluates the user's watches every tick   │
│ guide/      why chains, notices (rules + templates, no LLM)          │
│ (shell)     Tauri commands/events, settings, notifications           │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ Tauri events + commands (CONTRACTS.md)
┌──────────────────────────────────▼───────────────────────────────────┐
│ React + react-three-fiber frontend                                   │
│   world/  districts, buildings, events (cranes, collapse, flood,     │
│           compounds), roads + cars + destination cities, weather,    │
│           daylight, camera (orbit, fly-to), replay player            │
│   ui/     inspect + why panel, notices, watches, timeline, HUD, share│
└──────────────────────────────────────────────────────────────────────┘
```

Watches are evaluated by the rule engine in Rust every tick. Why chains and notices are built in Rust from the collector's state and the recent city events, worded by templates.

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| App shell | Tauri v2 | Rust backend, web frontend |
| Collector | Rust | libproc, IOKit, FSEvents |
| History | SQLite (via a Rust crate) | 24 h ring, downsampled |
| Frontend | React + TypeScript + Vite + react-three-fiber | Instanced meshes everywhere |
| Effects | `@react-three/postprocessing` | Ink outlines, antialiasing |
| Guide | Rust rules and templates | No LLM, no network |
| Tests | `cargo test`, Vitest | Plus measured performance runs (Part 6) |

Check current versions and APIs of every library before using it. Don't write from memory.

## Part 1: the collector (lane: collector)

Reads the system every tick; sends a snapshot once, then deltas, plus slower streams for connections, vitals and city events.

**Processes:** libproc (`proc_pidinfo`, `proc_pid_rusage`).

**Districts:** each process gets a `district` (CONTRACTS.md): `browser`, `dev`, `creative`, `communication`, `media`, `system`, `other`. Rules come from the app bundle ID and executable path, kept in a table in code. Children inherit their top-level app's district.

**Sockets and destinations:** `proc_pidfdinfo` gives each process's remote addresses. An offline GeoIP database gives country and bearing; an offline IP-to-ASN database gives the organisation (Google, Amazon, Cloudflare, Apple...). Each organisation is one destination city on the horizon. Never an online lookup per connection. Check both databases' licences.

**Traffic:** v1 parses `nettop` output. Replace later if a better source is verified.

**Vitals:** temperatures and fans from the SMC through IOKit; CPU and GPU power from IOReport; battery level and charging state from IOKit power sources; memory pressure from the kernel (verify the exact sysctl); free disk space from the filesystem.

**City events** (each is a `city_event`, CONTRACTS.md):
- **Builds:** a known build tool process (cargo, rustc, swift-build, xcodebuild, clang, npm/pnpm/yarn install, tsc, vite build, docker build; list in code) starts → `build_started` with its terminal or parent app; exits → `build_finished` with duration and exit status where readable.
- **Crashes:** watch `~/Library/Logs/DiagnosticReports` with FSEvents; a new crash report → `crash` with the process name, matched to a building if it was alive in the last few seconds.
- **Docker:** if Docker is running, list containers (Docker's local API or CLI) → `container_up` / `container_down`. On a Mac, container processes run inside Docker's Linux VM, so `container_id` on process records stays `null`.
- **Terminals:** processes whose ancestor is a terminal app (Terminal, iTerm2, Warp, Ghostty...) get a `terminal_id`, so each terminal window becomes a small house with its shells inside.
- **Memory flood, disk, battery:** `memory_pressure_changed`, `disk_low`, `battery_changed` (also sent on plug and unplug).
- **Spikes:** a process crossing a CPU or memory threshold for a sustained time → `spike` (thresholds in code, tuned on real data).

**History:** every tick goes into a 24-hour store: full detail for the last 10 minutes, downsampled (for example one frame every 5 seconds) beyond that, plus every city event. Served by the `history_*` commands. Measure the disk size of 24 hours and log it.

**Watches:** a small rule engine evaluates the user's watches (format in CONTRACTS.md) every tick and emits `watch_fired`.

**References to read before writing platform code:** macmon (Rust; IOReport and SMC on Apple Silicon) and Stats by exelban (Swift; SMC, fans, network, battery). Never guess a private API signature.

**Permissions:** run unprivileged first. Anything the OS refuses is `null` plus `restricted: true`, drawn dim. The privileged helper is wave 2.

**Proof:** collector CPU overhead at idle and under load; tick-to-frontend latency; history size for 24 h; unit tests for diffing, district rules, the build detector, the nettop parser (recorded samples), the rule engine; process count matches `ps -A | wc -l` within a few.

## Part 2: the world (lane: world)

**The city grammar:**

| System fact | Visual |
|---|---|
| The city's ground | A motherboard drawn in ink on paper, with a tinted, outlined patch for each neighbourhood and part |
| The processor | In the middle: one tower per core (performance cores tall, efficiency cores shorter), each coloured in by its own load |
| Memory in use | Racks filled with one stack per neighbourhood, sized by what it holds |
| Disk | Four warehouses that colour in as it fills |
| Graphics | Rows of small halls, coloured in by power (there's no load figure) |
| Battery level | Paper by day; as the charge drops it turns to a night blueprint; on charger, day comes back |
| What flows where | Cables from each neighbourhood to the processor (CPU), storage (reads, writes) and network port, and from the battery to the chips (watts); parcels move only when something is measured. Never which core a process runs on, or memory traffic: macOS doesn't say |
| Process | Building, put together from a base, a shaft and a rooftop that keeps its real size |
| Memory (footprint, the figure Activity Monitor shows) | Height, log scale |
| Thread count | Footprint: 1x1 up to 3x3 lots in a block (wider = more threads); tiny and restricted processes are small kiosks |
| CPU % | How coloured in it is: a pale wash when idle; strong colour, dense hatching and lit windows when busy |
| District | A neighbourhood on the board with its own hue (DESIGN-RULES.md), architecture, window style and three rooftop designs (browser = glass towers with spires and setbacks, system = old downtown with art-deco tops and water tanks, dev = workshops with vents and gantries, creative = studios with skylights, communication = towers with masts and dishes, media = halls with domes and glowing billboards) |
| Parent and children | Clustered buildings on one block |
| Terminal window | Small house; its shell processes are lit rooms |
| Docker container | Walled compound with its processes inside |
| Build running | Construction site: scaffolding and a working crane; finishes with the scaffolding coming down (or a red flag if it failed) |
| Crash | Building collapses into dust; rubble stays for a while and is clickable |
| Spike | Building coloured in and beating, with an exclamation mark hopping above it (Alarm for the newest) |
| Disk I/O | Pen rings spreading from the building; heavy writes shake it |
| Memory pressure | Water rising in the streets (none / puddles / flooding) |
| Disk almost full | Cracks spreading in the ground |
| Network | A port at the board's front edge, with a cable to a cloud per company; more parcels for more bytes/s |
| Temperature | On the processor's label |
| Battery | Daylight: the sun sets as charge drops; on charger, dawn comes back |
| Process start / exit | Building rises from the ground / sinks and fades |

**Layout:** one continuous city, stable and deterministic. The Mac's parts stand in the middle of the board with macOS's processes behind them; the other districts are rectangles in a column on each side, sized by how many lots they need, and grow outward if they fill up. Blocks inside them are assigned deterministically (by start time), and new processes take the first place their footprint fits. Nothing jumps between frames. Everything eases.

**Performance:** instanced meshes per building style, cars and particles; deltas write straight into typed arrays; no React re-render per tick. Target 60 fps with 500+ processes and busy roads on Jeffrey's Mac (measure it).

**Camera:** orbit by default; `focus_camera` targets a building, road, destination or event site (CONTRACTS.md) and flies there on a smooth curve. The user can always grab it back.

**Replay player:** the same scene plays history frames from the `history_*` commands. The day timelapse plays 24 hours in about 20 seconds with events kept visible (cranes, collapses, floods).

**Fixtures:** in a plain browser and in tests, the world runs on `src/world/fixtures/` (CONTRACTS.md): a calm city, a tab storm, a build, a crash, a memory flood, busy roads, and a fake 24-hour history for the timelapse.

**Proof:** fps with 500 and 1,000 processes plus busy roads; screenshots of every event visual; no console errors.

## Part 3: the guide (lane: guide)

The city explains itself with plain rules over real data. No language model.

**Why chains:** "Why?" on a building or an event site builds a short chain of cause from what the collector knows: the parent chain up to the app or terminal that started it, what happened just before (recent city events nearby in time: an install, a build, a crash, a spike), and what it's doing now (CPU, memory, disk, network, children, destinations). Each stop is one plain sentence from a template ("Started by Terminal 4 minutes ago", "Writing 40 MB/s to disk", "A build started 3 seconds before"), and the camera flies through the stops one by one. Only facts the collector measured; when there's no clear cause, it says so.

**Notices:** notable city events (a crash, a big spike, a memory flood, a disk nearly full, a build that took twice as long as usual) trigger a short notice worded by a template ("Memory's getting tight. Chrome is using 9 GB."), with the camera able to jump to its subject. Rate-limited (at most one notice every few minutes unless something is serious), and the user can mute them.

**Watches:** the user sets a watch from a small form (what to watch, a threshold, a time window: "anything uploads more than 100 MB in 10 minutes"); the rule engine fires it; a template words the notice; a macOS notification appears if the app is in the background. Watches persist and can be listed and removed.

**Proof:** tests that every template fills from real fields and never states a number the collector didn't send; a recorded set of 10 scenes (a build, an install, a crash, a tab storm...) where the why chain names the right cause; time from click to the first camera stop.

## Part 4: shell and UI (lane: shell)

- Tauri v2 project, window, menu, settings (home city, notices on/off, labels on/off).
- Panels: inspect with the "Why?" chain, notices, the watch form and watches list, corner notes (totals, busiest, just now), timeline scrubber with event markers, share, an About line crediting DB-IP.com for the IP data.
- macOS notifications for fired watches.
- Exports: screenshot and day-timelapse clip, labels off by default.

## Part 5: wave 2

- **Lenses:** switch the whole city to a CPU, memory, energy, network or disk view: same buildings, recoloured and resized for one question.
- **Street level:** drop into the city and walk or skate through your processes.
- **Web replay viewer:** export a replay file and open it in a browser, so people can share links to their city.
- **Daily report:** "Your Mac's day": the biggest events, worst offenders, what changed versus yesterday.
- **Privileged helper** for full visibility; **Endpoint Security** for live exec and file events (local only, needs Apple's entitlement to ship).

## Part 6: proof and measurements

Every number in the launch comes from here, logged in BUILD.md: fps (500 and 1,000 processes, busy roads); collector overhead; tick-to-screen latency; history size per 24 h; why-chain accuracy on the recorded scenes and click-to-first-stop time; app memory use.

## Privacy and safety (part of the product)

- Nothing leaves the Mac. The app makes no network requests of its own: no account, no LLM, no telemetry; IP lookups use offline databases.
- Command-line arguments, environment variables and file contents are never stored, shown, put in history or exported. (The build detector reads a JavaScript process's first arguments once to find the tool name, and keeps only that name.)
- History stays on the Mac and can be wiped from settings.
- The app never quits or changes a process. If a quit button is ever added, it acts only after a dialog the user answers. Watches only notify; they never act.
- Shared screenshots, clips and replays show the city, not process names, unless the user turns labels on.

## Risks and fallbacks

| Risk | Fallback |
|---|---|
| A private API (SMC, IOReport) won't cooperate | Drop that layer; weather from CPU load |
| Sockets restricted for other users' processes | Roads only for the user's own processes |
| nettop parsing is flaky | Roads without traffic density (steady cars) |
| ASN database unsuitable | Destination cities by country instead of company |
| Build detection misses tools | Start with cargo and npm only, grow the list |
| Docker API unavailable | Skip compounds; containers' processes show in the dev district |
| History too big or slow | Coarser downsampling; keep 6 hours instead of 24 |
| fps drops with many processes and cars | Merge tiny processes into "suburbs"; fewer cars per byte; lower bloom resolution |
| Notices are annoying | Off by default, only serious events |
| Why chains guess wrong | Show only the stops the data proves (parent chain, measured activity); say when the cause is unclear |
| Too much to build | Ship M1 as its own post; then cut Docker, then crashes, then the timelapse |

## Demo script (the 20-second launch clip)

| Time | What happens |
|---|---|
| 0:00 | The board is drawn in ink, then coloured; parcels moving on the cables |
| 0:03 | `npm install` in a terminal: a crane goes up in the dev district, roads to the registry light up |
| 0:06 | Open a pile of tabs: the browser towers shoot up, water starts filling the streets |
| 0:09 | A notice slides in: "Memory's getting tight. Chrome is using 9 GB." |
| 0:11 | Click the hottest building and press "Why?": the camera follows the cause chain, two stops, one sentence each |
| 0:15 | Drag the timeline: the whole day plays back in a few seconds |
| 0:19 | Pull back to the full city; title card |
