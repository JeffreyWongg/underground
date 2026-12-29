# fixtures/

Fake and recorded data in exactly the docs/CONTRACTS.md shapes (see "Fixtures" there). Generated files may be produced by a small script in this folder; recorded real sessions are named `recorded-*.json`. Never put real command-line arguments or anything personal in a recorded file.

## Generated files
`node src/world/fixtures/generate.mjs` rewrites them (same output every run):
- `snapshot-small.json` (162), `snapshot-large.json` (1,000): a bare `snapshot` payload.
- `calm.json`, `tab-storm.json`: `{ description, snapshot, timeline: [ { at_offset_ms, event: "delta" | "city_event", payload } ] }`, where each `payload` is exactly the docs/CONTRACTS.md event. The app plays these through `src/app/dev/fixturePlayer.ts` and loops them.
