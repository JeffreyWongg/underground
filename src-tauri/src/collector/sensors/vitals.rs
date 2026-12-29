//! Machine-wide vitals (PLAN.md Part 1, "Vitals") that need no special rights: memory used and
//! pressure, free disk space, battery. Temperatures, fans and power (SMC, IOReport) come later.
//!
//! Checked against Stats by exelban (Modules/RAM/readers.swift, Modules/Battery/readers.swift):
//! - Memory used: `host_statistics64(HOST_VM_INFO64)`, used = active + inactive + speculative +
//!   wired + compressed - purgeable - external (pages x page size), as Stats computes it.
//! - Memory pressure: sysctl `kern.memorystatus_vm_pressure_level`: 2 warn, 4 critical, else normal.
//! - Battery: IOKit power sources (`IOPSCopyPowerSourcesInfo`, `IOPSCopyPowerSourcesList`,
//!   `IOPSGetPowerSourceDescription`), the internal battery's "Current Capacity" (0-100) and
//!   "Power Source State" ("AC Power" / "Battery Power"). Desktop Macs have none: `null`.
//! - Disk: `statfs` on the data volume (where user files live on APFS), else `/`.

use std::ffi::{CString, c_void};
use std::mem;

use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;

use crate::collector::record::EventKind;

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOPSCopyPowerSourcesInfo() -> CFTypeRef;
    fn IOPSCopyPowerSourcesList(blob: CFTypeRef) -> CFArrayRef;
    fn IOPSGetPowerSourceDescription(blob: CFTypeRef, ps: CFTypeRef) -> CFDictionaryRef;
}

