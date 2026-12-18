# Collector v1 (M1 step 4)

Status: approved in scope by Jeffrey in chat, 2026-12-18 ("keep going according to plan"). Details are the collector lane's call.

## Intent
Read every process on the Mac 5 times a second with `sysinfo`, and turn it into the CONTRACTS.md `snapshot` once and `delta`s after, small enough that the city can apply them every tick.

## Goals
- Process records exactly in the CONTRACTS.md shape. Fields `sysinfo` can't give yet (`threads`, `terminal_id`, `container_id`) are `null` until M2's libproc step.
- Districts and kinds from a rule table on the app bundle name and executable path; children inherit their top-level app's district; `group_id` = top-level ancestor below launchd.
- Deltas carry only what changed beyond a threshold, compared with the last value *sent*, so slow drift still gets through.
- Processes macOS won't let us read are kept, marked `restricted: true`, with `null` numbers.
- Never collect command-line arguments or environment variables.

## Non-goals
libproc details, terminals, Docker, sockets, vitals, history (later steps). Wiring to the frontend is the next step.

## Approaches considered
1. **`sysinfo` 0.40.5 with a minimal refresh kind** (PLAN.md's first choice). Built and measured: 7.8% of one core at 5 Hz. Reading its macOS source showed why: `update_process` calls `get_process_infos` on every refresh, which copies each process's `KERN_PROCARGS2` buffer (arguments and environment) out of the kernel even when `cmd`/`environ` aren't requested. Costly, and a privacy smell even though the parsed values are dropped.
2. **libproc directly** (PLAN.md's next step, pulled forward). The same calls sysinfo makes, minus the arguments buffer. **Chosen**: 3.4–3.6% of one core on the same Mac, and command-line arguments are never read at all.

## Verified (sysinfo 0.40.5 source, libc 0.2.191 bindings, and measured on Jeffrey's Mac)
- `proc_listallpids`, `proc_pidinfo(PROC_PIDTBSDINFO / PROC_PIDT_SHORTBSDINFO / PROC_PIDTASKINFO)`, `proc_pid_rusage(RUSAGE_INFO_V2)`, `proc_pidpath`: signatures from libc, call pattern from sysinfo's `unix/apple/macos/process.rs`.
- Task CPU times are in mach time units; converted with `mach_timebase_info` (as sysinfo does).
- Full BSD info is refused ("Operation not permitted") for root-owned and sandboxed processes: 212 of 616 on Jeffrey's Mac. The short BSD info (parent, owner, name) is allowed for 211 of them; task info and rusage for none. So those are `restricted: true` with `null` CPU, memory, threads, disk and start time.
- When an app updates itself while running, `proc_pidpath` returns a code-signing clone (`/private/var/folders/…/X.app.bundle/…`); the district rules recognise it.

## Method
`src-tauri/src/collector/`: `procs.rs` (libproc reader), `record.rs` (contract types), `districts.rs` (rules + tests), `diff.rs` (thresholds + tests), `mod.rs` (`Collector::snapshot/tick`, and `spawn` for the 5 Hz loop with resync). The tick number advances only when a delta is sent, so the frontend's gap check works. Probe: `cargo run --release --example collector_probe`.

## Contract notes
- `threads` is filled now (free from task info). `terminal_id`, `container_id` stay `null` until M2.
- `started_at_unix_s` is `null` for restricted processes, per CONTRACTS.md's rule that anything the OS won't give us is `null`. The frontend type and layout order accept it.

## Proof (measured 2026-12-18, Jeffrey's Mac, load average 8–18)
- Processes: 629–658 seen vs `ps -A` 633–662 (always 4 fewer: `ps -A` counts itself, its shell and the pipe, which have exited by the time we read).
- Collector CPU: 3.4–3.6% of one core at 5 Hz (getrusage over 50 ticks, 3 runs). Per tick: median 8–9 ms, p95 11–15 ms.
- Snapshot ~200 KB JSON; deltas ~2 KB per tick with ~45 updated processes.
- Tests: 20 Rust (districts, diffing, restricted nulls, no args/env fields, live loop with consecutive ticks and resync).
