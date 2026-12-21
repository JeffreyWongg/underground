# Underground: the full plan (every agent reads this)

This is the complete spec. BUILD.md says what to do next; this file says what we're building and how. CONTRACTS.md defines how the parts talk. If anything here conflicts with CONTRACTS.md, CONTRACTS.md wins; post on the board addressed `to:jeffrey`.

Working name: **Underground** (also considered: Skyline, Procville, Lumen). Jeffrey decides before launch.

## The idea

Underground is a native macOS app that turns everything happening on your computer into a living 3D city that reacts to what you do. Every process is a building. Apps cluster into districts. A build is a construction site with cranes. A crash is a building collapsing. Running out of memory floods the streets. Network traffic is cars on highways out to distant cities, one per company your Mac talks to. Battery is daylight. You can rewind the city to any moment in the last 24 hours, or play your whole day back in 20 seconds.

An AI agent lives inside the city. Ask it anything ("why is my fan screaming?", "what's phoning home?") and the camera flies to the answer. It also watches on its own: it points out when something changes, traces chains of cause ("fan loud, because Spotlight is indexing, because your last install added 40,000 files"), and keeps plain-English watches you give it ("tell me if anything uploads more than 100 MB").

One-liner: "Your Mac, as a living city you can talk to."

Why it matters: Activity Monitor is a spreadsheet of numbers nobody reads. Underground makes the machine legible: you see what it's doing, how that changed over the day, and why, in a form you'd actually leave open.

Prior art to name in the launch: psDoom (late 1990s), where processes were Doom monsters. The menu-bar app Stats and the Rust tool macmon read the same sensors we do. What's new: a city with real events, roads and history built from macOS internals, plus an agent that can see the whole machine, point at things and watch for you.

## Goals (in priority order)

1. **Alive and dynamic.** Things *happen* in the city. It is never a static bar chart in 3D.
2. **Actually useful daily.** It answers "what is my Mac doing and why?" better than any existing tool.
3. **Real systems depth.** Data comes from macOS internals (libproc, IOKit/SMC, IOReport, FSEvents, power sources), not only a high-level wrapper.
4. **Shareable.** Screenshots, day timelapses, and (wave 2) replay links anyone can open.

## Scope: v1 and wave 2

**v1 (the first launch):** the living city, districts, city events, network roads, weather and daylight, time travel with the day timelapse, and the agent (ask, fly-to, narrate, investigate, watches).

**Wave 2 (the second launch post):** lenses, street-level mode (walk or skate through your processes), the web replay viewer, the daily report, the privileged helper, Endpoint Security (local only).

## Non-goals

- Windows or Linux. macOS on Apple Silicon only.
- App Store distribution, notarization, auto-update.
- Any backend or account. Everything runs locally except the LLM call (and, in wave 2, replay files the user chooses to upload).

## The experience

1. **Open the app.** The camera drifts down over a night city. Buildings rise district by district as the first snapshot arrives.
2. **Watch it live.** Glows rise and fall with CPU. Cars stream along the highways. Run `npm install` and a construction site appears in the dev district. Fill your memory and water creeps into the streets. Unplug the charger and the sun starts to set.
3. **Click anything.** A building, a road, a construction site or a flood: a panel explains what it is with live numbers.
4. **Ask the agent.** The camera flies to each thing it mentions. Answers are short and plain.
5. **Let it watch.** It speaks up on its own when something notable happens, and keeps the watches you've given it, with a macOS notification if the app is in the background.
6. **Rewind.** Drag the timeline back to 3am to see what was running. Press play on the day timelapse.
7. **Share.** Screenshot or timelapse clip, labels off by default.

## Architecture

