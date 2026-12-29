// Prints, once a second for N seconds (default 15), the bytes/s in and out that nettop reports
// for one pid (argument 2; 0 = the busiest process), to check the traffic reader against a known rate.
use underground_lib::collector::net::traffic::TrafficReader;
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(15);
    let pid: u32 = std::env::args().nth(2).and_then(|s| s.parse().ok()).unwrap_or(0);
    let r = TrafficReader::start().expect("nettop");
    let start = std::time::Instant::now();
    while start.elapsed().as_secs() < secs {
        let Some(s) = r.next(std::time::Duration::from_secs(5)) else { continue };
        let p = if pid != 0 { pid } else { s.processes.iter().max_by_key(|(_, (i, o))| i + o).map(|(p, _)| *p).unwrap_or(0) };
        if let Some((i, o)) = s.rate(p) {
            println!("{:5.1} s  pid {p}  in {:.2} MB/s  out {:.2} MB/s  (block {:.2} s, {} processes, {} sockets)",
                start.elapsed().as_secs_f64(), i / 1048576.0, o / 1048576.0, s.secs, s.processes.len(), s.connections.len());
        }
    }
}
