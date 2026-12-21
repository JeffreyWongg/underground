//! Runs the collector for 12 s and summarises its `connections` events.
use std::time::{Duration, Instant};
use underground_lib::collector::{self, Output};

fn main() {
    let (tx, rx) = std::sync::mpsc::channel();
    let _h = collector::spawn(move |o| tx.send(o).is_ok());
    let end = Instant::now() + Duration::from_secs(12);
    while Instant::now() < end {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Output::FeatureOff(f)) => println!("feature_off {} {}", f.feature, f.message),
            Ok(Output::Connections(c)) => {
                let known = c.connections.iter().filter(|c| c.bytes_per_s.is_some()).count();
                let moving = c.connections.iter().filter(|c| c.bytes_per_s.unwrap_or(0.0) > 0.0).count();
                let total: f64 = c.connections.iter().filter_map(|c| c.bytes_per_s).sum();
                let pids: std::collections::HashSet<u32> = c.connections.iter().map(|c| c.pid).collect();
                let json = serde_json::to_string(&c).unwrap().len();
                println!("connections: {} sockets from {} processes, {} destinations, traffic known {} moving {} total {:.0} B/s, {} B json",
                    c.connections.len(), pids.len(), c.destinations.len(), known, moving, total, json);
            }
            _ => {}
        }
    }
}
