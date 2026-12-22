//! Prints this Mac's destinations with their bearing from the home city.
use std::time::{Duration, Instant};
use underground_lib::collector::{self, Output};
fn main() {
    let (tx, rx) = std::sync::mpsc::channel();
    let _h = collector::spawn(move |o| tx.send(o).is_ok());
    let end = Instant::now() + Duration::from_secs(4);
    while Instant::now() < end {
        if let Ok(Output::Connections(c)) = rx.recv_timeout(Duration::from_secs(1)) {
            for d in &c.destinations {
                println!("{:10} {:3} {:>6} {}", d.destination_id, d.country_code.clone().unwrap_or_default(), d.bearing_deg.map(|b| format!("{b:.0}")).unwrap_or("-".into()), d.org.clone().unwrap_or_default());
            }
            return;
        }
    }
}