```
┌──────────────────────── Rust (Tauri backend) ────────────────────────┐
│ collector/  tick loop 5–10 Hz, off the main thread                   │
│   processes   sysinfo → libproc (proc_pidinfo, proc_pid_rusage)      │
│   sockets     proc_pidfdinfo;  traffic: nettop parser (v1)           │
│   destinations offline GeoIP + ASN (org) lookup                      │
│   vitals      SMC (temps, fans), IOReport (power), power sources     │
│               (battery), memory pressure, disk free                  │
│   events      build detector, crash reports (FSEvents on             │
│               DiagnosticReports), Docker containers, terminals       │
│   history     24 h store (SQLite), downsampled, for time travel      │
│   watches     rule engine: evaluates agent-made rules every tick     │
│ agent/      LLM loop + tools, privacy filter, narrator, confirmations│
│ (shell)     Tauri commands/events, settings, keychain, notifications │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ Tauri events + commands (CONTRACTS.md)
┌──────────────────────────────────▼───────────────────────────────────┐
│ React + react-three-fiber frontend                                   │
│   world/  districts, buildings, events (cranes, collapse, flood,     │
│           compounds), roads + cars + destination cities, weather,    │
│           daylight, camera (orbit, fly-to), replay player            │
│   ui/     inspect panel, chat, notices, timeline scrubber, HUD, share│
└──────────────────────────────────────────────────────────────────────┘
```

The LLM call happens in Rust, so the API key never enters the webview. Watches are evaluated by the rule engine in Rust every tick; the LLM is only used to create a watch and to word what it says when one fires, never once per tick.

## Tech stack

| Layer | Choice | Notes |
|---|---|---|
| App shell | Tauri v2 | Rust backend, web frontend |
| Collector | Rust | `sysinfo` first; libproc, IOKit, FSEvents for depth |
| History | SQLite (via a Rust crate) | 24 h ring, downsampled |
| Frontend | React + TypeScript + Vite + react-three-fiber | Instanced meshes everywhere |
| Effects | `@react-three/postprocessing` | Bloom, fog, water |
| Agent | LLM API with tool calling, called from Rust | Default Anthropic API, model set in `.env` |
| Tests | `cargo test`, Vitest | Plus measured performance runs (Part 6) |

Check current versions and APIs of every library before using it. Don't write from memory.

## Part 1: the collector (lane: collector)

Reads the system every tick; sends a snapshot once, then deltas, plus slower streams for connections, vitals and city events.

**Processes:** `sysinfo` for the first version, then libproc (`proc_pidinfo`, `proc_pid_rusage`) for disk bytes, threads and detail.

**Districts:** each process gets a `district` (CONTRACTS.md): `browser`, `dev`, `creative`, `communication`, `media`, `system`, `other`. Rules come from the app bundle ID and executable path, kept in a table in code. Children inherit their top-level app's district.

**Sockets and destinations:** `proc_pidfdinfo` gives each process's remote addresses. An offline GeoIP database gives country and bearing; an offline IP-to-ASN database gives the organisation (Google, Amazon, Cloudflare, Apple...). Each organisation is one destination city on the horizon. Never an online lookup per connection. Check both databases' licences.

**Traffic:** v1 parses `nettop` output. Replace later if a better source is verified.

**Vitals:** temperatures and fans from the SMC through IOKit; CPU and GPU power from IOReport; battery level and charging state from IOKit power sources; memory pressure from the kernel (verify the exact sysctl); free disk space from the filesystem.

