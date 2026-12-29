//! CPU and GPU power (watts) from IOReport, Apple Silicon. A private library (`libIOReport`,
//! linked through the SDK's stub): written to match macmon by vladkens (src/sources.rs).
//!
//! Take every channel (`IOReportCopyAllChannels`), keep the "Energy Model" group, subscribe, and
//! sample. The difference between two samples (`IOReportCreateSamplesDelta`) gives each channel's
//! energy over the interval (`IOReportSimpleGetIntegerValue`, in the unit `IOReportChannelGetUnitLabel`
//! names: mJ, uJ or nJ); energy / seconds = watts. CPU: channels whose name ends in "CPU Energy"
//! (one per die on Ultra chips, summed); GPU: the channel named "GPU Energy". If the library or
//! channels aren't there, power stays `null`.

use std::ffi::c_void;
use std::ptr;
use std::time::Instant;

use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFRelease, CFType, CFTypeRef, TCFType};
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef, CFMutableDictionaryRef};
use core_foundation::string::{CFString, CFStringRef};
use core_foundation_sys::dictionary::{CFDictionaryCreateMutableCopy, CFDictionarySetValue};

type Subscription = *const c_void;

#[link(name = "IOReport", kind = "dylib")]
unsafe extern "C" {
    fn IOReportCopyAllChannels(a: u64, b: u64) -> CFDictionaryRef;
    fn IOReportCreateSubscription(
        a: *const c_void,
        desired: CFMutableDictionaryRef,
        subscribed: *mut CFMutableDictionaryRef,
        channel_id: u64,
        b: CFTypeRef,
    ) -> Subscription;
    fn IOReportCreateSamples(sub: Subscription, channels: CFMutableDictionaryRef, a: CFTypeRef) -> CFDictionaryRef;
    fn IOReportCreateSamplesDelta(prev: CFDictionaryRef, next: CFDictionaryRef, a: CFTypeRef) -> CFDictionaryRef;
    fn IOReportChannelGetGroup(item: CFDictionaryRef) -> CFStringRef;
    fn IOReportChannelGetSubGroup(item: CFDictionaryRef) -> CFStringRef;
    fn IOReportChannelGetChannelName(item: CFDictionaryRef) -> CFStringRef;
    fn IOReportChannelGetUnitLabel(item: CFDictionaryRef) -> CFStringRef;
    fn IOReportSimpleGetIntegerValue(item: CFDictionaryRef, index: i32) -> i64;
}

const GROUP: &str = "Energy Model";

fn string(s: CFStringRef) -> String {
    if s.is_null() {
        return String::new();
    }
    // SAFETY: a borrowed CFString (get rule).
    unsafe { CFString::wrap_under_get_rule(s) }.to_string()
}

/// The channel dictionaries in a channels or samples dictionary ("IOReportChannels").
fn items(d: CFDictionaryRef) -> Vec<CFDictionaryRef> {
    if d.is_null() {
        return Vec::new();
    }
    // SAFETY: borrowed dictionary; the array and its items live as long as `d`.
    let dict: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(d) };
    let Some(arr) = dict.find(CFString::new("IOReportChannels")) else { return Vec::new() };
    let arr: CFArray<CFType> = unsafe { CFArray::wrap_under_get_rule(arr.as_CFTypeRef() as CFArrayRef) };
    arr.iter().map(|v| v.as_CFTypeRef() as CFDictionaryRef).collect()
}

/// Joules per unit, for the energy units IOReport uses.
pub fn joules_per(unit: &str) -> Option<f64> {
    match unit.trim() {
        "mJ" => Some(1e-3),
        "uJ" | "µJ" => Some(1e-6),
        "nJ" => Some(1e-9),
        _ => None,
    }
}

