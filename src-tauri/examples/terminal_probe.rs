//! Prints the terminal sessions the collector sees right now: each session root and the
//! processes inside it (names only). `cargo run --example terminal_probe`
use std::collections::BTreeMap;

fn main() {
    let snap = underground_lib::collector::Collector::new().snapshot();
    let names: BTreeMap<u32, String> = snap.processes.iter().map(|p| (p.pid, p.name.clone())).collect();
    let mut houses: BTreeMap<u32, Vec<String>> = BTreeMap::new();
    for p in &snap.processes {
        if let Some(t) = p.terminal_id {
            houses.entry(t).or_default().push(format!("{} ({})", p.name, p.pid));
        }
    }
    println!("{} processes, {} terminal sessions", snap.processes.len(), houses.len());
    for (root, inside) in houses {
        println!("session {root} [{}]: {}", names.get(&root).map(String::as_str).unwrap_or("?"), inside.join(", "));
    }
}
