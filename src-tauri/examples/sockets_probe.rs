//! Lists every readable process's remote sockets, as `pid proto ip:port` lines
//! on stdout (for comparing with lsof), and timing on stderr.
use underground_lib::collector::net::sockets;

fn main() {
    let n = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    let mut pids = vec![0i32; n as usize + 64];
    let got = unsafe { libc::proc_listallpids(pids.as_mut_ptr() as *mut _, (pids.len() * 4) as i32) };
    pids.truncate(got as usize);
    let t = std::time::Instant::now();
    let (mut readable, mut total) = (0, 0);
    let mut lines = Vec::new();
    for &p in &pids {
        if let Some(s) = sockets::of_process(p as u32) {
            readable += 1;
            total += s.len();
            for c in s {
                lines.push(format!("{} {} {}", c.pid, c.protocol, std::net::SocketAddr::new(c.remote_ip, c.remote_port)));
            }
        }
    }
    let el = t.elapsed();
    lines.sort();
    lines.dedup();
    for l in &lines { println!("{l}"); }
    eprintln!("{} pids, {} readable, {} sockets ({} unique pid/remote), {:.1} ms", pids.len(), readable, total, lines.len(), el.as_secs_f64() * 1000.0);
}
