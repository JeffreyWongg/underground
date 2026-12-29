---
name: perf-check
description: Measure Underground's real performance (frame rate, collector overhead, latency, memory) and log the numbers in docs/BUILD.md. Use after a milestone, after a change that could affect performance, or when asked for a performance check.
---

# Performance check

Measure, never estimate. Every number goes in docs/BUILD.md's log with how it was measured.

1. Read docs/PLAN.md Part 6 and the latest performance lines in docs/BUILD.md's log, so you can compare.
2. Build in release mode (`npm run tauri build` or `cargo build --release` for the backend) unless told otherwise. Note which.
3. **Frame rate:** start the release app with `UNDERGROUND_PERF=1`. It plays this Mac, `busy-500`, `snapshot-large` and `busy-1000`, and prints average fps, 1% lows and tick-to-frame to stderr. Keep the window visible: macOS stops drawing a covered one. Note the Mac model and display refresh rate.
4. **Collector overhead:** with the app running and the window hidden, sample the app's own CPU % (from `ps` or Activity Monitor) every second for 60 seconds. Report median and max, as % of one core.
5. **Latency:** time from a tick's `at_unix_ms` to the frame where the change is drawn (add a dev-only timestamp if needed). Report median and 95th percentile.
6. **Memory:** the app's resident memory after 10 minutes running.
7. Compare with the last run. Anything worse by more than 10%: find the commit that caused it if you can.
8. Add one docs/BUILD.md log line with all numbers, and update the "Real numbers" table in docs/LAUNCH.md if the values are new.
