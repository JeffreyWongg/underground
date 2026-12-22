//! Runs the collector for 25 s with a real busy loop and prints every city event, the notice it
//! would get on its own, the one the rate limit lets through, and its why chain.
//! `cargo run --release --example notice_probe`
use std::time::{Duration, Instant};
use underground_lib::collector::{self, Output, record::EventKind};
use underground_lib::guide::{notices::Notices, why};

fn main() {
    let (tx, rx) = std::sync::mpsc::channel();
    let h = collector::spawn(move |o| if let Output::CityEvent(e) = o { tx.send(e).is_ok() } else { true });
    std::thread::sleep(Duration::from_secs(2));
    let mut hog = std::process::Command::new("/usr/bin/yes").stdout(std::process::Stdio::null()).spawn().expect("start yes");
    let mut limited = Notices::default();
    limited.set_enabled(true);
    let end = Instant::now() + Duration::from_secs(23);
    while let Ok(e) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
        if matches!(e.kind, EventKind::ContainerUp { .. }) {
            continue;
        }
        let mut alone = Notices::default();
        alone.set_enabled(true);
        println!("{} {:?}", e.event_id, e.kind);
        println!("  alone:   {:?}", h.read(|l| alone.on_event(&e, l)).flatten().map(|n| (n.text, n.focus)));
        println!("  limited: {:?}", h.read(|l| limited.on_event(&e, l)).flatten().map(|n| n.text));
        for s in h.read(|l| why::chain(l, &why::Target::Event(e.event_id.clone()), collector::now_ms())).unwrap() {
            println!("  why: {}", s.text);
        }
    }
    let cpu = h.read(|l| l.records.get(&hog.id()).map(|r| (r.name.clone(), r.cpu_percent))).flatten();
    println!("busy loop at the end: {cpu:?}");
    let _ = hog.kill();
    let _ = hog.wait();
}
