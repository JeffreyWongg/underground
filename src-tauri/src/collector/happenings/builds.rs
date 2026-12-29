//! Build detector (PLAN.md Part 1, "City events"): a known build tool starts -> `build_started`;
//! it exits, or (for cargo) starts running what it built -> `build_finished`.
//!
//! Most tools are recognised by name (cargo, xcodebuild, swift-build, a standalone rustc).
//! JavaScript tools all run as `node` (or bun), so `npm install` and `npm run dev` look the same
//! by name. For processes named node, npm, pnpm, yarn or bun only, and only once when first seen,
//! we read the first few command-line arguments to find the tool and its command, keep the tool
//! name ("npm"), and drop the arguments. They are never stored, logged or sent anywhere
//! (PLAN.md "Privacy and safety"). Environment variables are never read.
//!
//! `exit_status` is always `null`: macOS only tells a process's parent how it exited, and we're
//! not the parent (CONTRACTS.md allows `null` when unreadable).

use std::collections::HashMap;

use crate::collector::record::{CityEvent, EventKind, ProcessRecord};

/// Names recognised without reading arguments. A standalone `rustc` counts; one started by cargo
/// is part of cargo's build (see `ancestor_is_building`).
const BY_NAME: &[&str] = &["cargo", "xcodebuild", "swift-build", "rustc"];

/// Processes whose first arguments we read once to tell a build from anything else.
const JS_HOSTS: &[&str] = &["node", "npm", "pnpm", "yarn", "bun"];

/// How many arguments to look at. Enough for `node /path/npm install`.
pub const ARGS_TO_READ: usize = 6;

/// Classifies a JavaScript tool from its first arguments. Returns the tool name only.
pub fn js_tool(args: &[String]) -> Option<&'static str> {
    // npm renames its process ("npm install") within ~0.1 s of starting, which rewrites the
    // argument area as one string: split everything on spaces first.
    let args: Vec<String> = args.iter().flat_map(|a| a.split_whitespace()).map(str::to_string).collect();
    let base = |s: &str| -> String {
        let b = s.rsplit('/').next().unwrap_or(s);
        let b = b.trim_end_matches(".js").trim_end_matches(".cjs").trim_end_matches(".mjs");
        b.trim_end_matches("-cli").to_string()
    };
    let i = args.iter().position(|a| matches!(base(a).as_str(), "npm" | "pnpm" | "yarn" | "bun" | "tsc" | "vite"))?;
    let tool = base(&args[i]);
    let rest = &args[i + 1..];
    let command = rest.iter().find(|a| !a.starts_with('-')).map(String::as_str);
    let watching = rest.iter().any(|a| a == "--watch" || a == "-w");
    match tool.as_str() {
        "npm" if matches!(command, Some("install" | "i" | "ci" | "add")) => Some("npm"),
        "pnpm" if matches!(command, Some("install" | "i" | "add")) => Some("pnpm"),
        "bun" if matches!(command, Some("install" | "i" | "add")) => Some("bun"),
        "yarn" if matches!(command, None | Some("install" | "add")) => Some("yarn"),
        "tsc" if !watching => Some("tsc"),
        "vite" if command == Some("build") => Some("vite build"),
        _ => None,
    }
}

/// npm renames itself as it starts: for about 80 ms its arguments read just "npm", then "npm
/// install" (measured, npm on Node 22).
fn npm_not_ready(args: &[String]) -> bool {
    let mut words = args.iter().flat_map(|a| a.split_whitespace());
    words.next() == Some("npm") && words.next().is_none()
}

struct Active {
    tool: String,
    started_ms: u64,
}

pub struct BuildDetector<F: FnMut(u32) -> Option<Vec<String>>> {
    read_args: F,
    active: HashMap<u32, Active>,
    /// (pid, start time) already looked at, and its name then. A process can turn into another
    /// program (`npm` starts as `env`, a shell command as `zsh`), so a new name is looked at again.
    seen: HashMap<(u32, Option<u64>), String>,
    next_id: u64,
    first: bool,
}

impl<F: FnMut(u32) -> Option<Vec<String>>> BuildDetector<F> {
    pub fn new(read_args: F) -> Self {
        Self { read_args, active: HashMap::new(), seen: HashMap::new(), next_id: 0, first: true }
    }

    fn id(&mut self) -> String {
        self.next_id += 1;
        format!("b{}", self.next_id)
    }

    fn ancestor_is_building(&self, procs: &HashMap<u32, ProcessRecord>, pid: u32) -> bool {
        let mut cur = procs.get(&pid).map(|p| p.ppid);
        for _ in 0..64 {
            match cur {
                Some(p) if p > 1 => {
                    if self.active.contains_key(&p) {
                        return true;
                    }
                    cur = procs.get(&p).map(|r| r.ppid);
                }
                _ => break,
            }
        }
        false
    }

