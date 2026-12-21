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
- [x] Fixtures in the CONTRACTS.md shapes: snapshot-small, snapshot-large, tab-storm (lane: world)
- [x] Instanced city from fixtures: districts with their own architecture, height, glow, stable layout, easing, bloom (lane: world)
- [x] Collector v1 with `sysinfo`: snapshot + deltas at 5–10 Hz, districts, diff thresholds, tests (lane: collector) (built on libproc instead; see log)
- [x] Wire real events into the city; resync on tick gaps (lanes: shell + world)
- [x] Measure fps at 500 and 1,000 processes, and collector overhead; log them (lanes: world + collector)

M2: City events
- [x] libproc details: disk bytes, threads, open files; terminal_id (lane: collector)
- [x] Build detector (cargo and npm first) + construction sites with cranes (lanes: collector + world)
- [x] Crash reports via FSEvents + collapse and rubble (lanes: collector + world)
- [x] Spikes, birth and death animations, disk ground pulses (lanes: collector + world)
- [x] Docker containers as compounds (lanes: collector + world)
- [x] Click to inspect buildings and event sites (lane: shell)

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
- 2026-12-21 03:29 shell+world: click to inspect; M2 done. Clicking a building, a crash's rubble or a Docker compound opens a panel on the right (drags that orbit the camera don't count; Esc, the close button or a click on empty ground closes it). Building: name, district and parent app, memory, CPU, threads, disk reads and writes, running for, child processes, open files (from `process_details` every 2 s in the app; children counted from the store in a browser), pid, path, plus a note while it builds or spikes, and it stays highlighted; it says when the app quits. Crash: name, how long ago, when the rubble clears, report path. Compound: container name, image, up for, id. Checked by clicking in headless Chrome on the fixtures: docs/screenshots/m2-inspect-building.png, m2-inspect-compound.png, m2-inspect-crash.png. Not yet checked in the app window on this Mac (open files there untested live). Tests: Vitest 38/38, tsc clean.
- 2026-12-21 03:24 collector+world: Docker containers as compounds. Collector asks Docker's local Engine API (GET /containers/json over the unix socket, own thread, every 2 s; reads only id, name, image) and sends `container_up` / `container_down`, again for every running container after a snapshot; `feature_off docker` when Docker isn't running at start. Live on this Mac (Docker Desktop 4.51, Engine 28.5.2): a throwaway container from a local image fired container_up 3.8 s after `docker run` started and container_down when it stopped 12 s later (examples/docker_probe). On a Mac containers run in Docker Desktop's Linux VM, so `container_id` on process records stays null and the compound stands for the container, not its processes. City: each container is a shield-can compound (perforated metal fence with a lit Signal rim, gate with a breathing lamp, 2-5 stacked shipping containers with lit door strips) on 3x2 lots in the dev district next to Docker's own buildings; fence rises and containers are lowered in with a ring; on stop the lamp goes out and it sinks and fades with a dim ring. Fixture containers.json. Screenshots (headless Chrome, fixture): docs/screenshots/m2-compound.png, m2-compounds-city.png. Tests: cargo 54/54, Vitest 37/37, clippy clean, no console errors. fps with compounds not measured.
- 2026-12-21 03:16 collector: memory_bytes is now the physical footprint (`ri_phys_footprint` from proc_pid_rusage, the "Memory" column in Activity Monitor), falling back to resident size; approved by Jeffrey, PLAN.md's city-grammar line updated. Measured with a 2.6 GB test process: 2,602 MB footprint every tick from 2 s after start while `ps` showed 64 MB resident, so the memory spike can now fire. Biggest real apps at that moment: 1.0-1.3 GB (resident max was 643 MB), so their buildings stand taller. cargo 51/51, clippy clean.
- 2026-12-19 07:40 collector+world: spikes, births/deaths, disk pulses. Collector sends `spike` when a process stays at >= 90% CPU for 10 s, or grows past 2 GB while watched and stays 10 s (apps already that big at first sight don't count); over below 50% / 1.6 GB (frontend mirrors these). Thresholds checked on a 3-minute recording of this Mac in ordinary use (examples/rates_probe, 898 ticks): processes peaked at up to 370% CPU but none stayed over 50% for 5 s; biggest process 643 MB; so neither fires on an ordinary day. Live: a real 15 s busy loop fired `spike` 13.1 s after it started. Memory spike not confirmed live: memory_bytes is resident size, and macOS compressed/swapped a 2.6 GB test process down to 20 MB resident (footprint 2,608 MB), so it never crossed. Disk on the recording: a process at >= 256 KB/s on 0.62 per tick on average (max 10); max write 58 MB/s. City: spiking buildings beat (roof and windows pulse, slight swell) under a shaft of light, Alarm for the newest spike and Heat for the rest (Heat for all while a crash's Alarm ring is up); new buildings switch on bright and send a Signal ring through the board (at most 6 rings/s, none on the first load); exits pull a dim ring in as they sink; disk reads (Signal) and writes (Heat) ripple out from busy buildings (>= 256 KB/s, 0.5-3 rings/s by rate); writes >= 32 MB/s jolt the buildings the wave passes under (off with Reduce Motion). Fixture activity.json. Screenshots (headless Chrome, fixture): docs/screenshots/m2-spikes.png, m2-spike-close.png, m2-disk-pulse.png. Tests: cargo 51/51, Vitest 33/33, clippy clean, no console errors. fps with these effects not measured.
- 2026-12-19 06:45 collector+world: crashes. Collector watches ~/Library/Logs/DiagnosticReports with FSEvents (notify 9.0.1), reads only name and pid from new .ips crash reports (bug_type 309/109), matches them to a building that was alive or exited in the last 30 s (same pid and name), and sends `crash`; `feature_off crashes` if the folder can't be watched. Measured with a test program crashing after 2 s: event 0.16-0.37 s after it exited (3 runs), matched 2 of 3 (the miss started before the probe could see it). City: the building is swapped for a stand-in whose windows flicker Alarm, drops into itself in 1.5 s, chunks arc onto a heap, dust rolls out over 5 s, embers cool over 25 s, Alarm ring; rubble stays 3 min with its lots held, then sinks. Live check: a real crashing program (400 MB) collapsed in the dev district (docs/screenshots/m2-crash-live.png). Fixture crash.json. Tests: cargo 45/45, Vitest 29/29, clippy clean, no console errors. fps during a collapse not measured. Spec docs/specs/2026-12-19-crashes.md.
- 2026-12-19 06:00 collector+shell: libproc details step done. Disk bytes and threads were already in every record (collector v1). New: `terminal_id` = the pid of the terminal session's root (the `login` or shell a terminal window or tab starts), so each window can become its own house; covers terminal apps (Terminal, iTerm2, Ghostty, Warp, kitty...) and editors' built-in terminals (VS Code, Cursor, Zed, JetBrains; there only a shell counts, so language servers stay out). On this Mac (examples/terminal_probe): 640 processes, 1 session, VS Code's zsh with 8 processes inside. Terminal.app's tree (Terminal -> login -> zsh) checked in unit tests only (live check stopped at a macOS automation prompt). `process_details` command: record + children + open_files_count (PROC_PIDLISTFDS, as sysinfo; null for processes macOS hides) + the process's last 20 city events; connections null until M3. Tests: cargo 39/39, clippy clean, tsc clean.
- 2026-12-19 05:10 collector+world: builds become construction sites. Detector finds cargo, xcodebuild, swift-build, standalone rustc by name, and npm/pnpm/yarn/bun install, tsc, vite build from a JavaScript process's first arguments (read once, only the tool name kept, never stored or sent). cargo run/test count as finished when the built binary starts. Caught live by examples/build_probe: cargo build 0.2 s, npm install 0.4 s, tsc 0.6 s; npm run not caught. exit_status is always null (macOS tells only the parent). City: lattice scaffolding around the building, a working tower crane (slewing jib, hook, blinking light), teardown on finish, sites stay up at least 2.5 s, Alarm flag for failed builds; build.json fixture. Tests: cargo 31/31, Vitest 26/26, clippy clean, no console errors. Screenshots docs/screenshots/m2-build-site.png, m2-build-failed-flag.png. Spec docs/specs/2026-12-19-builds.md. fps with sites not measured.
- 2026-12-19 04:25 perf: M1 done. fps measured in the release build with the window visible on the built-in 60 Hz Retina display (1280x772 canvas at 2x), MacBook Air 15" M2, load avg 3.3-4.2, perf mode (12 s settle, 30 s measure each): this Mac live (635 processes) avg 58.4 fps, 1% low 40.1, slowest frame 34 ms; 500 busy avg 58.8, 1% low 37.5, slowest 43 ms; 1,000 still avg 57.6, 1% low 37.4, slowest 38 ms; 1,000 busy avg 58.0, 1% low 39.8, slowest 39 ms. Tick-to-frame (collector timestamp to the start of the frame that draws it, live, 150 ticks): median 8 ms, p95 17 ms. Collector overhead and memory: see 03:20.
- 2026-12-19 03:20 perf: first in-app numbers, release build (`npm run tauri build -- --bundles app`), MacBook Air 15" M2 (Mac14,15), 16 GB, load avg 1.8-2.4. Collector overhead in the running app: the app's main process (collector + JSON + IPC to the webview, 609 live processes) used 5.83% of one core over 60 s (CPU time from `ps -o time`, per-second median 6.0%, max 8.0%); standalone collector was 3.4-3.6%. Memory after ~10 min (window covered, 1,000-process fixture loaded): 219 MB RSS across the app (73 MB) and its WebKit helpers (WebContent 112 MB, GPU 23 MB, Networking 10 MB). fps and tick-to-frame NOT measured: the run needs the window visible on screen for ~3 min and macOS stopped drawing it (12 frames in 30 s while covered), so those results were thrown away. Perf mode added: `UNDERGROUND_PERF=1 src-tauri/target/release/bundle/macos/Underground.app/Contents/MacOS/underground` plays This Mac, 500 busy, 1,000 and 1,000 busy (12 s settle, 30 s measure each) and prints avg fps, 1% lows and tick-to-frame to stderr.
- 2026-12-18 19:00 shell+world+collector: the city shows this Mac live. App starts the collector on its own thread and emits snapshot, delta and vitals; the webview listens, starts with a resync (so it never misses the startup snapshot) and resyncs on any tick gap. vitals carries cpu_cores (new contract field, approved) and memory_total_bytes; the rest is null until M3. Core order verified on the M2: background-priority busy loops loaded cores 0-3 to 100% (efficiency), normal ones cores 4-7 (performance). Processor towers now show real per-core load. Circuit board is the only look; PLAN.md and DESIGN-RULES.md updated (approved). First live view: 577 processes, 9.8 GB resident, no console errors (docs/screenshots/m1-live.png). Tests: cargo 23/23, Vitest 20/20, clippy clean. fps still not measured (step 6).
- 2026-12-18 18:05 world: buildings now vary in size, not just rooftops: footprint spans 1x1 to 3x3 lots inside a block from thread count (wider = more threads, height stays memory); tiny and restricted processes are smaller kiosks. Real thread counts on Jeffrey's Mac (collector, 514 processes): 177 unknown, 199 under 5, 41 at 5-11, 58 at 12-19, 28 at 20-34, 8 at 35-69, 3 at 70-139; fixtures regenerated to that shape. Layout one-time cost measured in Node: 18 ms (162 processes), 20 ms (1,000). Vitest 16/16, no console errors. Screenshots: docs/screenshots/test-board-*.png.
- 2026-12-18 17:10 world: buildings with real architecture instead of stretched boxes: podium + shaft + fixed-size crown, three crowns per district (spires, setbacks, water tanks, clock towers, masts, dish arrays, domes, glowing billboards, vents, gantries...), window pattern per district, floors lit together, cornices, lit shopfronts. Board look adds electronic street detail on empty lots (capacitors, resistors, chips, coils). Instanced meshes (counted from the code): 7 shafts + 4 podiums (tower districts) + 21 crowns + 4 prop kinds = 36. Screenshots: docs/screenshots/test-board-{calm,tab-storm,large}.png. Vitest 15/15, no console errors. fps not measured (M1 step 6).
- 2026-12-18 16:20 world: board-look test for Jeffrey's "inside of a computer" idea, behind a dev toggle (Look buttons, B key, VITE_LOOK=board): circuit-board ground (copper traces for streets, vias, ring road as a copper bus, avenues as trace bundles, pulses of light along them) and a processor landmark at the centre (chip package with pins, 4 performance + 4 efficiency core towers lit by load). Core loads are a stand-in from total CPU until per-core load is in the vitals contract. Buildings and layout unchanged. Comparison: docs/screenshots/test-city-vs-board.png. Vitest 14/14, no console errors. fps not measured.
- 2026-12-18 04:40 collector: collector v1 runs. 5 Hz loop on its own thread: snapshot, then deltas only when something changed (tick numbers consecutive), resync on request. Tried sysinfo 0.40.5 first: 7.8% of one core, because it reads every process's arguments/environment buffer each refresh. Replaced with direct libproc calls (same calls as sysinfo, minus that one): 3.4-3.6% of one core over 50 ticks (getrusage, 3 runs, load avg 8-18), median 8-9 ms per tick. Sees 629-658 processes vs `ps -A` 633-662 (4 fewer every time: ps counts its own pipeline). 212 of 616 processes refuse details without admin rights (root-owned, sandboxed): kept as restricted with nulls. Districts on the real Mac: browser 50, dev 45, communication 16, media 7, other 30, system 492. Snapshot ~200 KB JSON, deltas ~2 KB/tick. `threads` filled. cargo test 20/20, clippy clean, Vitest 14/14. Spec: docs/specs/2026-12-18-collector-v1.md.
- 2026-12-18 04:10 world: one continuous city instead of separate district islands: downtown disc with central plaza and ring road, six district wedges sized by process count, avenues with streetlights running out past the city, floating district signs, tilt-shift + vignette, lower camera. Layout one-time cost measured in Node on the fixtures: 20 ms (162 processes), 85 ms (1,000). Overflow fallback so a district that explodes mid-session never crashes the scene (test: 3,000 into one district). Vitest 14/14, no console errors on a fresh launch. Screenshots refreshed: docs/screenshots/m1-city-{calm,tab-storm,large}.png.
- 2026-12-18 03:30 world: city from fixtures. Generated fixtures (src/world/fixtures/generate.mjs, deterministic): snapshot-small 162 processes, snapshot-large 1,000, calm (small + 60 s of deltas), tab-storm (browser 5 to 60, memory pressure warn at 30, critical at 55). City: 7 districts (downtown system in the middle, six around it, ring sized once from the first snapshot), one instanced mesh and architecture per district, procedural-window shader (lit windows and Signal-to-Heat colour follow CPU), log-scale height from memory, blocks keep children next to their app, stable lots, ~0.5 s easing, staggered rise on first load, bloom, hover card, HUD. Spec: docs/specs/2026-12-18-city-from-fixtures.md. Screenshots: docs/screenshots/m1-city-*.png. Tests: Vitest 13/13 (layout: deterministic, no shared lots across 1,000 processes, districts never overlap, children near their root; store; format), cargo test 2/2, no console errors. fps not measured yet (M1 step 6).
- 2026-12-18 02:35 shell: scaffold runs. Tauri 2 (CLI 2.13), React 19.3, Vite 8, three 0.187, @react-three/fiber 9.8, postprocessing 3.2. `npm run tauri dev` opens a 1280x800 window with a 49-building instanced placeholder scene and bloom (docs/screenshots/m1-scaffold.png). Starts without an API key and logs `feature_off agent`. Tests: Vitest 3/3, cargo test 2/2. No fps measured yet.
