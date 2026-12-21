// Prints one vitals reading and how long 50 readings take, to compare with pmset, df and
// Activity Monitor, then the collector's first `vitals` event as the frontend gets it.
use underground_lib::collector::vitals;
fn main() {
    let r = vitals::read();
    let gb = |b: Option<u64>| b.map(|b| format!("{:.2} GB", b as f64 / 1073741824.0)).unwrap_or("null".into());
    println!("memory used {}  pressure {:?}", gb(r.memory_used_bytes), r.memory_pressure.map(|p| p.as_str()));
    println!("disk free {} of {}", gb(r.disk_free_bytes), gb(r.disk_total_bytes));
    println!("battery {:?}% on charger {:?}", r.battery_percent, r.on_charger);
    let t = std::time::Instant::now();
    for _ in 0..50 { std::hint::black_box(vitals::read()); }
    println!("read: {:.2} ms each", t.elapsed().as_secs_f64() * 1000.0 / 50.0);
    let (tx, rx) = std::sync::mpsc::channel();
    let _h = underground_lib::collector::spawn(move |out| {
        if let underground_lib::collector::Output::Vitals(v) = out { let _ = tx.send(serde_json::to_string(&v).unwrap()); }
        true
    });
    println!("vitals event: {}", rx.recv_timeout(std::time::Duration::from_secs(10)).expect("vitals"));
}
