//! Stages real situations on this Mac and records them for the why-chain test (src/guide/scenes.rs):
//! real processes, seen by the real collector. Everything it starts, it stops. Two of the scenes
//! are small test programs that crash on purpose, so macOS writes a crash report for each.
//!
//! `cargo run --example record_scenes -- <scene>...` (all when none are named). Look a file over
//! before committing it.
use std::collections::BTreeMap;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use underground_lib::collector::record::{EventKind, ProcessRecord};
use underground_lib::collector::{self, Handle, Latest, Output};
use underground_lib::guide::scenes::{self, Scene};
use underground_lib::guide::why::{self, Target};

type Roles = BTreeMap<String, u32>;
type Found = (Target, Roles);

/// The test programs: work for some seconds, write to disk, or crash.
const HELPER: &str = r#"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <fcntl.h>
int main(int n, char **a) {
  double s = n > 2 ? atof(a[2]) : 1; time_t end = time(0) + (time_t)s;
  if (n > 1 && !strcmp(a[1], "busy")) { volatile unsigned long x = 0; while (time(0) < end) x++; }
  if (n > 1 && !strcmp(a[1], "write")) {
    static char b[1 << 20]; memset(b, 7, sizeof b); int f = open(a[3], O_CREAT | O_WRONLY | O_TRUNC, 0600);
    for (int i = 0; time(0) < end; i++) { if (i % 64 == 0) lseek(f, 0, SEEK_SET); write(f, b, sizeof b); usleep(20000); }
    close(f); unlink(a[3]);
  }
  if (n > 1 && !strcmp(a[1], "wait")) sleep((unsigned)s);
  if (n > 3 && !strcmp(a[3], "crash")) abort();
  return 0;
}
"#;

struct Stage {
    dir: PathBuf,
    h: Handle,
    /// Stopped at the end of each scene.
    started: Vec<Child>,
    /// The same, for those started with `run_alone`.
    alone: Vec<u32>,
}

impl Stage {
    /// The test program under its own name, so each scene's process is easy to tell apart.
    fn program(&self, name: &str) -> PathBuf {
        let p = self.dir.join(name);
        if !p.exists() {
            std::fs::copy(self.dir.join("helper"), &p).expect("copy helper");
        }
        p
    }

    fn run(&mut self, c: &mut Command) -> u32 {
        // Its own process group, so stopping it stops what it started too (cargo's compiler).
        let child = c.process_group(0).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().expect("start");
        let pid = child.id();
        self.started.push(child);
        pid
    }

    /// Starts a program the way macOS starts an app: with launchd as its parent.
    fn run_alone(&mut self, program: &Path, args: &[&str]) -> u32 {
        let mut c = Command::new("/bin/sh");
        c.arg("-c").arg("\"$@\" >/dev/null 2>&1 & echo $!").arg("sh").arg(program).args(args);
        let out = c.output().expect("start");
        let pid = String::from_utf8_lossy(&out.stdout).trim().parse().expect("its pid");
        self.alone.push(pid);
        pid
    }

    /// Waits until the collector sees it, then records that very moment.
    fn record(&self, name: &str, what: &str, limit_s: u64, find: impl Fn(&Latest) -> Option<Found>) -> bool {
        let t0 = Instant::now();
        while t0.elapsed() < Duration::from_secs(limit_s) {
            let now_ms = collector::now_ms();
            let got = self
                .h
                .read(|l| {
                    let (target, roles) = find(l)?;
                    let t = Instant::now();
                    let stops = why::chain(l, &target, now_ms);
                    let took = t.elapsed();
                    // The scene owns its state: copy it out of the collector's.
                    let latest = Latest { records: l.records.clone(), events: l.events.clone(), connections: l.connections.clone(), ..Default::default() };
                    Some((Scene { name: name.into(), what: what.into(), now_ms, target, roles, latest }, stops, took, l.records.len()))
                })
                .flatten();
            if let Some((scene, stops, took, n)) = got {
                let user = std::env::var("USER").unwrap_or_default();
                let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("scenes").join(format!("{name}.json"));
                std::fs::write(&file, scenes::save(&scene, &user).to_string()).expect("write scene");
                println!("== {name}: {what}\n   chain built in {:.0} us from {n} processes", took.as_secs_f64() * 1e6);
                for s in stops {
                    println!("   - {}", s.text);
                }
                return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        println!("== {name}: NOT RECORDED, it never showed up within {limit_s} s");
        false
    }

    fn stop_all(&mut self) {
        for mut c in self.started.drain(..) {
            // SAFETY: a plain signal to the group this program made for its own child.
            unsafe { libc::kill(-(c.id() as i32), libc::SIGKILL) };
            let _ = c.wait();
        }
        for pid in self.alone.drain(..) {
            // SAFETY: a plain signal to a process this program started moments ago.
            unsafe { libc::kill(pid as i32, libc::SIGTERM) };
        }
    }
}

fn named<'a>(l: &'a Latest, name: &str) -> Option<&'a ProcessRecord> {
    l.records.values().find(|r| r.name == name)
}

