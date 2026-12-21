//! Which remote addresses each process is talking to, from `proc_pidfdinfo`
//! (PROC_PIDFDSOCKETINFO), the same call `lsof -i` uses.
//!
//! `libc` has no `socket_fdinfo`, so the reply is read as bytes at offsets
//! measured from the SDK's `sys/proc_info.h` with a C program (offsetof /
//! sizeof on macOS 26, arm64); the test `layout_matches_sdk` pins them.
//! macOS only answers for our own user's processes without admin rights;
//! for the rest the list is `None`.

use std::ffi::c_void;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use libc::c_int;

const PROC_PIDFDSOCKETINFO: c_int = 3;
/// sizeof(struct socket_fdinfo)
const SOCKET_FDINFO_SIZE: usize = 792;
/// offsetof(struct socket_fdinfo, psi)
const PSI: usize = 24;
/// Offsets inside struct socket_info.
const SOI_KIND: usize = 232;
const SOI_PROTO: usize = 240;
/// Offsets inside struct in_sockinfo (also the start of tcp_sockinfo).
const INSI_FPORT: usize = 0;
const INSI_LPORT: usize = 4;
const INSI_VFLAG: usize = 24;
const INSI_FADDR: usize = 32;
/// offsetof(struct tcp_sockinfo, tcpsi_state)
const TCPSI_STATE: usize = 80;

const SOCKINFO_IN: i32 = 1;
const SOCKINFO_TCP: i32 = 2;
const INI_IPV4: u8 = 0x1;
const INI_IPV6: u8 = 0x2;
const TSI_S_LISTEN: i32 = 1;
const TSI_S_CLOSED: i32 = 0;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Socket {
    pub pid: u32,
    pub protocol: &'static str,
    pub local_port: u16,
    pub remote_ip: IpAddr,
    pub remote_port: u16,
}

/// Remote sockets (TCP connections that aren't listening or closed, and UDP
/// sockets with a fixed peer) of one process. `None` when macOS won't say.
pub fn of_process(pid: u32) -> Option<Vec<Socket>> {
    let fds = list_fds(pid)?;
    let mut out = Vec::new();
    for fd in fds {
        if fd.proc_fdtype != libc::PROX_FDTYPE_SOCKET as u32 {
            continue;
        }
        if let Some(s) = socket(pid, fd.proc_fd) {
            out.push(s);
        }
    }
    Some(out)
}

fn list_fds(pid: u32) -> Option<Vec<libc::proc_fdinfo>> {
    // SAFETY: first call asks for the size, second fills a buffer of that size.
    unsafe {
        let size = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDLISTFDS, 0, std::ptr::null_mut(), 0);
        if size <= 0 {
            return None;
        }
        let n = size as usize / std::mem::size_of::<libc::proc_fdinfo>() + 16;
        let mut buf: Vec<libc::proc_fdinfo> = Vec::with_capacity(n);
        let bytes = (n * std::mem::size_of::<libc::proc_fdinfo>()) as c_int;
        let filled = libc::proc_pidinfo(pid as c_int, libc::PROC_PIDLISTFDS, 0, buf.as_mut_ptr() as *mut c_void, bytes);
        if filled <= 0 {
            return None;
        }
        buf.set_len(filled as usize / std::mem::size_of::<libc::proc_fdinfo>());
        Some(buf)
    }
}

fn socket(pid: u32, fd: i32) -> Option<Socket> {
    // u64 array so the buffer has the struct's 8-byte alignment.
    let mut buf = [0u64; SOCKET_FDINFO_SIZE / 8];
    // SAFETY: the buffer is exactly sizeof(struct socket_fdinfo).
    let got = unsafe {
        libc::proc_pidfdinfo(pid as c_int, fd, PROC_PIDFDSOCKETINFO, buf.as_mut_ptr() as *mut c_void, SOCKET_FDINFO_SIZE as c_int)
    };
    if got as usize != SOCKET_FDINFO_SIZE {
        return None;
    }
    // SAFETY: plain bytes view of the filled buffer.
    let b: &[u8] = unsafe { std::slice::from_raw_parts(buf.as_ptr() as *const u8, SOCKET_FDINFO_SIZE) };
    parse(pid, b)
}

