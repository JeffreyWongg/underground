//! Temperatures and fans from the SMC (System Management Controller), Apple Silicon.
//!
//! A private interface: written to match macmon by vladkens (src/sources.rs), which PLAN.md lists
//! as the reference. Open the `AppleSMCKeysEndpoint` service under `AppleSMC`, then
//! `IOConnectCallStructMethod` selector 2 with a `KeyData` struct whose `data8` is the command:
//! 9 = key info, 8 = key by index, 5 = read bytes. Keys are four characters packed big-endian.
//! Temperatures: every key starting `Tp` / `Te` (CPU, also `Ts*` not ending in `P`) or `Tg` (GPU)
//! whose type is `flt ` (little-endian f32), averaged over readings in (10, 150] °C, as macmon does.
//! Fans: keys `F<n>Ac` (current rpm). A MacBook Air has none.
//!
//! The keys are found once at start (enumerating them all is slow); each read then only asks for
//! those. If the SMC can't be opened, temperatures and fans are `null`.

use std::collections::HashMap;
use std::ffi::{CString, c_char, c_void};
use std::mem;

type IoObject = u32;
type KernReturn = i32;

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOServiceMatching(name: *const c_char) -> *mut c_void;
    fn IOServiceGetMatchingServices(main_port: u32, matching: *mut c_void, existing: *mut IoObject) -> KernReturn;
    fn IOIteratorNext(iterator: IoObject) -> IoObject;
    fn IORegistryEntryGetName(entry: IoObject, name: *mut c_char) -> KernReturn;
    fn IOServiceOpen(service: IoObject, owning_task: u32, kind: u32, connect: *mut IoObject) -> KernReturn;
    fn IOServiceClose(connect: IoObject) -> KernReturn;
    fn IOObjectRelease(object: IoObject) -> KernReturn;
    fn IOConnectCallStructMethod(
        connection: IoObject,
        selector: u32,
        input: *const c_void,
        input_size: usize,
        output: *mut c_void,
        output_size: *mut usize,
    ) -> KernReturn;
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct KeyDataVer {
    major: u8,
    minor: u8,
    build: u8,
    reserved: u8,
    release: u16,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct PLimitData {
    version: u16,
    length: u16,
    cpu_p_limit: u32,
    gpu_p_limit: u32,
    mem_p_limit: u32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct KeyInfo {
    data_size: u32,
    data_type: u32,
    data_attributes: u8,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct KeyData {
    key: u32,
    vers: KeyDataVer,
    p_limit_data: PLimitData,
    key_info: KeyInfo,
    result: u8,
    status: u8,
    data8: u8,
    data32: u32,
    bytes: [u8; 32],
}

const CMD_KEY_INFO: u8 = 9;
const CMD_KEY_BY_INDEX: u8 = 8;
const CMD_READ_BYTES: u8 = 5;
const SELECTOR: u32 = 2;
/// "flt " as a FourCC.
const TYPE_FLT: u32 = u32::from_be_bytes(*b"flt ");

fn fourcc(s: &str) -> u32 {
    s.bytes().fold(0u32, |acc, b| (acc << 8) | b as u32)
}

fn key_name(k: u32) -> String {
    String::from_utf8_lossy(&k.to_be_bytes()).into_owned()
}

/// A key's value as a number, for the types we use: `flt ` (f32, little-endian), `fpe2`, `ui8 `,
/// `ui16`, `ui32` (big-endian), as macmon decodes them.
fn decode(data_type: u32, size: u32, b: &[u8]) -> Option<f32> {
    match (&data_type.to_be_bytes(), size) {
        (b"flt ", 4) => Some(f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
        (b"fpe2", 2) => Some((((b[0] as u32) << 6) | ((b[1] as u32) >> 2)) as f32),
        (b"ui8 ", 1) => Some(b[0] as f32),
        (b"ui16", 2) => Some(u16::from_be_bytes([b[0], b[1]]) as f32),
        (b"ui32", 4) => Some(u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f32),
        _ => None,
    }
}

/// Mean of the readings macmon trusts: above 10 °C and at most 150 °C.
pub fn average_temp(values: &[f32]) -> Option<f32> {
    let ok: Vec<f32> = values.iter().copied().filter(|v| *v > 10.0 && *v <= 150.0).collect();
    (!ok.is_empty()).then(|| ok.iter().sum::<f32>() / ok.len() as f32)
}

pub struct Smc {
    conn: IoObject,
    infos: HashMap<u32, KeyInfo>,
    cpu: Vec<u32>,
    gpu: Vec<u32>,
    fans: Vec<u32>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SmcReading {
    pub cpu_temp_c: Option<f32>,
    pub gpu_temp_c: Option<f32>,
    pub fan_rpm: Option<Vec<u32>>,
}

impl Smc {
    pub fn open() -> Result<Self, String> {
        let conn = open_keys_endpoint()?;
        let mut smc = Smc { conn, infos: HashMap::new(), cpu: Vec::new(), gpu: Vec::new(), fans: Vec::new() };
        let count = smc.read_key(fourcc("#KEY")).map(|(_, b)| u32::from_be_bytes([b[0], b[1], b[2], b[3]])).ok_or("can't count SMC keys")?;
        for i in 0..count {
            let Some(k) = smc.key_at(i) else { continue };
            let name = key_name(k);
            let is_fan = name.len() == 4 && name.starts_with('F') && name.ends_with("Ac");
            let is_cpu = name.starts_with("Tp") || name.starts_with("Te") || (name.starts_with("Ts") && !name.ends_with('P'));
            let is_gpu = name.starts_with("Tg");
            if !(is_fan || is_cpu || is_gpu) {
                continue;
            }
            let Some(v) = smc.read_value(k) else { continue };
            if is_fan {
                smc.fans.push(k);
            } else if smc.infos.get(&k).is_some_and(|i| i.data_type == TYPE_FLT && i.data_size == 4) && v.is_finite() {
                if is_cpu { smc.cpu.push(k) } else { smc.gpu.push(k) }
            }
        }
        smc.fans.sort();
        if smc.cpu.is_empty() && smc.gpu.is_empty() && smc.fans.is_empty() {
            return Err("the SMC lists no temperature or fan keys".into());
        }
        Ok(smc)
    }

    /// How many sensors were found (CPU, GPU, fans).
    pub fn sensor_counts(&self) -> (usize, usize, usize) {
        (self.cpu.len(), self.gpu.len(), self.fans.len())
    }

    pub fn read(&mut self) -> SmcReading {
        let temps = |s: &mut Self, keys: &[u32]| -> Option<f32> {
            let v: Vec<f32> = keys.iter().filter_map(|k| s.read_value(*k)).collect();
            average_temp(&v)
        };
        let (cpu, gpu, fans) = (self.cpu.clone(), self.gpu.clone(), self.fans.clone());
        // A Mac without fans (MacBook Air) gets an empty list: there's nothing to report, which
        // is not the same as macOS refusing (null).
        let fan_rpm = Some(fans.iter().filter_map(|k| self.read_value(*k)).filter(|v| (0.0..=100_000.0).contains(v)).map(|v| v as u32).collect());
        SmcReading { cpu_temp_c: temps(self, &cpu), gpu_temp_c: temps(self, &gpu), fan_rpm }
    }

    fn call(&self, input: &KeyData) -> Option<KeyData> {
        let mut out = KeyData::default();
        let mut size = mem::size_of::<KeyData>();
        // SAFETY: both buffers are KeyData-sized, as the SMC expects for selector 2.
        let r = unsafe {
            IOConnectCallStructMethod(self.conn, SELECTOR, input as *const _ as *const c_void, mem::size_of::<KeyData>(), &mut out as *mut _ as *mut c_void, &mut size)
        };
        (r == 0 && out.result == 0).then_some(out)
    }

    fn key_at(&self, index: u32) -> Option<u32> {
        self.call(&KeyData { data8: CMD_KEY_BY_INDEX, data32: index, ..Default::default() }).map(|o| o.key)
    }

    fn info(&mut self, key: u32) -> Option<KeyInfo> {
        if let Some(i) = self.infos.get(&key) {
            return Some(*i);
        }
        let i = self.call(&KeyData { key, data8: CMD_KEY_INFO, ..Default::default() })?.key_info;
        self.infos.insert(key, i);
        Some(i)
    }

    fn read_key(&mut self, key: u32) -> Option<(KeyInfo, [u8; 32])> {
        let info = self.info(key)?;
        let out = self.call(&KeyData { key, data8: CMD_READ_BYTES, key_info: info, ..Default::default() })?;
        Some((info, out.bytes))
    }

    fn read_value(&mut self, key: u32) -> Option<f32> {
        let (info, b) = self.read_key(key)?;
        decode(info.data_type, info.data_size, &b)
    }
}

impl Drop for Smc {
    fn drop(&mut self) {
        // SAFETY: closing the connection we opened.
        unsafe { IOServiceClose(self.conn) };
    }
}

fn open_keys_endpoint() -> Result<IoObject, String> {
    let name = CString::new("AppleSMC").expect("no nul");
    // SAFETY: IOServiceMatching's dictionary is consumed by IOServiceGetMatchingServices; every
    // object from the iterator is released; the name buffer is the 128 bytes io_name_t needs.
    unsafe {
        let mut iter: IoObject = 0;
        if IOServiceGetMatchingServices(0, IOServiceMatching(name.as_ptr()), &mut iter) != 0 {
            return Err("no AppleSMC service".into());
        }
        let mut conn = None;
        loop {
            let dev = IOIteratorNext(iter);
            if dev == 0 {
                break;
            }
            let mut buf = [0 as c_char; 128];
            if conn.is_none() && IORegistryEntryGetName(dev, buf.as_mut_ptr()) == 0 {
                let n = std::ffi::CStr::from_ptr(buf.as_ptr()).to_string_lossy();
                if n == "AppleSMCKeysEndpoint" {
                    let mut c: IoObject = 0;
                    #[allow(deprecated)]
                    let task = libc::mach_task_self();
                    if IOServiceOpen(dev, task, 0, &mut c) == 0 {
                        conn = Some(c);
                    }
                }
            }
            IOObjectRelease(dev);
        }
        IOObjectRelease(iter);
        conn.ok_or_else(|| "can't open AppleSMCKeysEndpoint".into())
    }
}

/// How often the SMC is read. One read of every sensor took 8-12 ms on Jeffrey's Mac (50 keys),
/// too slow for the 5 Hz tick, so it runs on its own thread.
pub const POLL: std::time::Duration = std::time::Duration::from_secs(2);

/// Reads the SMC every `POLL` on its own thread; `latest` gives the newest reading.
pub struct SmcWatcher {
    rx: std::sync::mpsc::Receiver<SmcReading>,
    latest: SmcReading,
}

impl SmcWatcher {
    pub fn start() -> Result<Self, String> {
        let mut smc = Smc::open()?;
        let first = smc.read();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::Builder::new()
            .name("smc".into())
            .spawn(move || {
                loop {
                    std::thread::sleep(POLL);
                    if tx.send(smc.read()).is_err() {
                        return; // the collector is gone
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { rx, latest: first })
    }

    pub fn latest(&mut self) -> &SmcReading {
        if let Some(r) = self.rx.try_iter().last() {
            self.latest = r;
        }
        &self.latest
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_data_is_the_80_bytes_the_smc_expects() {
        assert_eq!(mem::size_of::<KeyData>(), 80);
    }

    #[test]
    fn decodes_and_averages_like_macmon() {
        assert_eq!(fourcc("#KEY"), 0x234B_4559);
        assert_eq!(key_name(fourcc("Tp01")), "Tp01");
        assert_eq!(decode(TYPE_FLT, 4, &42.5f32.to_le_bytes()), Some(42.5));
        assert_eq!(decode(fourcc("ui16"), 2, &[0x07, 0xD0]), Some(2000.0));
        assert_eq!(decode(fourcc("fpe2"), 2, &[0x1F, 0x40]), Some(2000.0));
        assert_eq!(average_temp(&[40.0, 50.0, 0.0, 200.0, f32::NAN]), Some(45.0));
        assert_eq!(average_temp(&[5.0]), None);
    }

    #[test]
    fn reads_this_mac() {
        let mut smc = Smc::open().expect("SMC opens without admin rights");
        let (cpu, _gpu, _fans) = smc.sensor_counts();
        assert!(cpu > 0, "found CPU temperature keys");
        let r = smc.read();
        let t = r.cpu_temp_c.expect("a CPU temperature");
        assert!(t > 10.0 && t < 110.0, "{t}");
    }
}
