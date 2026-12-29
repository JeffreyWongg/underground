# world/: the 3D city

Lane: world. Spec: PLAN.md Part 2. Contracts: reads `snapshot`, `delta`, `connections`, `vitals`, `focus_camera` (CONTRACTS.md). Look: DESIGN-RULES.md, values in `draw/theme.ts`.

| Folder | What |
|---|---|
| `City.tsx` | Puts the scene together |
| `plan/` | Where everything goes: neighbourhoods and lots, the Mac's parts, cables, labels. Plain maths, no drawing |
| `draw/` | The ink look: colours, outlines, building shapes |
| `board/` | What always stands there: ground, parts, buildings, cables, labels |
| `events/` | What happens: builds, crashes, containers, spikes, disk rings |
| `weather/` | Day and night, water, cracks |
| `camera/` | Orbit and fly-to |
| `fixtures/` | Made-up data for tests and a plain browser |

Rules:
- Deltas write straight into instance attributes; no React re-render per tick.
- Layout is stable: a building never jumps between frames.
- Build against `fixtures/` until the collector is wired in; keep fixtures in the CONTRACTS.md shapes.
- Measure fps (500 and 1,000 processes) after any change that could affect it, and log the numbers.
