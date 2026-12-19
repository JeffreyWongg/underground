// Prints the collector's city events for N seconds (default 30), to check the build detector
// against real builds started by hand.
use underground_lib::collector::{Output, spawn};
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(30);
    let _h = spawn(|out| {
        if let Output::FeatureOff(f) = &out {
            println!("feature_off {f:?}");
        }
        if let Output::CityEvent(e) = out {
            println!("{}", serde_json::to_string(&e).unwrap());
        }
        true
    });
    std::thread::sleep(std::time::Duration::from_secs(secs));
}
