//! Turns two readings into a `delta`: who spawned, who exited, and which fields moved enough to
//! matter. Thresholds compare with the last value *sent*, so slow drift still gets through.

use std::collections::HashMap;

use crate::collector::record::{Delta, ProcessRecord, ProcessUpdate};

/// CPU must move this many percentage points (of one core) to be sent.
pub const CPU_STEP: f32 = 0.5;
/// Memory must move by at least this much...
pub const MEM_STEP_BYTES: u64 = 1024 * 1024;
/// ...and by at least this share of its last sent value.
pub const MEM_STEP_SHARE: f64 = 0.01;
/// Disk rates must move this many bytes per second.
pub const DISK_STEP: u64 = 4096;

fn cpu_moved(old: Option<f32>, new: Option<f32>) -> bool {
    match (old, new) {
        (Some(a), Some(b)) => (a - b).abs() >= CPU_STEP || ((a == 0.0) != (b == 0.0)),
        (a, b) => a.is_some() != b.is_some(),
    }
}

fn mem_moved(old: Option<u64>, new: Option<u64>) -> bool {
    match (old, new) {
        (Some(a), Some(b)) => {
            let d = a.abs_diff(b);
            d >= MEM_STEP_BYTES && d as f64 >= a as f64 * MEM_STEP_SHARE
        }
        (a, b) => a.is_some() != b.is_some(),
    }
}

fn disk_moved(old: Option<u64>, new: Option<u64>) -> bool {
    match (old, new) {
        (Some(a), Some(b)) => a.abs_diff(b) >= DISK_STEP || ((a == 0) != (b == 0)),
        (a, b) => a.is_some() != b.is_some(),
    }
}

/// Same process, not a reused pid: same start time (when known) and same executable.
fn same_process(a: &ProcessRecord, b: &ProcessRecord) -> bool {
    a.started_at_unix_s == b.started_at_unix_s && a.exe_path == b.exe_path && a.name == b.name
}

