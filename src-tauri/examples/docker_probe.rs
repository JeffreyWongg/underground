// Runs the collector for N seconds (default 30) and prints its Docker events and feature_off
// with the time since start, to check container_up / container_down live.
use underground_lib::collector::{Output, spawn};
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(30);
    let start = std::time::Instant::now();
    let _h = spawn(move |out| {
        let t = start.elapsed().as_secs_f64();
        match out {
            Output::CityEvent(e) => {
                let v = serde_json::to_value(&e).unwrap();
                if v["type"].as_str().is_some_and(|t| t.starts_with("container")) {
                    println!("{t:6.2} {v}");
                }
            }
            Output::FeatureOff(f) => println!("{t:6.2} feature_off {} {}", f.feature, f.message),
            _ => {}
        }
        true
    });
    std::thread::sleep(std::time::Duration::from_secs(secs));
}
