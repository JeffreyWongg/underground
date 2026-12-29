// Opens the SMC, prints the sensors found and a reading every 2 s for N seconds (default 20),
// and how long opening and one read take.
use underground_lib::collector::sensors::smc::Smc;
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(20);
    let t = std::time::Instant::now();
    let mut smc = Smc::open().expect("smc");
    println!("open + find keys: {:.0} ms; sensors (cpu, gpu, fans): {:?}", t.elapsed().as_secs_f64() * 1000.0, smc.sensor_counts());
    let start = std::time::Instant::now();
    while start.elapsed().as_secs() < secs {
        let t = std::time::Instant::now();
        let r = smc.read();
        println!("{:5.1} s  cpu {:?} °C  gpu {:?} °C  fans {:?}  (read {:.2} ms)", start.elapsed().as_secs_f64(), r.cpu_temp_c.map(|v| (v * 10.0).round() / 10.0), r.gpu_temp_c.map(|v| (v * 10.0).round() / 10.0), r.fan_rpm, t.elapsed().as_secs_f64() * 1000.0);
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
}
