use std::time::{Duration, Instant};
use underground_lib::collector::{self, Output};
fn main() {
    let port: u16 = std::env::args().nth(1).unwrap().parse().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let _h = collector::spawn(move |o| tx.send(o).is_ok());
    let end = Instant::now() + Duration::from_secs(14);
    while Instant::now() < end {
        if let Ok(Output::Connections(c)) = rx.recv_timeout(Duration::from_secs(1)) {
            for x in c.connections.iter().filter(|x| x.remote_port == port) {
                println!("pid {} -> {}:{} {} {:?} B/s", x.pid, x.remote_ip, x.remote_port, x.destination_id, x.bytes_per_s.map(|b| (b / 1e4).round() / 1e2));
            }
        }
    }
}
