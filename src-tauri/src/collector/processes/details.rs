//! The `process_details` command's answer (CONTRACTS.md, "Commands"): the process record plus
//! what isn't worth sending every tick. Read when the user clicks a building (or the agent asks).

use std::ffi::{c_int, c_void};

use serde::Serialize;

use crate::collector::Latest;
use crate::collector::record::{CityEvent, ProcessRecord};

/// How many of a process's own city events come back, newest last.
const EVENTS_PER_PROCESS: usize = 20;

#[derive(Debug, Clone, Serialize)]
pub struct ProcessDetails {
    #[serde(flatten)]
    pub record: ProcessRecord,
    /// Direct children, by pid, lowest first.
    pub children: Vec<u32>,
    /// Open file descriptors (files, sockets, pipes). `null` when macOS won't say (root-owned
    /// and sandboxed processes, without admin rights).
    pub open_files_count: Option<u32>,
    /// This process's entries from the newest `connections` (same shape). `null` before the
    /// first one is read.
    pub connections: Option<Vec<crate::collector::net::network::ConnectionOut>>,
    pub recent_events: Vec<CityEvent>,
}

pub fn details(latest: &Latest, pid: u32) -> Option<ProcessDetails> {
    let record = latest.records.get(&pid)?.clone();
    Some(ProcessDetails {
        children: children(latest, pid),
        open_files_count: open_files_count(pid),
        connections: latest.connections.as_ref().map(|c| c.connections.iter().filter(|c| c.pid == pid).cloned().collect()),
        recent_events: recent_events(latest, pid),
        record,
    })
}

fn children(latest: &Latest, pid: u32) -> Vec<u32> {
    let mut c: Vec<u32> = latest.records.values().filter(|r| r.ppid == pid && r.pid != pid).map(|r| r.pid).collect();
    c.sort_unstable();
    c
}

fn recent_events(latest: &Latest, pid: u32) -> Vec<CityEvent> {
    let mine: Vec<&CityEvent> = latest.events.iter().filter(|e| e.pid() == Some(pid)).collect();
    mine[mine.len().saturating_sub(EVENTS_PER_PROCESS)..].iter().map(|e| (*e).clone()).collect()
}

/// Same two calls as sysinfo 0.40.5 (`macos/process.rs`, `open_files`): ask for the buffer
/// size, then read the list; the kernel returns the bytes it filled.
pub fn open_files_count(pid: u32) -> Option<u32> {
    // SAFETY: a null buffer asks for the size; then a buffer of exactly that many bytes, and we
    // only read the return value.
    unsafe {
        let size = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDLISTFDS, 0, std::ptr::null_mut(), 0);
        if size <= 0 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let filled = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDLISTFDS, 0, buf.as_mut_ptr() as *mut c_void, size);
        if filled <= 0 {
            return None;
        }
        Some((filled as usize / std::mem::size_of::<libc::proc_fdinfo>()) as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::EventKind;

    #[test]
    fn counts_our_own_open_files() {
        // Other tests open and close files in this process at the same time, so open many and
        // allow for some noise.
        let before = open_files_count(std::process::id()).expect("we may read our own fds");
        let files: Vec<_> = (0..40).map(|_| std::fs::File::open("Cargo.toml").unwrap()).collect();
        let after = open_files_count(std::process::id()).unwrap();
        assert!(after >= before + 30, "opening 40 files adds about 40 ({before} -> {after})");
        drop(files);
    }

    #[test]
    fn launchd_is_hidden_without_admin_rights() {
        assert_eq!(open_files_count(1), None);
    }

    #[test]
    fn children_and_own_events_only() {
        let mut latest = Latest::default();
        let snap = crate::collector::Collector::new().snapshot();
        let me = std::process::id();
        for p in snap.processes {
            latest.records.insert(p.pid, p);
        }
        let ev = |id: &str, pid: u32| CityEvent {
            event_id: id.into(),
            at_unix_ms: 0,
            kind: EventKind::BuildFinished { pid, tool: "cargo".into(), duration_s: 1.0, exit_status: None },
        };
        latest.events.extend([ev("b1", me), ev("b2", me + 1), ev("b3", me)]);
        let d = details(&latest, me).expect("we are running");
        assert_eq!(d.record.pid, me);
        let ids: Vec<&str> = d.recent_events.iter().map(|e| e.event_id.as_str()).collect();
        assert_eq!(ids, ["b1", "b3"]);
        assert!(d.open_files_count.is_some());
        let parent = details(&latest, d.record.ppid).expect("our parent is running");
        assert!(parent.children.contains(&me));
        let json = serde_json::to_value(&d).unwrap();
        assert!(json.get("pid").is_some() && json.get("children").is_some(), "record fields are flat: {json}");
        assert!(json["connections"].is_null());
    }
}
