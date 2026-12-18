//! Proof run for collector v1: `cargo run --release --example collector_probe`.
//! Prints process counts, time per tick, delta sizes and district totals. No names or paths
//! are printed except for a handful of the user's own top processes by CPU.

use std::collections::HashMap;
use std::time::Instant;

use underground_lib::collector::{Collector, TICK};

fn main() {
    let mut c = Collector::new();
    std::thread::sleep(TICK);
    let t = Instant::now();
    let snap = c.snapshot();
    let snap_ms = t.elapsed().as_secs_f64() * 1000.0;
    let restricted = snap.processes.iter().filter(|p| p.restricted).count();
    let mut by_district: HashMap<String, usize> = HashMap::new();
    for p in &snap.processes {
        *by_district.entry(serde_json::to_value(p.district).unwrap().as_str().unwrap().to_string()).or_default() += 1;
    }
    let ps = std::process::Command::new("sh").arg("-c").arg("ps -A | tail -n +2 | wc -l").output().unwrap();
    println!("snapshot: {} processes ({} restricted) in {:.1} ms; ps -A says {}", snap.processes.len(), restricted, snap_ms, String::from_utf8_lossy(&ps.stdout).trim());
    let mut d: Vec<_> = by_district.into_iter().collect();
    d.sort();
    println!("districts: {d:?}");
    println!("snapshot JSON: {} KB", serde_json::to_vec(&snap).unwrap().len() / 1024);

    let cpu0 = cpu_time_s();
    let wall0 = Instant::now();
    let mut times = vec![];
    let (mut spawned, mut exited, mut updated, mut bytes, mut sent) = (0, 0, 0, 0, 0);
    let n = 50;
    for _ in 0..n {
        std::thread::sleep(TICK);
        let t = Instant::now();
        let delta = c.tick();
        times.push(t.elapsed().as_secs_f64() * 1000.0);
        let Some(delta) = delta else { continue };
        sent += 1;
        spawned += delta.spawned.len();
        exited += delta.exited.len();
        updated += delta.updated.len();
        bytes += serde_json::to_vec(&delta).unwrap().len();
    }
    let cpu_share = (cpu_time_s() - cpu0) / wall0.elapsed().as_secs_f64() * 100.0;
    println!("collector CPU over {n} ticks: {cpu_share:.1}% of one core");
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "{n} ticks ({sent} sent a delta): median {:.1} ms, p95 {:.1} ms, max {:.1} ms per tick; per tick avg {:.1} updated, {:.2} spawned, {:.2} exited, {:.1} KB",
        times[n / 2], times[n * 95 / 100], times[n - 1],
        updated as f64 / n as f64, spawned as f64 / n as f64, exited as f64 / n as f64, bytes as f64 / n as f64 / 1024.0
    );

    let mut top = snap.processes.clone();
    top.retain(|p| !p.restricted);
    top.sort_by_key(|p| std::cmp::Reverse(p.memory_bytes));
    println!("sample (top 5 by memory):");
    for p in top.iter().take(5) {
        println!("  {}", serde_json::to_string(p).unwrap());
    }
}

/// User + system CPU seconds this process has used (getrusage, RUSAGE_SELF).
fn cpu_time_s() -> f64 {
    // SAFETY: getrusage writes into the struct we pass; RUSAGE_SELF is always valid.
    let mut ru: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut ru) };
    let t = |tv: libc::timeval| tv.tv_sec as f64 + tv.tv_usec as f64 / 1e6;
    t(ru.ru_utime) + t(ru.ru_stime)
}