/// Compares `current` with what the frontend last saw (`sent`) and updates `sent` to match what
/// this delta tells it. A pid whose start time changed is a new process (pid reuse): exit + spawn.
pub fn diff(sent: &mut HashMap<u32, ProcessRecord>, current: &HashMap<u32, ProcessRecord>, tick: u64, at_unix_ms: u64) -> Delta {
    let mut d = Delta { tick, at_unix_ms, spawned: vec![], exited: vec![], updated: vec![] };

    let mut gone: Vec<u32> = sent
        .iter()
        .filter(|(pid, old)| current.get(pid).is_none_or(|new| !same_process(old, new)))
        .map(|(pid, _)| *pid)
        .collect();
    gone.sort_unstable();
    for pid in &gone {
        sent.remove(pid);
    }
    d.exited = gone;

    let mut pids: Vec<&u32> = current.keys().collect();
    pids.sort_unstable();
    for pid in pids {
        let new = &current[pid];
        let Some(old) = sent.get_mut(pid) else {
            d.spawned.push(new.clone());
            sent.insert(*pid, new.clone());
            continue;
        };
        let mut u = ProcessUpdate { pid: *pid, ..Default::default() };
        if cpu_moved(old.cpu_percent, new.cpu_percent) {
            u.cpu_percent = Some(new.cpu_percent);
            old.cpu_percent = new.cpu_percent;
        }
        if mem_moved(old.memory_bytes, new.memory_bytes) {
            u.memory_bytes = Some(new.memory_bytes);
            old.memory_bytes = new.memory_bytes;
        }
        if disk_moved(old.disk_read_bytes_per_s, new.disk_read_bytes_per_s) {
            u.disk_read_bytes_per_s = Some(new.disk_read_bytes_per_s);
            old.disk_read_bytes_per_s = new.disk_read_bytes_per_s;
        }
        if disk_moved(old.disk_write_bytes_per_s, new.disk_write_bytes_per_s) {
            u.disk_write_bytes_per_s = Some(new.disk_write_bytes_per_s);
            old.disk_write_bytes_per_s = new.disk_write_bytes_per_s;
        }
        if old.restricted != new.restricted {
            u.restricted = Some(new.restricted);
            old.restricted = new.restricted;
        }
        if !u.is_empty() {
            d.updated.push(u);
        }
    }
    d
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::{District, Kind};

    fn rec(pid: u32, cpu: f32, mem: u64) -> ProcessRecord {
        ProcessRecord {
            pid, ppid: 1, name: format!("p{pid}"), exe_path: "/usr/bin/x".into(), kind: Kind::System, district: District::System,
            group_id: pid, terminal_id: None, container_id: None, cpu_percent: Some(cpu), memory_bytes: Some(mem), threads: None,
            disk_read_bytes_per_s: Some(0), disk_write_bytes_per_s: Some(0), started_at_unix_s: Some(100), restricted: false,
        }
    }

    fn map(recs: Vec<ProcessRecord>) -> HashMap<u32, ProcessRecord> {
        recs.into_iter().map(|r| (r.pid, r)).collect()
    }

    const MB: u64 = 1024 * 1024;

    #[test]
    fn spawn_exit_and_update() {
        let mut sent = map(vec![rec(1, 1.0, 100 * MB), rec(2, 1.0, 100 * MB)]);
        let now = map(vec![rec(2, 40.0, 100 * MB), rec(3, 0.0, 10 * MB)]);
        let d = diff(&mut sent, &now, 1, 0);
        assert_eq!(d.exited, vec![1]);
        assert_eq!(d.spawned.iter().map(|p| p.pid).collect::<Vec<_>>(), vec![3]);
        assert_eq!(d.updated.len(), 1);
        assert_eq!(d.updated[0].cpu_percent, Some(Some(40.0)));
        assert_eq!(d.updated[0].memory_bytes, None, "unchanged fields are left out");
        assert_eq!(sent.len(), 2);
    }

    #[test]
    fn small_changes_are_held_back() {
        let mut sent = map(vec![rec(1, 10.0, 100 * MB)]);
        let d = diff(&mut sent, &map(vec![rec(1, 10.3, 100 * MB + 500_000)]), 1, 0);
        assert!(d.is_empty());
    }

    #[test]
    fn slow_drift_still_gets_through() {
        // Each tick moves 0.3 points: under the step, but it adds up against the last *sent* value.
        let mut sent = map(vec![rec(1, 10.0, 100 * MB)]);
        assert!(diff(&mut sent, &map(vec![rec(1, 10.3, 100 * MB)]), 1, 0).is_empty());
        let d = diff(&mut sent, &map(vec![rec(1, 10.6, 100 * MB)]), 2, 0);
        assert_eq!(d.updated[0].cpu_percent, Some(Some(10.6)));
    }

    #[test]
    fn going_idle_is_always_sent() {
        let mut sent = map(vec![rec(1, 0.3, 100 * MB)]);
        let d = diff(&mut sent, &map(vec![rec(1, 0.0, 100 * MB)]), 1, 0);
        assert_eq!(d.updated[0].cpu_percent, Some(Some(0.0)));
    }

    #[test]
    fn memory_needs_both_a_megabyte_and_a_percent() {
        let mut sent = map(vec![rec(1, 1.0, 4000 * MB)]);
        // 2 MB on 4 GB is under 1%: held back.
        assert!(diff(&mut sent, &map(vec![rec(1, 1.0, 4002 * MB)]), 1, 0).is_empty());
        // 50 MB is over both.
        assert_eq!(diff(&mut sent, &map(vec![rec(1, 1.0, 4050 * MB)]), 2, 0).updated.len(), 1);
    }

    #[test]
    fn pid_reuse_is_exit_plus_spawn() {
        let mut sent = map(vec![rec(5, 1.0, MB)]);
        let mut reborn = rec(5, 1.0, MB);
        reborn.started_at_unix_s = Some(999);
        let d = diff(&mut sent, &map(vec![reborn]), 1, 0);
        assert_eq!(d.exited, vec![5]);
        assert_eq!(d.spawned.len(), 1);
    }

    #[test]
    fn pid_reuse_without_start_time_is_caught_by_executable() {
        let mut old = rec(6, 1.0, MB);
        old.started_at_unix_s = None;
        let mut sent = map(vec![old.clone()]);
        let mut other = old;
        other.exe_path = "/usr/libexec/other".into();
        let d = diff(&mut sent, &map(vec![other]), 1, 0);
        assert_eq!(d.exited, vec![6]);
        assert_eq!(d.spawned.len(), 1);
    }
}
