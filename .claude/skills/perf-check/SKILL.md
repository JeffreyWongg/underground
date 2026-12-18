---
name: perf-check
description: Measure Underground's real performance (frame rate, collector overhead, latency, memory) and log the numbers in BUILD.md. Use after a milestone, after a change that could affect performance, or when asked for a performance check.
---

# Performance check

Measure, never estimate. Every number goes in BUILD.md's log with how it was measured.

1. Read PLAN.md Part 5 and the latest performance lines in BUILD.md's log, so you can compare.
2. Build in release mode (`npm run tauri build` or `cargo build --release` for the backend) unless told otherwise. Note which.
3. **Frame rate:** load `snapshot-large.json` (about 1,000 processes) and a 500-process subset. Record average and 1%-low fps over 30 seconds of idle orbit and over the chrome-storm deltas. Note the Mac model and display refresh rate.
4. **Collector overhead:** with the app running and the window hidden, sample the app's own CPU % (from `ps` or Activity Monitor) every second for 60 seconds. Report median and max, as % of one core.
5. **Latency:** time from a tick's `at_unix_ms` to the frame where the change is drawn (add a dev-only timestamp if needed). Report median and 95th percentile.
6. **Memory:** the app's resident memory after 10 minutes running.
7. Compare with the last run. Anything worse by more than 10%: find the commit that caused it if you can.
8. Add one BUILD.md log line with all numbers, and update the "Real numbers" table in LAUNCH.md if the values are new.