    /// cargo stays alive during `cargo run` / `cargo test` while the thing it built runs: the
    /// build is over once one of its children is an executable from a target/ folder that isn't
    /// a build script.
    fn cargo_is_running_its_product(procs: &HashMap<u32, ProcessRecord>, cargo: u32) -> bool {
        procs.values().any(|c| {
            c.ppid == cargo
                && (c.exe_path.contains("/target/debug/") || c.exe_path.contains("/target/release/"))
                && !c.name.starts_with("build-script-")
                && !c.exe_path.contains("/build/")
        })
    }

    /// Looks at this tick's processes and returns the build events it implies.
    pub fn update(&mut self, procs: &HashMap<u32, ProcessRecord>, now_ms: u64) -> Vec<CityEvent> {
        let mut out = Vec::new();

        // Finished: gone, or cargo running what it built.
        let done: Vec<u32> = self
            .active
            .iter()
            .filter(|(pid, a)| match procs.get(pid) {
                None => true,
                Some(_) => a.tool == "cargo" && Self::cargo_is_running_its_product(procs, **pid),
            })
            .map(|(pid, _)| *pid)
            .collect();
        for pid in done {
            let a = self.active.remove(&pid).expect("listed above");
            let duration_s = (now_ms.saturating_sub(a.started_ms) as f64 / 100.0).round() / 10.0;
            out.push(CityEvent {
                event_id: self.id(),
                at_unix_ms: now_ms,
                kind: EventKind::BuildFinished { pid, tool: a.tool, duration_s, exit_status: None },
            });
        }
        // A pid that left also leaves `seen`, so a reused pid is looked at again.
        self.seen.retain(|(pid, _), _| procs.contains_key(pid));

        // Started: new processes, parents before children so nested tools count once.
        let mut fresh: Vec<&ProcessRecord> =
            procs.values().filter(|p| self.seen.get(&(p.pid, p.started_at_unix_s)) != Some(&p.name)).collect();
        fresh.sort_by_key(|p| (p.started_at_unix_s.unwrap_or(u64::MAX), p.pid));
        for p in fresh {
            self.seen.insert((p.pid, p.started_at_unix_s), p.name.clone());
            if self.active.contains_key(&p.pid) {
                continue; // a build that renamed itself
            }
            let tool: Option<String> = if BY_NAME.contains(&p.name.as_str()) {
                Some(p.name.clone())
            } else if JS_HOSTS.contains(&p.name.as_str()) {
                let args = (self.read_args)(p.pid);
                if args.as_deref().is_some_and(npm_not_ready) {
                    self.seen.remove(&(p.pid, p.started_at_unix_s)); // look again next tick
                    continue;
                }
                args.and_then(|a| js_tool(&a)).map(str::to_string)
            } else {
                None
            };
            let Some(tool) = tool else { continue };
            if self.ancestor_is_building(procs, p.pid) {
                continue;
            }
            // Already running when we started: count from its real start time.
            let started_ms = match (self.first, p.started_at_unix_s) {
                (true, Some(s)) => s * 1000,
                _ => now_ms,
            };
            self.active.insert(p.pid, Active { tool: tool.clone(), started_ms });
            out.push(CityEvent {
                event_id: self.id(),
                at_unix_ms: now_ms,
                kind: EventKind::BuildStarted { pid: p.pid, tool, group_id: p.group_id, terminal_id: p.terminal_id },
            });
        }
        self.first = false;
        out
    }
}

/// The first `max` command-line arguments of a process (KERN_PROCARGS2), or `None` if macOS
/// refuses. Layout as documented in sysinfo 0.40.5 (`unix/apple/macos/process.rs`): argc, the
/// executable path, NUL padding, then argv strings, then the environment, which we stop before.
pub fn read_args(pid: u32, max: usize) -> Option<Vec<String>> {
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid as libc::c_int];
    let mut size: libc::size_t = 0;
    // SAFETY: size query with a null buffer, then a read into a buffer of that size.
    unsafe {
        if libc::sysctl(mib.as_mut_ptr(), 3, std::ptr::null_mut(), &mut size, std::ptr::null_mut(), 0) != 0 {
            return None;
        }
        let mut buf = vec![0u8; size];
        if libc::sysctl(mib.as_mut_ptr(), 3, buf.as_mut_ptr() as *mut libc::c_void, &mut size, std::ptr::null_mut(), 0) != 0 {
            return None;
        }
        buf.truncate(size);
        parse_args(&buf, max)
    }
}