fn under(l: &Latest, mut pid: u32, top: u32) -> bool {
    while let Some(r) = l.records.get(&pid) {
        if r.ppid == top {
            return true;
        }
        pid = r.ppid;
        if pid <= 1 {
            break;
        }
    }
    false
}

fn busy(r: &ProcessRecord) -> bool {
    r.cpu_percent.is_some_and(|c| c > 50.0)
}

fn roles(list: &[(&str, u32)]) -> Roles {
    list.iter().map(|(k, v)| (k.to_string(), *v)).collect()
}

fn crash(l: &Latest, name: &str) -> Option<Found> {
    l.events.iter().rev().find_map(|e| match &e.kind {
        EventKind::Crash { process_name, pid: Some(p), .. } if process_name == name => Some((Target::Event(e.event_id.clone()), roles(&[(name, *p)]))),
        _ => None,
    })
}

/// A crate that takes the compiler a good while: many generic functions to optimise.
fn slow_crate(dir: &Path) {
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(dir.join("Cargo.toml"), "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n[workspace]\n").unwrap();
    let mut s = String::from("fn main() { let mut t = 0u64;\n");
    for i in 0..4000 {
        s += &format!("t = t.wrapping_add(f{i}(std::env::args().count() as u64));\n");
    }
    s += "println!(\"{t}\"); }\n";
    for i in 0..4000 {
        s += &format!("#[inline(never)] fn f{i}(n: u64) -> u64 {{ let v: Vec<u64> = (0..n + {i}).map(|x| x * {i} + 1).filter(|x| x % 3 != 0).collect(); v.iter().rev().sum() }}\n");
    }
    std::fs::write(dir.join("src/main.rs"), s).unwrap();
}

