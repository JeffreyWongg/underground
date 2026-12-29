//! Reads every process straight from libproc, the same calls `sysinfo` makes on macOS
//! (checked against sysinfo 0.40.5's `unix/apple/macos/process.rs`) minus the one we don't want:
//! sysinfo reads each process's `KERN_PROCARGS2` buffer (arguments and environment) on every
//! refresh. We never do. Per tick we make, per process:
//! - `proc_pidinfo(PROC_PIDTBSDINFO)`: parent, owner, start time, short name. Refused
//!   ("Operation not permitted") for root-owned and sandboxed processes; for those we fall back to
//!   `PROC_PIDT_SHORTBSDINFO` (parent, owner, name; no start time), which is allowed. Measured on
//!   a MacBook Air M2: 212 of 616 refused the full call, 211 of them answered the short one.
//! - `proc_pidinfo(PROC_PIDTASKINFO)`: CPU time, resident memory, threads (fails for processes
//!   we may not inspect: those become `restricted`)
//! - `proc_pid_rusage(RUSAGE_INFO_V2)`: disk bytes read and written, and the physical footprint
//!   (`ri_phys_footprint`, the "Memory" column of Activity Monitor). `memory_bytes` is the
//!   footprint, falling back to resident size: resident size drops when macOS compresses or swaps
//!   a process out, so a 2.6 GB process measured 20 MB resident (footprint 2,608 MB).
//!
//! and `proc_pidpath` once per new process, for the executable path.

use std::collections::HashMap;
use std::ffi::{c_int, c_void};
use std::mem;
use std::time::Instant;

/// What one tick knows about a process. `None` means macOS wouldn't tell us.
#[derive(Debug, Clone)]
pub struct Raw {
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub exe: String,
    pub uid: Option<u32>,
    pub cpu_percent: Option<f32>,
    pub memory_bytes: Option<u64>,
    pub threads: Option<u32>,
    pub disk_read_bytes_per_s: Option<u64>,
    pub disk_write_bytes_per_s: Option<u64>,
    pub started_at_unix_s: Option<u64>,
}

/// Counters from the previous tick, to turn totals into rates.
struct Prev {
    started: Option<u64>,
    cpu_ns: Option<u64>,
    read: Option<u64>,
    written: Option<u64>,
}

pub struct ProcReader {
    /// Nanoseconds per mach time unit (task CPU times are in mach units on Apple Silicon).
    ns_per_tick: f64,
    last: Option<Instant>,
    prev: HashMap<u32, Prev>,
    /// (pid, start time, short name) -> executable path, read once per process.
    exe_cache: HashMap<(u32, Option<u64>, String), String>,
}

/// What to call a process: its file's name. Some tools keep every version in a file or folder
/// named after its number (`.../claude/versions/2.1.356`); those go by the folder above.
fn name_from_path(exe: &str) -> Option<&str> {
    let is_version = |s: &str| s.contains('.') && s.trim_start_matches('v').chars().all(|c| c.is_ascii_digit() || c == '.');
    let mut parts = exe.rsplit('/').filter(|s| !s.is_empty());
    let file = parts.next()?;
    if !is_version(file) {
        return Some(file);
    }
    Some(parts.find(|s| !is_version(s) && !matches!(*s, "versions" | "bin" | "current")).unwrap_or(file))
}

fn c_name(buf: &[std::ffi::c_char]) -> String {
    let bytes: Vec<u8> = buf.iter().take_while(|c| **c != 0).map(|c| *c as u8).collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

fn list_pids() -> Vec<u32> {
    // SAFETY: a null buffer asks for the count; then we pass a buffer of that many pids, with
    // room for a few more (processes may start in between). Same pattern as sysinfo.
    unsafe {
        let count = libc::proc_listallpids(std::ptr::null_mut(), 0);
        if count < 1 {
            return vec![];
        }
        let cap = count as usize + 64;
        let mut pids: Vec<c_int> = vec![0; cap];
        let n = libc::proc_listallpids(pids.as_mut_ptr() as *mut c_void, (cap * mem::size_of::<c_int>()) as c_int);
        if n < 1 {
            return vec![];
        }
        pids.truncate(n as usize);
        pids.into_iter().filter(|p| *p >= 0).map(|p| p as u32).collect()
    }
}

fn bsd_info(pid: u32) -> Option<libc::proc_bsdinfo> {
    // SAFETY: proc_pidinfo writes at most `size` bytes into our zeroed struct; we only use it
    // when it reports writing the whole struct.
    unsafe {
        let mut info: libc::proc_bsdinfo = mem::zeroed();
        let size = mem::size_of::<libc::proc_bsdinfo>() as c_int;
        let n = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDTBSDINFO, 0, &mut info as *mut _ as *mut c_void, size);
        (n == size).then_some(info)
    }
}

/// Parent, owner and short name, allowed where the full call is refused.
fn short_info(pid: u32) -> Option<libc::proc_bsdshortinfo> {
    // SAFETY: as above.
    unsafe {
        let mut info: libc::proc_bsdshortinfo = mem::zeroed();
        let size = mem::size_of::<libc::proc_bsdshortinfo>() as c_int;
        let n = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDT_SHORTBSDINFO, 0, &mut info as *mut _ as *mut c_void, size);
        (n == size).then_some(info)
    }
}

/// The identity fields both BSD info flavours share.
struct Bsd {
    ppid: u32,
    uid: u32,
    started: Option<u64>,
    short_name: String,
}

