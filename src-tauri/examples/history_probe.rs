//! How much would a day of history take? Watches this Mac for `seconds` (default 50) and packs a
//! frame every 5 s the way the history store would: a full frame, then only what changed.
//! `cargo run --release --example history_probe -- [seconds]`
use std::collections::HashMap;
use std::time::Duration;
use underground_lib::collector::record::ProcessRecord;
use underground_lib::collector::{self, Output};

fn varint(mut v: u64) -> usize {
    let mut n = 1;
    while v >= 128 {
        v >>= 7;
        n += 1;
    }
    n
}

/// What replay can show: CPU to a whole percent, sizes in steps of about 2%.
fn log_step(v: Option<u64>) -> u64 {
    v.map_or(0, |v| ((v.max(1) as f64).ln() / 1.02f64.ln()).round() as u64 + 1)
}

fn shown(r: &ProcessRecord) -> [u64; 4] {
    let rate = |v: Option<u64>| if v.unwrap_or(0) < 4096 { 0 } else { log_step(v) };
    [r.cpu_percent.map_or(0, |c| c.round() as u64 + 1), log_step(r.memory_bytes), rate(r.disk_read_bytes_per_s), rate(r.disk_write_bytes_per_s)]
}

fn full(r: &ProcessRecord) -> usize {
    r.name.len() + r.exe_path.len() + 30 + shown(r).iter().map(|v| varint(*v)).sum::<usize>()
}

fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(50);
    let h = collector::spawn(|_: Output| true);
    std::thread::sleep(Duration::from_secs(4));
    let mut last: HashMap<u32, ProcessRecord> = h.read(|l| l.records.clone()).unwrap();
    let key: usize = last.values().map(full).sum();
    println!("{} processes, a full frame packs to {} KB", last.len(), key / 1024);
    let mut sizes = Vec::new();
    for _ in 0..secs / 5 {
        std::thread::sleep(Duration::from_secs(5));
        let now = h.read(|l| l.records.clone()).unwrap();
        let (mut bytes, mut changed, mut new) = (8, 0, 0);
        for r in now.values() {
            match last.get(&r.pid) {
                Some(b) if shown(b) == shown(r) => {}
                Some(b) => {
                    changed += 1;
                    bytes += varint(r.pid as u64) + 1 + shown(b).iter().zip(shown(r)).filter(|(x, y)| **x != *y).map(|(_, y)| varint(y)).sum::<usize>();
                }
                None => {
                    new += 1;
                    bytes += full(r);
                }
            }
        }
        bytes += last.keys().filter(|p| !now.contains_key(p)).map(|p| varint(*p as u64)).sum::<usize>();
        println!("  +5 s: {changed} changed, {new} new, {bytes} bytes");
        sizes.push(bytes);
        last = now;
    }
    let mean = sizes.iter().sum::<usize>() as f64 / sizes.len() as f64;
    // A full frame every 10 minutes, so a jump never has to replay more than that.
    let day = mean * 17_280.0 + key as f64 * 144.0;
    println!("mean {mean:.0} bytes a frame; 24 h at this pace: {:.0} MB, uncompressed", day / 1_048_576.0);
}
