# world/: the 3D city

Lane: world. Spec: PLAN.md Part 2. Contracts: reads `snapshot`, `delta`, `connections`, `vitals`, `focus_camera` (CONTRACTS.md). Look: DESIGN-RULES.md, values in `theme.ts`.

Lives here: the deterministic layout, the Mac's parts, cables, instanced buildings, ink style, labels, weather, camera (orbit and fly-to), and `fixtures/`.

Rules:
- Deltas write straight into instance attributes; no React re-render per tick.
- Layout is stable: a building never jumps between frames.
- Build against `fixtures/` until the collector is wired in; keep fixtures in the CONTRACTS.md shapes.
- Measure fps (500 and 1,000 processes) after any change that could affect it, and log the numbers.
