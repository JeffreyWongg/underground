# Launch (X and LinkedIn)

Instructions for agents: add material here as it becomes real. Only what's true now. Every number comes from BUILD.md's log (a real measurement); anything not measured yet is `[measure: ...]`, anything not built yet is `[TODO]`. Write plainly: short sentences, no hype words, no em dashes, no "it's not X, it's Y."

## The clip (15 seconds, muted, captions burned in)
Shot list: PLAN.md's demo script. Recorded by hand by Jeffrey on his Mac.
- [ ] Calm city
- [ ] Tab storm: one neighbourhood shoots up
- [ ] Sky hazes
- [ ] Question typed, camera swoops, answer appears
- [ ] Pull back, title card

## Screenshots
(path, what it shows, which milestone)
- docs/screenshots/m1-city-calm.png: the calm city, seven labelled districts, from fixtures (M1, not real data yet)
- docs/screenshots/board-day.png, board-network.png, board-processor.png, board-night-flood.png: the current look, the drawn board (fixtures). Older screenshots below show looks we've dropped.
- Clip idea: the opening, where the board is inked in from corner to corner and then coloured.
- docs/screenshots/m1-city-tab-storm.png: tab storm mid-way, new browser tabs glowing amber (M1, fixtures)
- docs/screenshots/m1-city-large.png: 1,000 processes (M1, fixtures)
- docs/screenshots/m1-city-hover.png: hover card on a building (M1, fixtures)
- docs/screenshots/m1-live.png: the real Mac live, 577 processes (M1, real data)
- docs/screenshots/m2-build-site.png: a cargo build as a construction site: scaffolding, a tower crane, rustc workers glowing (M2, build fixture)
- docs/screenshots/m2-build-live.png: a real cargo build on this Mac, the crane lowering as it finishes (M2, real data)
- docs/screenshots/m2-crash-falling.png: a frozen app's windows flicker red just before it falls (M2, crash fixture)
- docs/screenshots/m2-crash-dust.png: the collapse: dust rolling out over the heap, Alarm ring (M2, crash fixture)
- docs/screenshots/m2-crash-rubble.png: rubble left on the lot, embers still glowing (M2, crash fixture)
- docs/screenshots/m2-spikes.png: two spikes, the newest under a red Alarm beam, the older under a Heat beam (M2, activity fixture)
- docs/screenshots/m2-disk-pulse.png: heavy disk writes glowing through the copper around a media hall (M2, activity fixture)
- docs/screenshots/m3-roads.png: highways out of each district round an orbital bus to a skyline per company on the horizon, cars by traffic (M3, roads fixture)
- Clip idea: start a big download and watch the browser district's highway fill with cars toward the company's city.
- docs/screenshots/m3-weather-sequence.png: the same city at full charge, dusk with puddles, night with flooded streets, dawn with a cracked board (M3, weather fixture)
- Clip idea: unplug the charger at 15% and watch the sun set over the city; plug it back in for dawn.
- docs/screenshots/m2-inspect-building.png: click a building and a panel explains it with live numbers (M2, activity fixture)
- docs/screenshots/m2-compound.png: a Docker container as a shield-can compound with stacked shipping containers (M2, containers fixture)
- Clip idea: `docker compose up` in a terminal, and three compounds rise in the dev district one after another; `docker compose down` and they sink.
- Clip idea: run a busy loop in a terminal; 10 s later its building starts beating under a red beam
- docs/screenshots/m2-crash-live.png: a real program crashing on this Mac, collapsing in the dev district (M2, real data)
- docs/screenshots/m2-build-failed-flag.png: a failed build's flag on the lot after the crane comes down (M2, build fixture)

## Real numbers
| Claim | Value | Source (BUILD.md log date) |
|---|---|---|
| Frame rate with 500 processes | 58.8 fps average (1% low 37.5), 60 Hz display | 2026-12-19 04:25 |
| Frame rate with 1,000 processes | 58.0 fps average busy, 57.6 still (1% lows 37-40) | 2026-12-19 04:25 |
| Collector CPU overhead at idle | 5.8% of one core (app main process, 609 processes) | 2026-12-19 03:20 |
| Tick-to-screen latency | 8 ms median, 17 ms p95 | 2026-12-19 04:25 |
| Why chain: click to first camera stop | first sentence 31 ms, camera there in 1.5 s | headless Chrome, build fixture, 12 clicks, 2026-12-28; not yet in the app |
| Why chain names the right cause (recorded scenes) | 10/10 | staged for real on the M2, 2026-12-28; the rules were fixed against the same ten |

## X thread (draft)
1. Hook + clip: [TODO]
2. What you're looking at (the city grammar in one line each): [TODO]
3. The systems part: how the data comes out of macOS (libproc, SMC, IOReport): [TODO]
4. Why?: click anything and the camera follows the chain of cause: [TODO]
5. One surprising thing I learned: [TODO]
6. Link / what's next: [TODO]

## LinkedIn post (draft)
"What I learned building [name] in [N] weekends": [TODO]

## Credits
psDoom as inspiration; macmon and Stats as references for reading Apple Silicon sensors; GeoIP database credit (licence): [TODO]