fn play(st: &mut Stage, name: &str) {
    match name {
        "build" | "bystander" => {
            let dir = st.dir.join("demo");
            let _ = std::fs::remove_dir_all(&dir);
            slow_crate(&dir);
            let mut c = Command::new("cargo");
            c.args(["build", "--release", "--offline"]).current_dir(&dir).env("CARGO_TARGET_DIR", dir.join("target"));
            let cargo = st.run(&mut c);
            if name == "build" {
                st.record(name, "Someone ran cargo build; its compiler, rustc, is busy", 60, |l| {
                    let r = l.records.values().find(|r| r.name == "rustc" && under(l, r.pid, cargo) && busy(r))?;
                    Some((Target::Building(r.pid), roles(&[("compiler", r.pid), ("cargo", cargo)])))
                });
            } else {
                std::thread::sleep(Duration::from_secs(2));
                let p = st.program("scene-bystander");
                let by = st.run(Command::new(p).args(["busy", "20"]));
                st.record(name, "A busy program started from the same place while cargo was building, but it has nothing to do with the build", 30, |l| {
                    let r = l.records.get(&by).filter(|r| busy(r))?;
                    l.records.get(&cargo)?;
                    Some((Target::Building(r.pid), roles(&[("bystander", by), ("cargo", cargo)])))
                });
            }
        }
        "install" => {
            let dir = st.dir.join("pkg");
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("package.json"), r#"{"name":"demo","version":"1.0.0","scripts":{"postinstall":"node busy.js"}}"#).unwrap();
            std::fs::write(dir.join("busy.js"), "const end = Date.now() + 9000; while (Date.now() < end);").unwrap();
            let npm = st.run(Command::new("npm").args(["install", "--offline", "--no-audit", "--no-fund"]).current_dir(&dir));
            st.record(name, "npm install is running a package's setup script, a busy node process", 30, |l| {
                let r = l.records.values().find(|r| r.name == "node" && under(l, r.pid, npm) && busy(r))?;
                Some((Target::Building(r.pid), roles(&[("script", r.pid), ("npm", npm)])))
            });
        }
        "crash-quiet" => {
            let p = st.program("scene-quiet");
            st.run(Command::new(p).args(["wait", "5", "crash"]));
            st.record(name, "A program sat idle, then crashed out of nowhere", 40, |l| crash(l, "scene-quiet"));
        }
        "crash-busy" => {
            let p = st.program("scene-hot");
            st.run(Command::new(p).args(["busy", "16", "crash"]));
            st.record(name, "A program ran flat out for 16 seconds, then crashed", 60, |l| crash(l, "scene-hot"));
        }
        "runaway" => {
            let p = st.program("scene-runaway");
            let pid = st.run(Command::new(p).args(["busy", "40"]));
            st.record(name, "A program got stuck in a loop and kept a core busy", 40, |l| {
                let e = l.events.iter().find(|e| matches!(e.kind, EventKind::Spike { pid: p, .. } if p == pid))?;
                Some((Target::Event(e.event_id.clone()), roles(&[("runaway", pid)])))
            });
        }
        "disk-full" => {
            let p = st.program("scene-writer");
            let file = st.dir.join("written");
            st.run_alone(&p, &["write", "12", file.to_str().unwrap()]);
            st.record(name, "The disk is nearly full while one program keeps writing to it", 12, |l| {
                let e = l.events.iter().rev().find(|e| matches!(e.kind, EventKind::DiskLow { .. }))?;
                let w = named(l, "scene-writer").filter(|r| r.disk_write_bytes_per_s.is_some_and(|b| b > 8 << 20))?;
                Some((Target::Event(e.event_id.clone()), roles(&[("writer", w.pid)])))
            });
        }
        "many-tabs" => {
            let port = "9451";
            let app = Path::new("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
            let (debug, data) = (format!("--remote-debugging-port={port}"), format!("--user-data-dir={}", st.dir.join("chrome").display()));
            let chrome = st.run_alone(app, &["--headless=new", "--no-first-run", &debug, &data, "about:blank"]);
            std::thread::sleep(Duration::from_secs(3));
            // Each tab holds about 60 MB of its own.
            for i in 1..=12 {
                let page = format!("http://127.0.0.1:{port}/json/new?data:text/html,%3Cscript%3Ewindow.a=new%20Uint8Array(6e7).fill({i})%3C/script%3E");
                let _ = Command::new("curl").args(["-s", "-o", "/dev/null", "-X", "PUT", &page]).status();
            }
            st.record(name, "A browser with a dozen tabs open; the memory is in the tabs, not in the browser's own process", 40, |l| {
                let tabs = l.records.values().filter(|r| r.ppid == chrome && r.name.contains("Renderer") && r.memory_bytes.is_some_and(|m| m > 60 << 20)).count();
                (tabs >= 10).then(|| (Target::Building(chrome), roles(&[("browser", chrome)])))
            });
        }
        "talking" => {
            st.record(name, "Claude Code, the tool that recorded this, is talking to Anthropic", 40, |l| {
                // Only while it's really sending or receiving.
                let c = l.connections.as_ref()?;
                let d = c.destinations.iter().find(|d| d.org.as_deref().is_some_and(|o| o.contains("Anthropic")))?;
                let x = c.connections.iter().find(|x| x.destination_id == d.destination_id && x.bytes_per_s.is_some_and(|b| b > 4096.0) && l.records.get(&x.pid).is_some_and(|r| r.name.to_lowercase().contains("claude")))?;
                Some((Target::Building(x.pid), roles(&[("claude", x.pid)])))
            });
        }
        "background" => {
            st.record(name, "One of macOS's own background services, running since long before; nothing in particular caused it", 10, |l| {
                let r = named(l, "cfprefsd").or_else(|| named(l, "sharingd"))?;
                (r.ppid == 1 && !r.restricted).then(|| (Target::Building(r.pid), roles(&[("service", r.pid)])))
            });
        }
        other => println!("no scene called {other}"),
    }
    st.stop_all();
}

const ALL: &[&str] = &["disk-full", "background", "talking", "build", "bystander", "install", "many-tabs", "crash-quiet", "runaway", "crash-busy"];

fn main() {
    let dir = std::env::temp_dir().join(format!("underground-scenes-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::create_dir_all(Path::new(env!("CARGO_MANIFEST_DIR")).join("scenes")).unwrap();
    std::fs::write(dir.join("helper.c"), HELPER).unwrap();
    let ok = Command::new("cc").arg("-O1").arg("-o").arg(dir.join("helper")).arg(dir.join("helper.c")).status().expect("cc").success();
    assert!(ok, "the test program didn't compile");

    let h = collector::spawn(|_: Output| true);
    std::thread::sleep(Duration::from_secs(4));
    let mut st = Stage { dir: dir.clone(), h, started: Vec::new(), alone: Vec::new() };
    let asked: Vec<String> = std::env::args().skip(1).collect();
    for name in ALL.iter().filter(|n| asked.is_empty() || asked.iter().any(|a| a == *n)) {
        play(&mut st, name);
    }
    let _ = std::fs::remove_dir_all(&dir);
}
