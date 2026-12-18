# Underground

## Timing (Jeffrey fills these in)
- Start: [date]
- First post (M1 living city): [date]
- Stop adding features for v1: [date]
- v1 launch on X and LinkedIn: [date]
- Wave 2 launch: [date]

Agents: run `tools/next` to see today's date, the current milestone and what's left.

## The idea
Your Mac as a living 3D city that reacts to what you do: districts of apps, construction sites for builds, collapses for crashes, floods for memory pressure, highways to the companies your Mac talks to, daylight for battery, and 24 hours you can rewind. An AI agent inside it answers, investigates, and watches for you. Every number comes from the real machine.

## The launch has to show
1. The city is alive: things visibly happen (a build, a flood, traffic) within a second of doing them.
2. The agent follows a real cause chain and flies the camera through it.
3. A watch set in plain English fires correctly.
4. The day timelapse: 24 hours of your Mac in 20 seconds.
5. Real measured numbers: fps with 500+ processes, collector overhead, agent time to first word.

## Steps

M1: Living city. Done when: Jeffrey's real processes render as a live, smooth city with districts on his Mac. Postable on its own.
- [x] Tauri v2 + React + react-three-fiber scaffold runs on macOS; GitHub repo and board set up (lane: shell)
- [ ] Fixtures in the CONTRACTS.md shapes: snapshot-small, snapshot-large, tab-storm (lane: world)
- [ ] Instanced city from fixtures: districts with their own architecture, height, glow, stable layout, easing, bloom (lane: world)
- [ ] Collector v1 with `sysinfo`: snapshot + deltas at 5–10 Hz, districts, diff thresholds, tests (lane: collector)
- [ ] Wire real events into the city; resync on tick gaps (lanes: shell + world)
- [ ] Measure fps at 500 and 1,000 processes, and collector overhead; log them (lanes: world + collector)

M2: City events
- [ ] libproc details: disk bytes, threads, open files; terminal_id (lane: collector)
- [ ] Build detector (cargo and npm first) + construction sites with cranes (lanes: collector + world)
- [ ] Crash reports via FSEvents + collapse and rubble (lanes: collector + world)
- [ ] Spikes, birth and death animations, disk ground pulses (lanes: collector + world)
- [ ] Docker containers as compounds (lanes: collector + world)
- [ ] Click to inspect buildings and event sites (lane: shell)

M3: Roads, weather, daylight
- [ ] Sockets via `proc_pidfdinfo` + offline GeoIP + ASN destinations (lane: collector)
- [ ] nettop traffic parser with recorded sample tests (lane: collector)
- [ ] Highways, cars, destination cities on the horizon (lane: world)
- [ ] SMC temperatures and fans, IOReport power, battery, memory pressure, disk free (lane: collector)
- [ ] Weather, daylight, flooding, ground cracks (lane: world)

M4: The agent
- [ ] Agent loop in Rust with streaming; key from `.env` / Keychain; feature_off without a key (lane: agent)
- [ ] Tools from CONTRACTS.md + privacy filter with tests (lane: agent)
- [ ] focus_camera for buildings, destinations, events, districts; cause-chain camera stops (lane: world)
- [ ] Chat panel, notices, confirmation dialog (lane: shell)
- [ ] Rule engine + create_watch + macOS notifications (lanes: collector + agent + shell)
- [ ] Narrator: rate-limited notices on notable events, mute setting (lane: agent)
- [ ] Eval set (20 questions + 10 watch requests); measure accuracy and time to first word (lane: agent)

M5: Time travel and share
- [ ] 24-hour history store with downsampling; measure its size (lane: collector)
- [ ] Timeline scrubber with event markers + replay in the same scene (lanes: shell + world)
- [ ] Day timelapse (lane: world)
- [ ] Screenshot and timelapse clip export, labels off by default (lane: shell)

v1 launch: stop adding features. Feature test, design review, perf check, the clip recorded by hand, LAUNCH.md, fact-check, post.

Wave 2 (second launch)
- [ ] Lenses: CPU, memory, energy, network, disk (lane: world)
- [ ] Street-level mode: walk or skate through your processes (lane: world)
- [ ] Web replay viewer + replay file export (lanes: shell + world)
- [ ] Daily report (lane: agent)
- [ ] Privileged helper (lane: shell)
- [ ] Endpoint Security, local only (lane: collector)

## Jeffrey only
- [ ] Xcode Command Line Tools, Rust (rustup), Node LTS, GitHub CLI (`gh auth login`)
- [ ] Create the GitHub repo, push this scaffold, run `tools/board init` (creates and pins the board issue)
- [ ] Anthropic API key in `.env`
- [ ] Pick the final name
- [ ] Choose offline GeoIP and IP-to-ASN databases and check their licences

## Log
(newest at the top: `- YYYY-MM-DD HH:MM <agent or Jeffrey>: what happened, with measured numbers`)
- 2026-12-18 02:35 shell: scaffold runs. Tauri 2 (CLI 2.13), React 19.3, Vite 8, three 0.187, @react-three/fiber 9.8, postprocessing 3.2. `npm run tauri dev` opens a 1280x800 window with a 49-building instanced placeholder scene and bloom (docs/screenshots/m1-scaffold.png). Starts without an API key and logs `feature_off agent`. Tests: Vitest 3/3, cargo test 2/2. No fps measured yet.