fn bsd(pid: u32) -> Option<Bsd> {
    if let Some(b) = bsd_info(pid) {
        let n = c_name(&b.pbi_name);
        let short_name = if n.is_empty() { c_name(&b.pbi_comm) } else { n };
        return Some(Bsd { ppid: b.pbi_ppid, uid: b.pbi_uid, started: Some(b.pbi_start_tvsec), short_name });
    }
    short_info(pid).map(|s| Bsd { ppid: s.pbsi_ppid, uid: s.pbsi_uid, started: None, short_name: c_name(&s.pbsi_comm) })
}

fn task_info(pid: u32) -> Option<libc::proc_taskinfo> {
    // SAFETY: as above.
    unsafe {
        let mut info: libc::proc_taskinfo = mem::zeroed();
        let size = mem::size_of::<libc::proc_taskinfo>() as c_int;
        let n = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDTASKINFO, 0, &mut info as *mut _ as *mut c_void, size);
        (n == size).then_some(info)
    }
}

fn rusage(pid: u32) -> Option<libc::rusage_info_v2> {
    // SAFETY: RUSAGE_INFO_V2 tells the kernel to fill exactly a rusage_info_v2.
    unsafe {
        let mut info: libc::rusage_info_v2 = mem::zeroed();
        let r = libc::proc_pid_rusage(pid as c_int, libc::RUSAGE_INFO_V2, &mut info as *mut _ as *mut libc::rusage_info_t);
        (r == 0).then_some(info)
    }
}

fn exe_path(pid: u32) -> String {
    // SAFETY: the buffer is PROC_PIDPATHINFO_MAXSIZE bytes and we say so; a positive return is
    // the number of bytes written.
    unsafe {
        let mut buf = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let n = libc::proc_pidpath(pid as c_int, buf.as_mut_ptr() as *mut c_void, buf.len() as u32);
        if n <= 0 {
            return String::new();
        }
        buf.truncate(n as usize);
        String::from_utf8_lossy(&buf).into_owned()
    }
}

impl Default for ProcReader {
    fn default() -> Self {
        Self::new()
    }
}

impl ProcReader {
    #[allow(deprecated)] // libc points to the `mach2` crate; same call, one fewer dependency
    pub fn new() -> Self {
        let mut tb = libc::mach_timebase_info { numer: 0, denom: 0 };
        // SAFETY: mach_timebase_info only writes the struct we pass.
        let ok = unsafe { libc::mach_timebase_info(&mut tb) } == libc::KERN_SUCCESS;
        let ns_per_tick = if ok && tb.denom != 0 { tb.numer as f64 / tb.denom as f64 } else { 1.0 };
        Self { ns_per_tick, last: None, prev: HashMap::new(), exe_cache: HashMap::new() }
    }

    /// Reads every process. CPU and disk rates are over the time since the previous call;
    /// on the first call (or a process's first sighting) they are 0.
    pub fn read(&mut self) -> Vec<Raw> {
        let now = Instant::now();
        let secs = self.last.map(|t| now.duration_since(t).as_secs_f64()).unwrap_or(0.0);
        self.last = Some(now);

        let mut out = Vec::new();
        let mut next_prev = HashMap::new();
        for pid in list_pids() {
            let Some(b) = bsd(pid) else { continue }; // exited between list and read
            let started = b.started;

            let exe = self
                .exe_cache
                .entry((pid, started, b.short_name.clone()))
                .or_insert_with(|| exe_path(pid))
                .clone();
            let name = name_from_path(&exe).map(str::to_string).unwrap_or_else(|| b.short_name.clone());

            // A process that refused the full BSD call refuses these too (measured: 211 of 212),
            // so don't spend two more syscalls on it every tick.
            let readable = started.is_some();
            let task = if readable { task_info(pid) } else { None };
            let ru = if readable { rusage(pid) } else { None };
            let cpu_ns = task.map(|t| ((t.pti_total_user + t.pti_total_system) as f64 * self.ns_per_tick) as u64);
            let read = ru.map(|r| r.ri_diskio_bytesread);
            let written = ru.map(|r| r.ri_diskio_byteswritten);

            let prev = self.prev.get(&pid).filter(|p| p.started == started);
            let rate = |now: Option<u64>, before: Option<Option<u64>>| -> Option<u64> {
                let now = now?;
                match before.flatten() {
                    Some(b) if secs > 0.0 => Some((now.saturating_sub(b) as f64 / secs).round() as u64),
                    _ => Some(0),
                }
            };
            let cpu_percent = cpu_ns.map(|ns| match prev.and_then(|p| p.cpu_ns) {
                Some(b) if secs > 0.0 => (ns.saturating_sub(b) as f64 / (secs * 1e9) * 100.0) as f32,
                _ => 0.0,
            });

            out.push(Raw {
                pid,
                ppid: b.ppid,
                name,
                exe,
                uid: Some(b.uid),
                cpu_percent,
                memory_bytes: ru.map(|r| r.ri_phys_footprint).or(task.map(|t| t.pti_resident_size)),
                threads: task.map(|t| t.pti_threadnum.max(0) as u32),
                disk_read_bytes_per_s: rate(read, prev.map(|p| p.read)),
                disk_write_bytes_per_s: rate(written, prev.map(|p| p.written)),
                started_at_unix_s: started,
            });
            next_prev.insert(pid, Prev { started, cpu_ns, read, written });
        }
        self.prev = next_prev;
        self.exe_cache.retain(|(pid, started, _), _| self.prev.get(pid).is_some_and(|p| p.started == *started));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_number_is_not_a_name() {
        assert_eq!(name_from_path("/Users/demo/.local/share/claude/versions/2.1.356"), Some("claude"));
        assert_eq!(name_from_path("/Applications/Notes.app/Contents/MacOS/Notes"), Some("Notes"));
        assert_eq!(name_from_path("/usr/local/bin/python3.12"), Some("python3.12"));
        assert_eq!(name_from_path(""), None);
    }
}
