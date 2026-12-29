//! Network traffic (PLAN.md Part 1, "Traffic"): v1 runs macOS's `nettop` and parses its output.
//!
//! `nettop -n -x -L 1 -J bytes_in,bytes_out` prints one CSV block and exits: a header line
//! `,bytes_in,bytes_out,`, then each process as `name.pid,in,out,` followed by its sockets as
//! `tcp4 10.0.0.2:64132<->17.57.147.5:5223,in,out,`, all running totals. IPv6 endpoints are
//! `addr.port` (with `%iface` on link-local addresses); `*` means no address or port. Checked on
//! Jeffrey's Mac (macOS 26.5). Only names, pids, addresses and byte counts are read.
//!
//! We run it once every `POLL` and take the difference between runs. Measured on Jeffrey's Mac:
//! one run costs about 17 ms of CPU (30 runs: 0.43 s user + 0.08 s system), so every 2 s is under
//! 1% of a core. Left running with `-L 0` (any `-s` interval) nettop itself used 1.4 cores, so we
//! never run it that way.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::net::IpAddr;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// How often nettop runs.
pub const POLL: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, PartialEq)]
pub struct Conn {
    pub pid: u32,
    /// The local end as nettop wrote it; with the pid and remote end it tells sockets apart.
    pub local: String,
    /// "tcp" or "udp".
    pub protocol: &'static str,
    pub remote_ip: Option<IpAddr>,
    pub remote_port: Option<u16>,
    pub bytes_in: u64,
    pub bytes_out: u64,
}

/// One `nettop` block: bytes per process and per socket over `secs`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sample {
    pub secs: f64,
    /// pid -> (bytes in, bytes out)
    pub processes: HashMap<u32, (u64, u64)>,
    pub connections: Vec<Conn>,
}

impl Sample {
    /// Bytes per second in and out for a process.
    pub fn rate(&self, pid: u32) -> Option<(f64, f64)> {
        let (i, o) = self.processes.get(&pid)?;
        (self.secs > 0.0).then(|| (*i as f64 / self.secs, *o as f64 / self.secs))
    }
}

const HEADER: &str = ",bytes_in,bytes_out,";

/// Parses one endpoint: `1.2.3.4:443`, `::1.8021`, `fe80::1%en0.548`, `*:*`, `*.*`.
fn endpoint(s: &str, v6: bool) -> (Option<IpAddr>, Option<u16>) {
    let split = if v6 { s.rsplit_once('.') } else { s.rsplit_once(':') };
    let Some((addr, port)) = split else { return (None, None) };
    let addr = addr.split('%').next().unwrap_or("");
    (addr.parse().ok(), port.parse().ok())
}

/// Parses the lines of one block (without its header) into a sample.
pub fn parse_block(lines: &[String], secs: f64) -> Sample {
    let mut s = Sample { secs, ..Default::default() };
    let mut pid: Option<u32> = None;
    for line in lines {
        let mut cols = line.rsplitn(4, ',');
        // Lines end with a comma: "", out, in, label.
        let (_, out, inn, label) = (cols.next(), cols.next(), cols.next(), cols.next());
        let (Some(out), Some(inn), Some(label)) = (out, inn, label) else { continue };
        let num = |v: &str| v.trim().parse::<u64>().unwrap_or(0);
        let proto = ["tcp4 ", "tcp6 ", "udp4 ", "udp6 "].into_iter().find(|p| label.starts_with(p));
        match proto {
            Some(p) => {
                let Some(owner) = pid else { continue };
                let v6 = p.ends_with("6 ");
                let Some((local, remote)) = label[p.len()..].split_once("<->") else { continue };
                let (remote_ip, remote_port) = endpoint(remote, v6);
                s.connections.push(Conn {
                    pid: owner,
                    local: local.to_string(),
                    protocol: if p.starts_with("tcp") { "tcp" } else { "udp" },
                    remote_ip,
                    remote_port,
                    bytes_in: num(inn),
                    bytes_out: num(out),
                });
            }
            None => {
                // "name.pid": the name may itself contain dots.
                pid = label.rsplit_once('.').and_then(|(_, p)| p.parse().ok());
                if let Some(p) = pid {
                    let e = s.processes.entry(p).or_insert((0, 0));
                    e.0 += num(inn);
                    e.1 += num(out);
                }
            }
        }
    }
    s
}

