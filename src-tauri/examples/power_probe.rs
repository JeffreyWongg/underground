// Lists the IOReport "Energy Model" channels, then prints CPU and GPU watts every second for N
// seconds (default 20).
use underground_lib::collector::sensors::power::Power;
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(20);
    let mut p = Power::open().expect("ioreport");
    for (name, sub, unit) in p.channel_list() { println!("  {name:30} {sub:20} {unit}"); }
    p.read();
    let start = std::time::Instant::now();
    while start.elapsed().as_secs() < secs {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let t = std::time::Instant::now();
        let r = p.read();
        println!("{:5.1} s  cpu {:?} W  gpu {:?} W  (read {:.2} ms)", start.elapsed().as_secs_f64(), r.cpu_w.map(|w| (w * 100.0).round() / 100.0), r.gpu_w.map(|w| (w * 100.0).round() / 100.0), t.elapsed().as_secs_f64() * 1000.0);
    }
}
