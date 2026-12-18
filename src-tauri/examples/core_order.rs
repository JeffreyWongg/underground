// Which core numbers are efficiency cores? Load 4 busy loops at background priority (taskpolicy -b,
// which macOS keeps on efficiency cores), then 4 at normal priority, and print per-core load.
use std::process::{Command, Stdio};
use underground_lib::collector::cores::CoreReader;
fn run(bg: bool) {
    let kids: Vec<_> = (0..4).map(|_| {
        let mut c = if bg { let mut c = Command::new("taskpolicy"); c.args(["-b", "sh", "-c", "while :; do :; done"]); c } else { let mut c = Command::new("sh"); c.args(["-c", "while :; do :; done"]); c };
        c.stdout(Stdio::null()).spawn().unwrap()
    }).collect();
    std::thread::sleep(std::time::Duration::from_millis(800));
    let mut r = CoreReader::new();
    std::thread::sleep(std::time::Duration::from_secs(2));
    let loads = r.read().unwrap();
    println!("{}: {}", if bg { "background" } else { "normal    " }, loads.iter().enumerate().map(|(i, c)| format!("{i}:{:?}={:.0}%", c.kind, c.percent)).collect::<Vec<_>>().join("  "));
    for mut k in kids { let _ = k.kill(); let _ = k.wait(); }
}
fn main() { run(true); std::thread::sleep(std::time::Duration::from_secs(1)); run(false); }
