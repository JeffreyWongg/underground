// Prints one vitals reading and how long 50 readings take, to compare with pmset, df and
// Activity Monitor.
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
}