/// What changed between two runs (running totals), over `secs`. A process or socket whose totals
/// went down is a new one with a reused pid: it counts from zero. Sockets seen for the first time
/// count from zero too (their totals may cover a long life).
pub fn diff(prev: &Sample, now: &Sample, secs: f64) -> Sample {
    let mut out = Sample { secs, ..Default::default() };
    for (pid, (i, o)) in &now.processes {
        let (pi, po) = prev.processes.get(pid).copied().unwrap_or((*i, *o));
        let d = if *i >= pi && *o >= po { (i - pi, o - po) } else { (0, 0) };
        out.processes.insert(*pid, d);
    }
    let key = |c: &Conn| (c.pid, c.protocol, c.local.clone(), c.remote_ip, c.remote_port);
    let before: HashMap<_, (u64, u64)> = prev.connections.iter().map(|c| (key(c), (c.bytes_in, c.bytes_out))).collect();
    for c in &now.connections {
        let (pi, po) = before.get(&key(c)).copied().unwrap_or((c.bytes_in, c.bytes_out));
        let (bi, bo) = if c.bytes_in >= pi && c.bytes_out >= po { (c.bytes_in - pi, c.bytes_out - po) } else { (0, 0) };
        out.connections.push(Conn { bytes_in: bi, bytes_out: bo, ..c.clone() });
    }
    out
}

