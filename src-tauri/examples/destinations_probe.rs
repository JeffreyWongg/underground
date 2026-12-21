//! Groups this Mac's live remote sockets by destination (DB-IP Lite), with timings.
use std::collections::HashMap;
use underground_lib::collector::{geo::Geo, sockets};

fn main() {
    let t = std::time::Instant::now();
    let (geo, problems) = Geo::open();
    eprintln!("open {:.0} ms, problems {problems:?}", t.elapsed().as_secs_f64() * 1000.0);
    let n = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    let mut pids = vec![0i32; n as usize + 64];
    let got = unsafe { libc::proc_listallpids(pids.as_mut_ptr() as *mut _, (pids.len() * 4) as i32) };
    pids.truncate(got as usize);
    let socks: Vec<_> = pids.iter().filter_map(|&p| sockets::of_process(p as u32)).flatten().collect();
    let t = std::time::Instant::now();
    let mut by: HashMap<String, (Option<String>, Option<String>, usize)> = HashMap::new();
    for s in &socks {
        let d = geo.lookup(s.remote_ip);
        by.entry(d.destination_id).or_insert((d.org, d.country_code, 0)).2 += 1;
    }
    eprintln!("{} lookups in {:.2} ms", socks.len(), t.elapsed().as_secs_f64() * 1000.0);
    let mut v: Vec<_> = by.into_iter().collect();
    v.sort_by_key(|e| std::cmp::Reverse(e.1.2));
    for (id, (org, cc, n)) in v { println!("{n:3} {id:10} {:3} {}", cc.unwrap_or_default(), org.unwrap_or_default()); }
}