**City events** (each is a `city_event`, CONTRACTS.md):
- **Builds:** a known build tool process (cargo, rustc, swift-build, xcodebuild, clang, npm/pnpm/yarn install, tsc, vite build, docker build; list in code) starts → `build_started` with its terminal or parent app; exits → `build_finished` with duration and exit status where readable.
- **Crashes:** watch `~/Library/Logs/DiagnosticReports` with FSEvents; a new crash report → `crash` with the process name, matched to a building if it was alive in the last few seconds.
- **Docker:** if Docker is running, list containers (Docker's local API or CLI) → `container_up` / `container_down`; container processes get a `container_id`.
- **Terminals:** processes whose ancestor is a terminal app (Terminal, iTerm2, Warp, Ghostty...) get a `terminal_id`, so each terminal window becomes a small house with its shells inside.
- **Memory flood, disk, battery:** `memory_pressure_changed`, `disk_low`, `battery_changed`, `power_source_changed`.
- **Spikes:** a process crossing a CPU or memory threshold for a sustained time → `spike` (thresholds in code, tuned on real data).

**History:** every tick goes into a 24-hour store: full detail for the last 10 minutes, downsampled (for example one frame every 5 seconds) beyond that, plus every city event. Served by the `history_*` commands. Measure the disk size of 24 hours and log it.

**Watches:** a small rule engine evaluates rules made by the agent (format in CONTRACTS.md) every tick and emits `watch_fired`. No LLM in the loop.

**References to read before writing platform code:** macmon (Rust; IOReport and SMC on Apple Silicon) and Stats by exelban (Swift; SMC, fans, network, battery). Never guess a private API signature.

**Permissions:** run unprivileged first. Anything the OS refuses is `null` plus `restricted: true`, drawn dim. The privileged helper is wave 2.

**Proof:** collector CPU overhead at idle and under load; tick-to-frontend latency; history size for 24 h; unit tests for diffing, district rules, the build detector, the nettop parser (recorded samples), the rule engine; process count matches `ps -A | wc -l` within a few.

## Part 2: the world (lane: world)

**The city grammar:**

| System fact | Visual |
|---|---|
| The city's ground | A circuit board: copper traces are the streets, the ring road is a copper bus, avenues are trace bundles; pulses of light run along them with activity |
| The processor | Landmark at the centre: the chip package with one tower per core (performance cores tall, efficiency cores shorter), each lit by its own load |
| Process | Building, put together from a base, a shaft and a rooftop that keeps its real size |
| Memory (footprint, the figure Activity Monitor shows) | Height, log scale |
| Thread count | Footprint: 1x1 up to 3x3 lots in a block (wider = more threads); tiny and restricted processes are small kiosks |
| CPU % | Glow intensity, Signal → Heat colour, bloom |
| District | Area of the city with its own architecture, window style and three rooftop designs (browser = glass towers with spires and setbacks, system = old downtown with art-deco tops and water tanks, dev = workshops with vents and gantries, creative = studios with skylights, communication = towers with masts and dishes, media = halls with domes and glowing billboards) |
| Empty lots | Electronic components at street scale (capacitors, resistors, small chips, coils), decorative |
| Parent and children | Clustered buildings on one block |
| Terminal window | Small house; its shell processes are lit rooms |
| Docker container | Walled compound with its processes inside |
| Build running | Construction site: scaffolding and a working crane; finishes with the scaffolding coming down (or a red flag if it failed) |
| Crash | Building collapses into dust; rubble stays for a while and is clickable |
| Spike | Building pulses and its rooftop light turns Alarm |
| Disk I/O | Pulses through the ground; heavy writes shake it |
| Memory pressure | Water rising in the streets (none / puddles / flooding) |
| Disk almost full | Cracks spreading in the ground |
| Network | Highways from each district to destination cities on the horizon (one per organisation, placed by bearing); cars are traffic, density from bytes/s |
| Temperature and fans | Weather: haze and heat shimmer |
| Battery | Daylight: the sun sets as charge drops; on charger, dawn comes back |
| Process start / exit | Building rises from the ground / sinks and fades |

**Layout:** one continuous city, stable and deterministic. Downtown (system) circles the processor, then a ring road, then the other districts as wedges sized by how many lots they need. Blocks inside them are assigned deterministically (by start time), and new processes take the first place their footprint fits. Nothing jumps between frames. Everything eases.

**Performance:** instanced meshes per building style, cars and particles; deltas write straight into typed arrays; no React re-render per tick. Target 60 fps with 500+ processes and busy roads on Jeffrey's Mac (measure it).

**Camera:** orbit by default; `focus_camera` targets a building, road, destination or event site (CONTRACTS.md) and flies there on a smooth curve. The user can always grab it back.

**Replay player:** the same scene plays history frames from the `history_*` commands. The day timelapse plays 24 hours in about 20 seconds with events kept visible (cranes, collapses, floods).

**Fixtures:** until the collector is ready, the world runs on `src/world/fixtures/` (CONTRACTS.md): a calm city, a tab storm, a build, a crash, a memory flood, busy roads, and a fake 24-hour history for the timelapse.

**Proof:** fps with 500 and 1,000 processes plus busy roads; screenshots of every event visual; no console errors.

## Part 3: the agent (lane: agent)

Three modes, one agent.

**Ask:** the user asks; the agent calls tools to look at the real machine (never answers from memory about what's running), calls `focus_camera` on everything it mentions, and replies in a few plain sentences. It may explain well-known processes from general knowledge but says when it isn't sure.

**Investigate:** for "why" questions, it follows cause chains with tools: who started this process (parent chain), what it's doing (disk, network, children), what happened just before (recent city events, history). It shows the chain as a sequence of camera stops.

**Watch:** 
- **Narrator:** notable city events (a crash, a big spike, a memory flood, a build that took twice as long as usual) trigger a short notice. Rate-limited (at most one notice every few minutes unless something is serious), and the user can mute it. Rules decide *when*; the LLM only words *what*.
- **Watches:** "tell me if anything uploads more than 100 MB" → the agent calls `create_watch` with a rule in the CONTRACTS.md format; the rule engine fires it; the agent words the notice; a macOS notification appears if the app is in the background. Watches persist and can be listed and removed.

**Actions:** `request_quit_process` only. A dialog asks first; nothing happens without a yes (quit first, force quit only if chosen).

**Proof:** an eval set (`src-tauri/src/agent/evals/`) of 20 questions plus 10 watch requests, run against the real API: right tools, camera focused on everything mentioned, watches compile to correct rules, zero actions without confirmation, median time to first word.

## Part 4: shell and UI (lane: shell)

- Tauri v2 project, window, menu, settings (home city, narrator on/off, labels on/off).
- API key from `.env` in development, Keychain in the built app. Without a key the city works and the agent says it's off.
- Panels: inspect (buildings, roads, events), chat, notices, watches list, HUD, timeline scrubber with event markers, share.
- macOS notifications for fired watches.
- Exports: screenshot and day-timelapse clip, labels off by default.

## Part 5: wave 2

- **Lenses:** switch the whole city to a CPU, memory, energy, network or disk view: same buildings, recoloured and resized for one question.
- **Street level:** drop into the city and walk or skate through your processes.
- **Web replay viewer:** export a replay file and open it in a browser, so people can share links to their city.
- **Daily report:** "Your Mac's day": the biggest events, worst offenders, what changed versus yesterday.
- **Privileged helper** for full visibility; **Endpoint Security** for live exec and file events (local only, needs Apple's entitlement to ship).

## Part 6: proof and measurements

Every number in the launch comes from here, logged in BUILD.md: fps (500 and 1,000 processes, busy roads); collector overhead; tick-to-screen latency; history size per 24 h; agent tool accuracy, watch-rule accuracy and time to first word; app memory use.

## Privacy and safety (part of the product)

- Nothing leaves the Mac except what the agent sends to the LLM, and the user is told so on first use.
- The agent sees process names, executable paths, PIDs, resource numbers, districts, events, and remote organisations and countries. It never sees command-line arguments, environment variables or file contents. The filter lives in `agent/` and has tests.
- History stays on the Mac and can be wiped from settings.
- No quit or kill without a dialog the user answers. Watches only notify; they never act.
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
| Narrator is annoying | Off by default, only serious events |
| Agent slow | Stream; start the camera move on the first tool call |
| Too much to build | Ship M1 as its own post; then cut Docker, then crashes, then the timelapse |

## Demo script (the 20-second launch clip)

| Time | What happens |
|---|---|
| 0:00 | Calm night city, camera drifting over districts, cars on the highways |
| 0:03 | `npm install` in a terminal: a crane goes up in the dev district, roads to the registry light up |
| 0:06 | Open a pile of tabs: the browser towers shoot up, water starts filling the streets |
| 0:09 | The agent's notice slides in: "Memory's getting tight. Chrome is using 9 GB." |
| 0:11 | Type "why is my fan so loud?": the camera follows the cause chain, two stops, answer appears |
| 0:15 | Drag the timeline: the whole day plays back in a few seconds |
| 0:19 | Pull back to the full city; title card |
