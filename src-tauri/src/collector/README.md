# collector/: reading the system

Lane: collector. Spec: PLAN.md Part 1. Contracts: process record, `snapshot`, `delta`, `connections`, `vitals`, `city_event`, `watch_fired`, the `history_*` commands and the watch rule format (CONTRACTS.md).

Lives here: the tick loop (5–10 Hz, off the main thread), process reading (libproc), district rules, sockets (`proc_pidfdinfo`), offline GeoIP and ASN lookups, the nettop parser, SMC / IOReport / power-source readers, the city-event detectors (builds, crashes via FSEvents, Docker, terminals, spikes, memory, disk, battery), the 24-hour history store, the watch rule engine, and the diffing that turns ticks into deltas.

Folders: `processes/`, `happenings/` (the city-event detectors), `sensors/`, `net/`, `history/`. `mod.rs` is the tick loop, `record.rs` the CONTRACTS.md shapes, `watches.rs` the rule engine.

Rules:
- Verify every macOS API against Apple's docs or the reference projects (macmon, Stats) before using it. Never guess a private API signature.
- Never read or emit command-line arguments or environment variables.
- Anything the OS refuses is `null` plus `restricted: true`, never a crash.
- Keep recorded sample outputs (e.g. nettop) in `testdata/` for tests.

`kind` rules: `app` = inside an `.app` bundle in /Applications or ~/Applications; `dev` = known developer tools (node, cargo, python, docker, language servers; list kept in code); `system` = everything under /System, /usr, /sbin or owned by root; `restricted` = details unreadable. Refine as needed, then update this README.