/// Which reading a channel counts towards.
pub fn classify(name: &str) -> Option<Part> {
    if name.ends_with("CPU Energy") {
        Some(Part::Cpu)
    } else if name == "GPU Energy" {
        Some(Part::Gpu)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Cpu,
    Gpu,
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PowerReading {
    pub cpu_w: Option<f32>,
    pub gpu_w: Option<f32>,
}

pub struct Power {
    sub: Subscription,
    channels: CFMutableDictionaryRef,
    prev: Option<(CFDictionaryRef, Instant)>,
}

// The subscription and dictionaries are only touched from the thread that owns `Power`.
unsafe impl Send for Power {}

impl Power {
    pub fn open() -> Result<Self, String> {
        // SAFETY: Copy/Create results are owned here and released in Drop or below; borrowed
        // items are used only while their parent lives.
        unsafe {
            let all = IOReportCopyAllChannels(0, 0);
            if all.is_null() {
                return Err("IOReport lists no channels".into());
            }
            let keep: Vec<CFType> = items(all)
                .into_iter()
                .filter(|c| string(IOReportChannelGetGroup(*c)) == GROUP)
                .map(|c| CFType::wrap_under_get_rule(c as CFTypeRef))
                .collect();
            if keep.is_empty() {
                CFRelease(all as CFTypeRef);
                return Err(format!("no \"{GROUP}\" channels"));
            }
            let filtered = CFArray::from_CFTypes(&keep);
            let desired = CFDictionaryCreateMutableCopy(ptr::null(), 0, all);
            CFDictionarySetValue(desired, CFString::new("IOReportChannels").as_CFTypeRef(), filtered.as_CFTypeRef());
            CFRelease(all as CFTypeRef);
            let mut subscribed: CFMutableDictionaryRef = ptr::null_mut();
            let sub = IOReportCreateSubscription(ptr::null(), desired, &mut subscribed, 0, ptr::null());
            CFRelease(desired as CFTypeRef);
            if sub.is_null() || subscribed.is_null() {
                return Err("IOReport subscription failed".into());
            }
            Ok(Power { sub, channels: subscribed, prev: None })
        }
    }

    /// Names, subgroups and units of the subscribed channels (for probes).
    pub fn channel_list(&self) -> Vec<(String, String, String)> {
        // SAFETY: borrowed items of our own channels dictionary.
        unsafe {
            items(self.channels)
                .into_iter()
                .map(|c| (string(IOReportChannelGetChannelName(c)), string(IOReportChannelGetSubGroup(c)), string(IOReportChannelGetUnitLabel(c))))
                .collect()
        }
    }

    /// Watts since the previous call (the first call only starts the clock and returns nulls).
    pub fn read(&mut self) -> PowerReading {
        // SAFETY: as in `open`; each sample is released once it's no longer the previous one.
        unsafe {
            let next = IOReportCreateSamples(self.sub, self.channels, ptr::null());
            if next.is_null() {
                return PowerReading::default();
            }
            let now = Instant::now();
            let Some((prev, at)) = self.prev.replace((next, now)) else { return PowerReading::default() };
            let delta = IOReportCreateSamplesDelta(prev, next, ptr::null());
            CFRelease(prev as CFTypeRef);
            if delta.is_null() {
                return PowerReading::default();
            }
            let secs = now.duration_since(at).as_secs_f64().max(1e-9);
            let (mut cpu, mut gpu) = (None::<f64>, None::<f64>);
            for c in items(delta) {
                let Some(part) = classify(&string(IOReportChannelGetChannelName(c))) else { continue };
                let Some(j) = joules_per(&string(IOReportChannelGetUnitLabel(c))) else { continue };
                let w = IOReportSimpleGetIntegerValue(c, 0) as f64 * j / secs;
                if !w.is_finite() || w < 0.0 {
                    continue;
                }
                let slot = if part == Part::Cpu { &mut cpu } else { &mut gpu };
                *slot = Some(slot.unwrap_or(0.0) + w);
            }
            CFRelease(delta as CFTypeRef);
            PowerReading { cpu_w: cpu.map(|w| w as f32), gpu_w: gpu.map(|w| w as f32) }
        }
    }
}

impl Drop for Power {
    fn drop(&mut self) {
        // SAFETY: releasing what we own.
        unsafe {
            if let Some((p, _)) = self.prev.take() {
                CFRelease(p as CFTypeRef);
            }
            CFRelease(self.channels as CFTypeRef);
            CFRelease(self.sub as CFTypeRef);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn units_and_channel_names() {
        assert_eq!(joules_per("mJ"), Some(1e-3));
        assert_eq!(joules_per("nJ "), Some(1e-9));
        assert_eq!(joules_per("W"), None);
        assert_eq!(classify("CPU Energy"), Some(Part::Cpu));
        assert_eq!(classify("DIE_0_CPU Energy"), Some(Part::Cpu));
        assert_eq!(classify("GPU Energy"), Some(Part::Gpu));
        assert_eq!(classify("GPU SRAM Energy"), None);
        // macmon's check: 1,000,000 uJ over 250.5 ms is 3.992016 W.
        let w = 1_000_000.0 * joules_per("uJ").unwrap() / 0.2505;
        assert!((w - 3.992016).abs() < 1e-6);
    }
}