fn i32_at(b: &[u8], at: usize) -> i32 {
    i32::from_ne_bytes(b[at..at + 4].try_into().unwrap())
}

/// Reads one socket_fdinfo. Split out so tests can feed it bytes.
fn parse(pid: u32, b: &[u8]) -> Option<Socket> {
    let kind = i32_at(b, PSI + SOI_KIND);
    let protocol = match kind {
        SOCKINFO_TCP => "tcp",
        SOCKINFO_IN => "udp",
        _ => return None,
    };
    let ini = PSI + SOI_PROTO;
    if kind == SOCKINFO_TCP {
        let state = i32_at(b, ini + TCPSI_STATE);
        if state == TSI_S_LISTEN || state == TSI_S_CLOSED {
            return None;
        }
    }
    // Ports are stored in network byte order in the low 16 bits (as lsof reads them).
    let remote_port = u16::from_be(i32_at(b, ini + INSI_FPORT) as u16);
    let local_port = u16::from_be(i32_at(b, ini + INSI_LPORT) as u16);
    let vflag = b[ini + INSI_VFLAG];
    let fa = ini + INSI_FADDR;
    let remote_ip = if vflag & INI_IPV4 != 0 {
        IpAddr::V4(Ipv4Addr::new(b[fa + 12], b[fa + 13], b[fa + 14], b[fa + 15]))
    } else if vflag & INI_IPV6 != 0 {
        let a: [u8; 16] = b[fa..fa + 16].try_into().unwrap();
        let v6 = Ipv6Addr::from(a);
        // IPv4 peers on dual-stack sockets show up as ::ffff:a.b.c.d.
        match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        }
    } else {
        return None;
    };
    if remote_port == 0 || remote_ip.is_unspecified() {
        return None;
    }
    Some(Socket { pid, protocol, local_port, remote_ip, remote_port })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};

    #[test]
    fn layout_matches_sdk() {
        // Measured with offsetof/sizeof against the macOS SDK (see module doc).
        assert_eq!(SOCKET_FDINFO_SIZE, 792);
        assert_eq!((PSI, SOI_KIND, SOI_PROTO), (24, 232, 240));
        assert_eq!((INSI_FPORT, INSI_LPORT, INSI_VFLAG, INSI_FADDR, TCPSI_STATE), (0, 4, 24, 32, 80));
        assert_eq!(std::mem::size_of::<libc::proc_fdinfo>(), 8);
    }

    #[test]
    fn sees_our_own_connection() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let (_server, _) = listener.accept().unwrap();
        let mine = client.local_addr().unwrap().port();
        let socks = of_process(std::process::id()).expect("own process readable");
        // The client side: remote is the listener's port.
        assert!(
            socks.iter().any(|s| s.protocol == "tcp"
                && s.remote_ip == IpAddr::V4(Ipv4Addr::LOCALHOST)
                && s.remote_port == port
                && s.local_port == mine),
            "{socks:?}"
        );
        // The listening socket itself is left out.
        assert!(!socks.iter().any(|s| s.local_port == port && s.remote_port == 0));
    }

    #[test]
    fn sees_ipv6_and_udp() {
        let Ok(listener) = TcpListener::bind("[::1]:0") else { return }; // no IPv6 loopback: skip
        let port = listener.local_addr().unwrap().port();
        let _c = TcpStream::connect(("::1", port)).unwrap();
        let udp = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        udp.connect("127.0.0.1:9").unwrap();
        let socks = of_process(std::process::id()).unwrap();
        assert!(socks.iter().any(|s| s.remote_ip == IpAddr::V6(Ipv6Addr::LOCALHOST) && s.remote_port == port), "{socks:?}");
        assert!(socks.iter().any(|s| s.protocol == "udp" && s.remote_port == 9), "{socks:?}");
    }

    #[test]
    fn other_users_processes_are_none() {
        assert!(of_process(1).is_none());
    }
}
