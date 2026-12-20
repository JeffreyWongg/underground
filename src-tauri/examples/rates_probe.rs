// Records every process's CPU, memory and disk rates for N seconds (default 180) as CSV on stdout
// (t_s,pid,cpu,mem,read,write), to tune the spike and disk thresholds on real data. No names.
use underground_lib::collector::{Output, spawn};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
fn main() {
    let secs: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(180);
    let state: Arc<Mutex<HashMap<u32, [f64; 4]>>> = Arc::default();
    let s2 = state.clone();
    let start = std::time::Instant::now();
    println!("t_s,pid,cpu,mem,read,write");
    let _h = spawn(move |out| {
        let mut st = s2.lock().unwrap();
        match out {
            Output::Snapshot(s) => {
                st.clear();
                for p in s.processes {
                    st.insert(p.pid, [p.cpu_percent.map(f64::from).unwrap_or(-1.0), p.memory_bytes.map(|v| v as f64).unwrap_or(-1.0),
                        p.disk_read_bytes_per_s.map(|v| v as f64).unwrap_or(-1.0), p.disk_write_bytes_per_s.map(|v| v as f64).unwrap_or(-1.0)]);
                }
            }
            Output::Delta(d) => {
                for pid in d.exited { st.remove(&pid); }
                for p in d.spawned {
                    st.insert(p.pid, [p.cpu_percent.map(f64::from).unwrap_or(-1.0), p.memory_bytes.map(|v| v as f64).unwrap_or(-1.0),
                        p.disk_read_bytes_per_s.map(|v| v as f64).unwrap_or(-1.0), p.disk_write_bytes_per_s.map(|v| v as f64).unwrap_or(-1.0)]);
                }
                for u in d.updated {
                    if let Some(e) = st.get_mut(&u.pid) {
                        if let Some(v) = u.cpu_percent { e[0] = v.map(f64::from).unwrap_or(-1.0); }
                        if let Some(v) = u.memory_bytes { e[1] = v.map(|v| v as f64).unwrap_or(-1.0); }
                        if let Some(v) = u.disk_read_bytes_per_s { e[2] = v.map(|v| v as f64).unwrap_or(-1.0); }
                        if let Some(v) = u.disk_write_bytes_per_s { e[3] = v.map(|v| v as f64).unwrap_or(-1.0); }
                    }
                }
                let t = start.elapsed().as_secs_f64();
                for (pid, e) in st.iter() {
                    if e[0] > 0.0 || e[2] > 0.0 || e[3] > 0.0 || e[1] > 5e8 {
                        println!("{t:.1},{pid},{},{},{},{}", e[0], e[1], e[2], e[3]);
                    }
                }
            }
            _ => {}
        }
        true
    });
    std::thread::sleep(std::time::Duration::from_secs(secs));
}
