//! Records this Mac's history into a temporary folder for `seconds` (default 50), then reports
//! what it cost and how long jumping back takes. `cargo run --release --example history_probe`
use std::time::{Duration, Instant};

use underground_lib::collector::{self, Output, history};

fn cpu_s() -> f64 {
    // SAFETY: getrusage fills the struct it's given.
    let u = unsafe {
        let mut u: libc::rusage = std::mem::zeroed();
        libc::getrusage(libc::RUSAGE_SELF, &mut u);
        u
    };
    let s = |t: libc::timeval| t.tv_sec as f64 + t.tv_usec as f64 / 1e6;
    s(u.ru_utime) + s(u.ru_stime)
}

fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(50);
    let half = Duration::from_secs(secs / 2);
    let dir = std::env::temp_dir().join(format!("underground-history-probe-{}", std::process::id()));
    let c = collector::spawn(|_: Output| true);
    std::thread::sleep(Duration::from_secs(5));
    let core = |from: f64, t: Instant| (cpu_s() - from) / t.elapsed().as_secs_f64() * 100.0;

    let (a, t) = (cpu_s(), Instant::now());
    std::thread::sleep(half);
    let without = core(a, t);

    let h = history::start(c.clone(), Ok(dir.clone()), |f| println!("{}", f.message));
    std::thread::sleep(Duration::from_secs(1));
    let first = history::bytes_on_disk(&dir);
    let (a, t) = (cpu_s(), Instant::now());
    std::thread::sleep(half);
    let with = core(a, t);
    let grown = (history::bytes_on_disk(&dir) - first) as f64 / t.elapsed().as_secs_f64();
    println!("collector alone {without:.1}% of a core, with history {with:.1}%");
    println!("a file starts at {} KB and grows {grown:.0} B/s: 24 h at this pace is {:.0} MB", first / 1024, (first as f64 * 144.0 + grown * 86_400.0) / 1_048_576.0);

    let r = h.range();
    let (from, to) = (r.from_unix_ms.unwrap(), r.to_unix_ms.unwrap());
    let t = Instant::now();
    let f = h.frame((from + to) / 2).unwrap();
    println!("jump to a moment: {:.0} ms, {} processes, {} KB as JSON", t.elapsed().as_secs_f64() * 1e3, f.processes.len(), serde_json::to_vec(&f).unwrap().len() / 1024);
    let t = Instant::now();
    let n = h.frames(from, to, 60).len();
    println!("{n} moments: {:.0} ms", t.elapsed().as_secs_f64() * 1e3);
    // What it says now against what the collector holds now.
    let now = h.frame(u64::MAX).unwrap();
    let (same, all) = c.read(|l| (now.processes.iter().filter(|p| l.records.get(&p.pid).is_some_and(|r| r.name == p.name)).count(), l.records.len())).unwrap();
    println!("now: {} of {all} processes match", same);
    let _ = std::fs::remove_dir_all(&dir);
}