fn parse_args(buf: &[u8], max: usize) -> Option<Vec<String>> {
    let n = std::mem::size_of::<libc::c_int>();
    if buf.len() < n {
        return None;
    }
    let argc = libc::c_int::from_ne_bytes(buf[..n].try_into().ok()?).max(0) as usize;
    let mut rest = &buf[n..];
    // Skip the executable path and its NUL padding.
    let end = rest.iter().position(|&c| c == 0)?;
    rest = &rest[end..];
    while rest.first() == Some(&0) {
        rest = &rest[1..];
    }
    let mut out = Vec::new();
    for _ in 0..argc.min(max) {
        let end = rest.iter().position(|&c| c == 0).unwrap_or(rest.len());
        out.push(String::from_utf8_lossy(&rest[..end]).into_owned());
        if end >= rest.len() {
            break;
        }
        rest = &rest[end + 1..];
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::{District, Kind};

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn tells_installs_and_builds_from_dev_servers() {
        assert_eq!(js_tool(&s(&["node", "/opt/homebrew/bin/npm", "install"])), Some("npm"));
        assert_eq!(js_tool(&s(&["node", "/usr/local/lib/node_modules/npm/bin/npm-cli.js", "ci"])), Some("npm"));
        assert_eq!(js_tool(&s(&["node", "/opt/homebrew/bin/npm", "run", "dev"])), None);
        assert_eq!(js_tool(&s(&["node", "/x/yarn.js"])), Some("yarn"));
        assert_eq!(js_tool(&s(&["bun", "add", "zod"])), Some("bun"));
        assert_eq!(js_tool(&s(&["node", "/p/node_modules/.bin/tsc", "-p", "."])), Some("tsc"));
        assert_eq!(js_tool(&s(&["node", "/p/node_modules/.bin/tsc", "--watch"])), None);
        assert_eq!(js_tool(&s(&["node", "/p/node_modules/vite/bin/vite.js", "build"])), Some("vite build"));
        assert_eq!(js_tool(&s(&["node", "/p/node_modules/vite/bin/vite.js"])), None);
        assert_eq!(js_tool(&s(&["node", "server.js"])), None);
        // After npm has renamed itself:
        assert_eq!(js_tool(&s(&["npm install  ", ""])), Some("npm"));
        assert_eq!(js_tool(&s(&["npm run dev"])), None);
    }

    #[test]
    fn parses_the_kernel_argument_layout() {
        let mut buf = 3i32.to_ne_bytes().to_vec();
        buf.extend_from_slice(b"/usr/local/bin/node\0\0\0\0node\0/opt/homebrew/bin/npm\0install\0SECRET=env\0");
        assert_eq!(parse_args(&buf, 6), Some(s(&["node", "/opt/homebrew/bin/npm", "install"])), "stops at argc, before the environment");
        assert_eq!(parse_args(&buf, 2).unwrap().len(), 2);
        assert_eq!(parse_args(&[1, 0], 6), None);
    }

    fn rec(pid: u32, ppid: u32, name: &str, exe: &str) -> ProcessRecord {
        ProcessRecord {
            pid,
            ppid,
            name: name.into(),
            exe_path: exe.into(),
            kind: Kind::Dev,
            district: District::Dev,
            group_id: 50,
            terminal_id: None,
            container_id: None,
            cpu_percent: Some(0.0),
            memory_bytes: Some(1),
            threads: Some(1),
            disk_read_bytes_per_s: Some(0),
            disk_write_bytes_per_s: Some(0),
            started_at_unix_s: Some(100 + pid as u64),
            restricted: false,
        }
    }

    fn map(v: Vec<ProcessRecord>) -> HashMap<u32, ProcessRecord> {
        v.into_iter().map(|p| (p.pid, p)).collect()
    }

    fn kinds(ev: &[CityEvent]) -> Vec<String> {
        ev.iter()
            .map(|e| match &e.kind {
                EventKind::BuildStarted { pid, tool, .. } => format!("start {tool} {pid}"),
                EventKind::BuildFinished { pid, tool, duration_s, .. } => format!("end {tool} {pid} {duration_s}"),
                other => format!("{other:?}"),
            })
            .collect()
    }

    #[test]
    fn cargo_build_starts_once_and_finishes_on_exit() {
        let mut d = BuildDetector::new(|_| None);
        let shell = rec(10, 1, "zsh", "/bin/zsh");
        assert!(d.update(&map(vec![shell.clone()]), 0).is_empty());
        let cargo = rec(20, 10, "cargo", "/Users/x/.rustup/toolchains/stable/bin/cargo");
        let rustc = rec(21, 20, "rustc", "/Users/x/.rustup/toolchains/stable/bin/rustc");
        assert_eq!(kinds(&d.update(&map(vec![shell.clone(), cargo.clone(), rustc]), 1_000)), vec!["start cargo 20"], "rustc under cargo is part of it");
        assert!(d.update(&map(vec![shell.clone(), cargo]), 2_000).is_empty());
        assert_eq!(kinds(&d.update(&map(vec![shell]), 13_450)), vec!["end cargo 20 12.5"]);
    }

    #[test]
    fn cargo_run_finishes_when_the_product_starts() {
        let mut d = BuildDetector::new(|_| None);
        let cargo = rec(20, 10, "cargo", "/c/cargo");
        d.update(&map(vec![]), 0);
        assert_eq!(kinds(&d.update(&map(vec![cargo.clone()]), 0)), vec!["start cargo 20"]);
        let script = rec(22, 20, "build-script-build", "/p/target/debug/build/x-123/build-script-build");
        assert!(d.update(&map(vec![cargo.clone(), script]), 1_000).is_empty(), "build scripts are part of the build");
        let app = rec(23, 20, "underground", "/p/target/debug/underground");
        assert_eq!(kinds(&d.update(&map(vec![cargo.clone(), app.clone()]), 4_000)), vec!["end cargo 20 4"]);
        assert!(d.update(&map(vec![cargo, app]), 5_000).is_empty(), "finishes once");
    }

    #[test]
    fn npm_install_is_found_from_its_arguments_and_dev_servers_are_not() {
        let mut d = BuildDetector::new(|pid| match pid {
            30 => Some(s(&["node", "/opt/homebrew/bin/npm", "install"])),
            31 => Some(s(&["node", "/opt/homebrew/bin/npm", "run", "dev"])),
            _ => None,
        });
        d.update(&map(vec![]), 0);
        let ev = d.update(&map(vec![rec(30, 10, "node", "/n/node"), rec(31, 10, "node", "/n/node"), rec(32, 10, "node", "/n/node")]), 500);
        assert_eq!(kinds(&ev), vec!["start npm 30"]);
    }

    #[test]
    fn a_program_that_turns_into_another_is_looked_at_again() {
        // `npm` is a script run through /usr/bin/env, which then becomes node.
        let mut d = BuildDetector::new(|_| Some(s(&["node", "/opt/homebrew/bin/npm", "install"])));
        d.update(&map(vec![]), 0);
        assert!(d.update(&map(vec![rec(7, 1, "env", "/usr/bin/env")]), 200).is_empty());
        assert_eq!(d.update(&map(vec![rec(7, 1, "node", "/opt/homebrew/bin/node")]), 400).len(), 1);
        // Renaming itself mid-way doesn't start a second build.
        assert!(d.update(&map(vec![rec(7, 1, "npm", "/opt/homebrew/bin/node")]), 600).is_empty());
    }

    #[test]
    fn npm_caught_mid_rename_is_looked_at_again() {
        let mut reads = 0;
        let mut d = BuildDetector::new(|_| {
            reads += 1;
            Some(if reads == 1 { s(&["npm", "", ""]) } else { s(&["npm install", "", ""]) })
        });
        d.update(&map(vec![]), 0);
        let npm = map(vec![rec(8, 1, "node", "/n/node")]);
        assert!(d.update(&npm, 200).is_empty());
        assert_eq!(d.update(&npm, 400).len(), 1);
        assert!(d.update(&npm, 600).is_empty());
    }

    #[test]
    fn builds_running_at_startup_count_from_their_real_start() {
        let mut d = BuildDetector::new(|_| None);
        let cargo = rec(20, 10, "cargo", "/c/cargo"); // started at 120 s
        assert_eq!(kinds(&d.update(&map(vec![cargo]), 125_000)), vec!["start cargo 20"]);
        assert_eq!(kinds(&d.update(&map(vec![]), 130_000)), vec!["end cargo 20 10"]);
    }

    #[test]
    fn arguments_are_read_only_for_javascript_hosts() {
        let mut asked = Vec::new();
        let mut d = BuildDetector::new(|pid| {
            asked.push(pid);
            None
        });
        d.update(&map(vec![rec(5, 1, "Safari", "/Applications/Safari.app/x"), rec(6, 1, "node", "/n/node")]), 0);
        d.update(&map(vec![rec(5, 1, "Safari", "/Applications/Safari.app/x"), rec(6, 1, "node", "/n/node")]), 200);
        drop(d);
        assert_eq!(asked, vec![6], "once, and only for node");
    }
}
