# world/: the 3D city

Draws what the collector sends (docs/CONTRACTS.md). Colours are in `draw/theme.ts`.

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
- Fixtures keep the docs/CONTRACTS.md shapes.
