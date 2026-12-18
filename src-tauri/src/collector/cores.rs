//! Per-core CPU load and which cores are performance or efficiency cores.
//!
//! Load: `host_processor_info(PROCESSOR_CPU_LOAD_INFO)` gives each core's user/system/idle/nice
//! tick counters (CPU_STATE_MAX = 4 per core); the share of non-idle ticks between two readings is
//! the core's load. Call pattern and buffer release (`vm_deallocate`) as in sysinfo 0.40.5
//! (`unix/apple/cpu.rs`). Kinds: `hw.perflevel0.logicalcpu` (performance) and
//! `hw.perflevel1.logicalcpu` (efficiency) sysctls. Which core numbers are which was checked on
//! Jeffrey's M2 by running busy loops at background priority (which macOS keeps on efficiency
//! cores): see `kinds_for` and the log in BUILD.md.

use std::ffi::{CString, c_int, c_void};
use std::mem;

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CoreKind {
    Performance,
    Efficiency,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CoreLoad {
    pub kind: CoreKind,
    /// 0..100, share of this core's time spent busy since the last reading.
    pub percent: f32,
}

fn sysctl_u32(name: &str) -> Option<u32> {
    let c = CString::new(name).ok()?;
    let mut v: u32 = 0;
    let mut len = mem::size_of::<u32>();
    // SAFETY: we pass a buffer of `len` bytes for a 32-bit integer sysctl.
    let r = unsafe { libc::sysctlbyname(c.as_ptr(), &mut v as *mut u32 as *mut c_void, &mut len, std::ptr::null_mut(), 0) };
    (r == 0 && len == mem::size_of::<u32>()).then_some(v)
}

/// Kinds in macOS's core order. On Apple Silicon the efficiency cores come first (verified on
/// Jeffrey's M2: background-priority busy loops loaded cores 0-3 only). Without perflevel sysctls
/// (Intel Macs) every core is a performance core.
pub fn kinds_for(n: usize, performance: Option<u32>, efficiency: Option<u32>) -> Vec<CoreKind> {
    match (performance, efficiency) {
        (Some(p), Some(e)) if (p + e) as usize == n => {
            let mut v = vec![CoreKind::Efficiency; e as usize];
            v.extend(std::iter::repeat_n(CoreKind::Performance, p as usize));
            v
        }
        _ => vec![CoreKind::Performance; n],
    }
}

/// Raw tick counters per core: [user, system, idle, nice].
#[allow(deprecated)] // libc points to the `mach2` crate; same calls, one fewer dependency
fn read_ticks() -> Option<Vec<[u64; 4]>> {
    let mut count: libc::natural_t = 0;
    let mut info: libc::processor_info_array_t = std::ptr::null_mut();
    let mut info_count: libc::mach_msg_type_number_t = 0;
    // SAFETY: host_processor_info allocates `info` (info_count ints) in our task; we copy it out
    // and release it with vm_deallocate, as sysinfo does.
    unsafe {
        let r = libc::host_processor_info(libc::mach_host_self(), libc::PROCESSOR_CPU_LOAD_INFO, &mut count, &mut info, &mut info_count);
        if r != libc::KERN_SUCCESS || info.is_null() {
            return None;
        }
        let per = libc::CPU_STATE_MAX as usize;
        let slice = std::slice::from_raw_parts(info as *const c_int, info_count as usize);
        let out = (0..count as usize)
            .filter(|i| (i + 1) * per <= slice.len())
            .map(|i| {
                let s = &slice[i * per..(i + 1) * per];
                [s[0] as u32 as u64, s[1] as u32 as u64, s[2] as u32 as u64, s[3] as u32 as u64]
            })
            .collect();
        libc::vm_deallocate(libc::mach_task_self(), info as libc::vm_address_t, info_count as libc::vm_size_t * mem::size_of::<c_int>() as libc::vm_size_t);
        Some(out)
    }
}

/// Busy share between two readings of one core's counters.
fn busy_percent(before: [u64; 4], now: [u64; 4]) -> f32 {
    let d: Vec<u64> = (0..4).map(|k| now[k].wrapping_sub(before[k]) & 0xFFFF_FFFF).collect();
    let total: u64 = d.iter().sum();
    if total == 0 {
        return 0.0;
    }
    let idle = d[libc::CPU_STATE_IDLE as usize];
    ((total - idle) as f64 / total as f64 * 100.0) as f32
}

pub struct CoreReader {
    kinds: Vec<CoreKind>,
    prev: Option<Vec<[u64; 4]>>,
}

impl Default for CoreReader {
    fn default() -> Self {
        Self::new()
    }
}

impl CoreReader {
    pub fn new() -> Self {
        let prev = read_ticks();
        let n = prev.as_ref().map(|p| p.len()).unwrap_or(0);
        let kinds = kinds_for(n, sysctl_u32("hw.perflevel0.logicalcpu"), sysctl_u32("hw.perflevel1.logicalcpu"));
        Self { kinds, prev }
    }

    /// Load of every core since the previous call, or `None` if macOS wouldn't say.
    pub fn read(&mut self) -> Option<Vec<CoreLoad>> {
        let now = read_ticks()?;
        let out = match &self.prev {
            Some(prev) if prev.len() == now.len() => Some(
                now.iter()
                    .zip(prev)
                    .zip(&self.kinds)
                    .map(|((n, p), k)| CoreLoad { kind: *k, percent: (busy_percent(*p, *n) * 10.0).round() / 10.0 })
                    .collect(),
            ),
            _ => None,
        };
        self.prev = Some(now);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn efficiency_cores_come_first() {
        use CoreKind::*;
        assert_eq!(kinds_for(8, Some(4), Some(4)), vec![Efficiency, Efficiency, Efficiency, Efficiency, Performance, Performance, Performance, Performance]);
        assert_eq!(kinds_for(10, Some(6), Some(4))[4], Performance);
        // Intel or unknown: all performance.
        assert_eq!(kinds_for(4, None, None), vec![Performance; 4]);
        assert_eq!(kinds_for(4, Some(2), Some(1)), vec![Performance; 4], "counts that don't add up are ignored");
    }

    #[test]
    fn busy_share_from_ticks() {
        assert_eq!(busy_percent([0, 0, 0, 0], [30, 10, 60, 0]), 40.0);
        assert_eq!(busy_percent([5, 5, 5, 5], [5, 5, 5, 5]), 0.0);
        // Counters are 32-bit in the kernel and wrap.
        assert_eq!(busy_percent([0xFFFF_FFF0, 0, 0, 0], [0x10, 0, 32, 0]), 50.0);
    }

    #[test]
    fn reads_every_core_on_this_mac() {
        let mut r = CoreReader::new();
        std::thread::sleep(std::time::Duration::from_millis(150));
        let loads = r.read().expect("per-core load");
        assert!(!loads.is_empty());
        assert!(loads.iter().all(|c| (0.0..=100.0).contains(&c.percent)));
    }
}
