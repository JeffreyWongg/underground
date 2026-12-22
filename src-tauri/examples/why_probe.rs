//! Prints why chains for a few real processes on this Mac: the busiest, the biggest app, and
//! this probe itself. `cargo run --example why_probe`
use std::time::Duration;
use underground_lib::collector::{self, Output};
use underground_lib::guide::why::{self, Target};

fn main() {
    let h = collector::spawn(|_: Output| true);
    std::thread::sleep(Duration::from_secs(4));
    let now = collector::now_ms();
    let picks = h
        .read(|l| {
            let mut v: Vec<_> = l.records.values().collect();
            v.sort_by(|a, b| b.cpu_percent.unwrap_or(0.0).total_cmp(&a.cpu_percent.unwrap_or(0.0)));
            let busiest = v.first().map(|r| r.pid);
            v.sort_by_key(|r| std::cmp::Reverse(r.memory_bytes.unwrap_or(0)));
            let biggest = v.first().map(|r| r.pid);
            let helper = v.iter().find(|r| r.name.contains("Helper") && r.ppid > 1).map(|r| r.pid);
            vec![busiest, biggest, helper, Some(std::process::id())]
        })
        .unwrap();
    for pid in picks.into_iter().flatten() {
        println!("--- pid {pid}");
        for s in h.read(|l| why::chain(l, &Target::Building(pid), now)).unwrap() {
            println!("  [{} {:?}] {}", s.target, s.id, s.text);
        }
    }
}