unsafe extern "C" {
    // <mach/mach_port.h>; not in libc. Gives back the send right `mach_host_self` handed us.
    fn mach_port_deallocate(task: libc::mach_port_t, name: libc::mach_port_t) -> libc::kern_return_t;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pressure {
    Normal,
    Warn,
    Critical,
}

impl Pressure {
    pub fn from_level(level: i32) -> Self {
        match level {
            2 => Pressure::Warn,
            4 => Pressure::Critical,
            _ => Pressure::Normal,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Pressure::Normal => "normal",
            Pressure::Warn => "warn",
            Pressure::Critical => "critical",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Reading {
    pub memory_used_bytes: Option<u64>,
    pub memory_pressure: Option<Pressure>,
    pub disk_free_bytes: Option<u64>,
    pub disk_total_bytes: Option<u64>,
    pub battery_percent: Option<f32>,
    pub on_charger: Option<bool>,
}

pub fn read() -> Reading {
    let (disk_free_bytes, disk_total_bytes) = disk().unzip();
    let (battery_percent, on_charger) = match battery() {
        Some((p, c)) => (Some(p), Some(c)),
        None => (None, None),
    };
    Reading { memory_used_bytes: memory_used(), memory_pressure: pressure(), disk_free_bytes, disk_total_bytes, battery_percent, on_charger }
}

fn sysctl_i32(name: &str) -> Option<i32> {
    let name = CString::new(name).ok()?;
    let mut v: i32 = 0;
    let mut len = mem::size_of::<i32>();
    // SAFETY: an int sysctl into a buffer of `len` bytes.
    let r = unsafe { libc::sysctlbyname(name.as_ptr(), &mut v as *mut i32 as *mut c_void, &mut len, std::ptr::null_mut(), 0) };
    (r == 0 && len == mem::size_of::<i32>()).then_some(v)
}

fn pressure() -> Option<Pressure> {
    sysctl_i32("kern.memorystatus_vm_pressure_level").map(Pressure::from_level)
}

#[allow(deprecated)] // libc points to the `mach2` crate; same calls, one fewer dependency
fn memory_used() -> Option<u64> {
    // SAFETY: HOST_VM_INFO64 fills a vm_statistics64 of HOST_VM_INFO64_COUNT ints.
    unsafe {
        let mut stats: libc::vm_statistics64 = mem::zeroed();
        let mut count = libc::HOST_VM_INFO64_COUNT;
        let host = libc::mach_host_self();
        let r = libc::host_statistics64(host, libc::HOST_VM_INFO64, &mut stats as *mut _ as libc::host_info64_t, &mut count);
        mach_port_deallocate(libc::mach_task_self(), host);
        if r != libc::KERN_SUCCESS {
            return None;
        }
        let page = libc::sysconf(libc::_SC_PAGESIZE);
        if page <= 0 {
            return None;
        }
        Some(used_from(&stats) * page as u64)
    }
}

/// Stats' formula, in pages.
fn used_from(s: &libc::vm_statistics64) -> u64 {
    let plus = s.active_count as u64 + s.inactive_count as u64 + s.speculative_count as u64 + s.wire_count as u64 + s.compressor_page_count as u64;
    plus.saturating_sub(s.purgeable_count as u64 + s.external_page_count as u64)
}

fn disk() -> Option<(u64, u64)> {
    for path in ["/System/Volumes/Data", "/"] {
        let c = CString::new(path).ok()?;
        // SAFETY: statfs fills the struct for an existing path.
        unsafe {
            let mut s: libc::statfs = mem::zeroed();
            if libc::statfs(c.as_ptr(), &mut s) == 0 {
                let b = s.f_bsize as u64;
                return Some((s.f_bavail * b, s.f_blocks * b));
            }
        }
    }
    None
}

/// The internal battery's percent and whether it's on the charger; `None` without one.
fn battery() -> Option<(f32, bool)> {
    // SAFETY: the Copy calls return owned references (wrapped under the create rule); the
    // description is borrowed from the blob, which outlives it (get rule).
    unsafe {
        let blob = IOPSCopyPowerSourcesInfo();
        if blob.is_null() {
            return None;
        }
        let blob = CFType::wrap_under_create_rule(blob);
        let list = IOPSCopyPowerSourcesList(blob.as_CFTypeRef());
        if list.is_null() {
            return None;
        }
        let list: CFArray<CFType> = CFArray::wrap_under_create_rule(list);
        for ps in list.iter() {
            let d = IOPSGetPowerSourceDescription(blob.as_CFTypeRef(), ps.as_CFTypeRef());
            if d.is_null() {
                continue;
            }
            let d: CFDictionary<CFString, CFType> = CFDictionary::wrap_under_get_rule(d);
            let s = |k: &str| d.find(CFString::new(k)).and_then(|v| v.downcast::<CFString>()).map(|v| v.to_string());
            if s("Type").as_deref() != Some("InternalBattery") {
                continue;
            }
            let level = d.find(CFString::new("Current Capacity")).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64())?;
            if !(0..=100).contains(&level) {
                return None;
            }
            let state = s("Power Source State")?;
            return Some((level as f32, state == "AC Power"));
        }
        None
    }
}

/// Temperatures, fans and power, read on their own thread every `SENSOR_POLL`: one SMC read of
/// every sensor took 8-12 ms and one IOReport sample 2-5 ms on Jeffrey's Mac, too slow for the
/// 5 Hz tick.
pub const SENSOR_POLL: std::time::Duration = std::time::Duration::from_secs(2);

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sensors {
    pub smc: super::smc::SmcReading,
    pub power: super::power::PowerReading,
}

pub struct SensorWatcher {
    rx: std::sync::mpsc::Receiver<Sensors>,
    latest: Sensors,
}

impl SensorWatcher {
    /// Starts whatever opens; returns the reasons for any that didn't (for `feature_off`).
    pub fn start() -> (Self, Vec<String>) {
        let mut problems = Vec::new();
        let mut smc = super::smc::Smc::open().map_err(|e| problems.push(format!("temperatures and fans: {e}"))).ok();
        let mut power = super::power::Power::open().map_err(|e| problems.push(format!("power: {e}"))).ok();
        let mut read = move || Sensors {
            smc: smc.as_mut().map(|s| s.read()).unwrap_or_default(),
            power: power.as_mut().map(|p| p.read()).unwrap_or_default(),
        };
        let latest = read();
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = std::thread::Builder::new().name("sensors".into()).spawn(move || {
            loop {
                std::thread::sleep(SENSOR_POLL);
                if tx.send(read()).is_err() {
                    return; // the collector is gone
                }
            }
        });
        (Self { rx, latest }, problems)
    }

    pub fn latest(&mut self) -> &Sensors {
        if let Some(r) = self.rx.try_iter().last() {
            self.latest = r;
        }
        &self.latest
    }
}

/// Disk counts as almost full under this share free, and stops counting over the second one.
const DISK_LOW: f64 = 0.05;
const DISK_OK: f64 = 0.07;
/// Battery events go out on these steps.
const BATTERY_STEP: f32 = 5.0;

/// Turns successive readings into `memory_pressure_changed`, `disk_low` and `battery_changed`.
#[derive(Default)]
pub struct VitalsEvents {
    pressure: Option<Pressure>,
    disk_low: bool,
    battery_step: Option<i32>,
    charger: Option<bool>,
}

impl VitalsEvents {
    pub fn update(&mut self, r: &Reading) -> Vec<EventKind> {
        let mut out = Vec::new();
        if let Some(p) = r.memory_pressure {
            // Not on the first reading: the vitals already say where it starts.
            if self.pressure.is_some_and(|old| old != p) {
                out.push(EventKind::MemoryPressureChanged { level: p.as_str() });
            }
            self.pressure = Some(p);
        }
        if let (Some(free), Some(total)) = (r.disk_free_bytes, r.disk_total_bytes)
            && total > 0
        {
            let share = free as f64 / total as f64;
            if !self.disk_low && share < DISK_LOW {
                self.disk_low = true;
                out.push(EventKind::DiskLow { disk_free_bytes: free });
            } else if self.disk_low && share > DISK_OK {
                self.disk_low = false;
            }
        }
        if let (Some(pct), Some(charger)) = (r.battery_percent, r.on_charger) {
            let step = (pct / BATTERY_STEP).floor() as i32;
            let moved = self.battery_step.is_some_and(|s| s != step);
            let plugged = self.charger.is_some_and(|c| c != charger);
            if moved || plugged {
                out.push(EventKind::BatteryChanged { battery_percent: pct, on_charger: charger });
            }
            self.battery_step = Some(step);
            self.charger = Some(charger);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_this_mac() {
        let r = read();
        let used = r.memory_used_bytes.expect("memory used");
        assert!(used > 512 * 1024 * 1024, "{used}");
        assert!(r.memory_pressure.is_some());
        let (free, total) = (r.disk_free_bytes.unwrap(), r.disk_total_bytes.unwrap());
        assert!(free <= total && total > 0);
        if let Some(p) = r.battery_percent {
            assert!((0.0..=100.0).contains(&p));
            assert!(r.on_charger.is_some());
        }
    }

    #[test]
    fn pressure_levels() {
        assert_eq!(Pressure::from_level(1), Pressure::Normal);
        assert_eq!(Pressure::from_level(2), Pressure::Warn);
        assert_eq!(Pressure::from_level(4), Pressure::Critical);
    }

    fn reading(pressure: Pressure, free: u64, pct: f32, charger: bool) -> Reading {
        Reading {
            memory_used_bytes: Some(1),
            memory_pressure: Some(pressure),
            disk_free_bytes: Some(free),
            disk_total_bytes: Some(100),
            battery_percent: Some(pct),
            on_charger: Some(charger),
        }
    }

    #[test]
    fn events_fire_on_changes_only() {
        let mut v = VitalsEvents::default();
        assert!(v.update(&reading(Pressure::Normal, 50, 74.0, false)).is_empty(), "first reading");
        assert!(v.update(&reading(Pressure::Normal, 50, 72.0, false)).is_empty(), "same 5% step");
        let e = v.update(&reading(Pressure::Warn, 50, 69.0, false));
        assert!(e.contains(&EventKind::MemoryPressureChanged { level: "warn" }));
        assert!(e.contains(&EventKind::BatteryChanged { battery_percent: 69.0, on_charger: false }));
        let e = v.update(&reading(Pressure::Warn, 4, 69.0, true));
        assert!(e.contains(&EventKind::DiskLow { disk_free_bytes: 4 }));
        assert!(e.contains(&EventKind::BatteryChanged { battery_percent: 69.0, on_charger: true }), "plugged in");
        assert!(v.update(&reading(Pressure::Warn, 6, 69.0, true)).is_empty(), "still low: no repeat");
        assert!(v.update(&reading(Pressure::Warn, 8, 69.0, true)).is_empty());
        assert_eq!(v.update(&reading(Pressure::Warn, 3, 69.0, true)), vec![EventKind::DiskLow { disk_free_bytes: 3 }], "low again");
    }

    #[test]
    fn disk_low_fires_on_the_first_reading() {
        let mut v = VitalsEvents::default();
        assert_eq!(v.update(&reading(Pressure::Normal, 2, 50.0, true)), vec![EventKind::DiskLow { disk_free_bytes: 2 }]);
    }

    #[test]
    fn used_memory_formula() {
        // SAFETY: plain data.
        let mut s: libc::vm_statistics64 = unsafe { mem::zeroed() };
        s.active_count = 100;
        s.inactive_count = 50;
        s.speculative_count = 10;
        s.wire_count = 40;
        s.compressor_page_count = 30;
        s.purgeable_count = 5;
        s.external_page_count = 25;
        assert_eq!(used_from(&s), 200);
    }
}