/// Runs nettop once and parses its block of running totals.
pub fn read_once() -> Result<Sample, String> {
    let out = Command::new("/usr/bin/nettop")
        .args(["-n", "-x", "-L", "1", "-J", "bytes_in,bytes_out"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("can't run nettop ({e})"))?;
    if !out.status.success() {
        return Err(format!("nettop failed ({})", out.status));
    }
    let lines: Vec<String> = BufReader::new(&out.stdout[..]).lines().map_while(Result::ok).filter(|l| l != HEADER).collect();
    Ok(parse_block(&lines, 0.0))
}

/// Runs nettop every `POLL` on its own thread and hands over the traffic since the run before.
pub struct TrafficReader {
    rx: mpsc::Receiver<Sample>,
}

impl TrafficReader {
    /// Fails if nettop can't run at all (checked once, up front).
    pub fn start() -> Result<Self, String> {
        let first = read_once()?;
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("nettop".into())
            .spawn(move || {
                let mut prev = first;
                let mut at = Instant::now();
                loop {
                    std::thread::sleep(POLL.saturating_sub(at.elapsed()));
                    let Ok(now) = read_once() else { continue };
                    let t = Instant::now();
                    if tx.send(diff(&prev, &now, t.duration_since(at).as_secs_f64())).is_err() {
                        return; // the collector is gone
                    }
                    prev = now;
                    at = t;
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { rx })
    }

    /// The newest sample since the last call, if any.
    pub fn poll(&self) -> Option<Sample> {
        self.rx.try_iter().last()
    }

    /// Waits for the next sample (for probes and tests).
    pub fn next(&self, timeout: Duration) -> Option<Sample> {
        self.rx.recv_timeout(timeout).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A recorded block from Jeffrey's Mac, with addresses swapped for documentation ranges
    // (192.0.2.x, 198.51.100.x, 2001:db8::) and app names made generic.
    const BLOCK: &str = "launchd.1,0,0,
tcp4 127.0.0.1:8021<->*:*,,,
tcp6 ::1.8021<->*.*,,,
syslogd.403,0,33318,
udp4 *:53031<->*:*,0,33318,
apsd.409,481442,608931,
tcp4 192.0.2.13:64132<->198.51.100.5:5223,481442,608931,
Some App Helper (Renderer).52011,9000,1200,
tcp4 192.0.2.13:60001<->198.51.100.9:443,8000,1000,
udp6 2001:db8::5.61000<->2001:db8::99.443,1000,200,
com.apple.geod.60307,8114,3151,
rapportd.512,270057,156639,
tcp6 fe80::184f:5bb7:6a37:62ac%en0.64166<->fe80::d2:4177:d978:8345%en0.54418,270057,156639,";

    fn block() -> Vec<String> {
        BLOCK.lines().map(str::to_string).collect()
    }

    #[test]
    fn processes_by_pid_even_with_dots_and_spaces_in_names() {
        let s = parse_block(&block(), 1.0);
        assert_eq!(s.processes[&409], (481442, 608931));
        assert_eq!(s.processes[&60307], (8114, 3151), "com.apple.geod");
        assert_eq!(s.processes[&52011], (9000, 1200), "name with spaces and parentheses");
        assert_eq!(s.processes[&1], (0, 0));
        assert_eq!(s.rate(409), Some((481442.0, 608931.0)));
    }

    #[test]
    fn sockets_belong_to_the_process_above_them() {
        let s = parse_block(&block(), 2.0);
        let c: Vec<&Conn> = s.connections.iter().filter(|c| c.pid == 52011).collect();
        assert_eq!(c.len(), 2);
        assert_eq!(c[0].remote_ip, Some("198.51.100.9".parse().unwrap()));
        assert_eq!(c[0].remote_port, Some(443));
        assert_eq!(c[0].protocol, "tcp");
        assert_eq!(c[1].remote_ip, Some("2001:db8::99".parse().unwrap()));
        assert_eq!(c[1].protocol, "udp");
        let ll = s.connections.iter().find(|c| c.pid == 512).unwrap();
        assert_eq!(ll.remote_ip, Some("fe80::d2:4177:d978:8345".parse().unwrap()), "link-local, %en0 dropped");
        assert_eq!(ll.remote_port, Some(54418));
        let listen = s.connections.iter().find(|c| c.pid == 1).unwrap();
        assert_eq!((listen.remote_ip, listen.remote_port, listen.bytes_in), (None, None, 0), "listening socket, empty counts");
        assert_eq!(s.rate(52011), Some((4500.0, 600.0)));
    }

    #[test]
    fn junk_lines_are_skipped() {
        let lines: Vec<String> = ["", "garbage", "tcp4 1.2.3.4:1<->5.6.7.8:2,1,1,", "x.notapid,5,5,"].iter().map(|s| s.to_string()).collect();
        let s = parse_block(&lines, 1.0);
        assert!(s.processes.is_empty());
        assert!(s.connections.is_empty(), "a socket before any process has no owner");
    }

    #[test]
    fn differences_between_runs() {
        let prev = parse_block(&block(), 0.0);
        let mut later = block();
        later[5] = "apsd.409,491442,608931,".into(); // +10,000 in
        later[6] = "tcp4 192.0.2.13:64132<->198.51.100.5:5223,491442,608931,".into();
        later[7] = "Some App Helper (Renderer).52011,100,100,".into(); // pid reused: totals went down
        let d = diff(&prev, &parse_block(&later, 0.0), 2.0);
        assert_eq!(d.rate(409), Some((5000.0, 0.0)));
        assert_eq!(d.processes[&52011], (0, 0));
        assert_eq!(d.processes[&403], (0, 0), "no change");
        let c = d.connections.iter().find(|c| c.pid == 409).unwrap();
        assert_eq!((c.bytes_in, c.bytes_out), (10_000, 0));
        let fresh = diff(&Sample::default(), &prev, 2.0);
        assert!(fresh.connections.iter().all(|c| c.bytes_in == 0 && c.bytes_out == 0), "first sighting counts from zero");
    }

    #[test]
    fn reads_live_nettop() {
        let r = TrafficReader::start().expect("nettop runs");
        let s = r.next(Duration::from_secs(6)).expect("a sample within 6 s");
        assert!(s.processes.len() > 5, "{} processes", s.processes.len());
        assert!(s.secs > 1.5 && s.secs < 4.0, "{}", s.secs);
    }
}
