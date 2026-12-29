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
- docs/screenshots/board-day.png, board-network.png, board-processor.png, board-night-flood.png: the current look, the drawn board (fixtures).
- docs/screenshots/early/m1-live.png (first time it showed a real Mac) and early/look-calm.png: earlier looks, for a before-and-after. The rest are in git history.
- Clip idea: the opening, where the board is inked in from corner to corner and then coloured.
- Clip idea: start a big download and watch the browser cable fill with parcels toward the company's cloud.
- Clip idea: unplug the charger under 20% and watch the paper turn into a night blueprint; plug it back in for day.
- Clip idea: `docker compose up` in a terminal, and three compounds rise in the developer neighbourhood one after another; `docker compose down` and they sink.
- Clip idea: run a busy loop in a terminal; 10 s later its building starts beating with an exclamation mark over it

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
