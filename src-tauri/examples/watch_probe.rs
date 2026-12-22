//! Sets three watches on the live collector and makes them happen: a busy loop (CPU, right now and
//! averaged over 10 s) and a paced 5 MB/s upload over loopback (more than 20 MB in a minute).
//! Prints when each fires and its notice. `cargo run --example watch_probe`
use std::io::{Read, Write};
use std::time::{Duration, Instant};
use underground_lib::collector::{self, Output, watches::Rule};
use underground_lib::guide::notices::Notices;

fn main() {
    let (tx, rx) = std::sync::mpsc::channel();
    let h = collector::spawn(move |o| if let Output::WatchFired(f) = o { tx.send(f).is_ok() } else { true });
    std::thread::sleep(Duration::from_secs(5)); // nettop's first samples
    let rule = |s: &str| serde_json::from_str::<Rule>(s).unwrap();
    let me = std::process::id();
    let mut hog = std::process::Command::new("/usr/bin/yes").stdout(std::process::Stdio::null()).spawn().expect("start yes");
    let t0 = Instant::now();
    {
        let mut w = h.watches();
        w.create("CPU now", rule(&format!(r#"{{"metric":"cpu_percent","value":80,"scope":{{"pid":{}}}}}"#, hog.id())), 900).unwrap();
        w.create("CPU over 10 s", rule(&format!(r#"{{"metric":"cpu_percent","value":80,"window_s":10,"scope":{{"pid":{}}}}}"#, hog.id())), 900).unwrap();
        w.create("Upload", rule(&format!(r#"{{"metric":"upload_bytes_total","value":20971520,"window_s":60,"scope":{{"pid":{me}}}}}"#)), 900).unwrap();
    }
    let sink = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = sink.local_addr().unwrap();
    std::thread::spawn(move || {
        let (mut s, _) = sink.accept().unwrap();
        let mut b = vec![0; 1 << 16];
        while s.read(&mut b).is_ok_and(|n| n > 0) {}
    });
    std::thread::spawn(move || {
        let mut s = std::net::TcpStream::connect(addr).unwrap();
        let chunk = vec![0; 512 * 1024];
        for i in 0..200u32 {
            s.write_all(&chunk).unwrap();
            std::thread::sleep((t0 + Duration::from_millis(100) * (i + 1)).saturating_duration_since(Instant::now()));
        }
    });
    let mut notices = Notices::default();
    notices.set_enabled(true);
    while let Ok(f) = rx.recv_timeout(Duration::from_secs(20).saturating_sub(t0.elapsed())) {
        let n = h.read(|l| notices.on_watch(&f, l)).flatten().unwrap();
        println!("{:5.1} s  {:14} value {:?}  \"{}\"", t0.elapsed().as_secs_f64(), f.watch.label, f.matched.value, n.text);
    }
    let _ = hog.kill();
    let _ = hog.wait();
}
