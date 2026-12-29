//! Crashes (PLAN.md Part 1, "City events"): macOS's ReportCrash writes a report to
//! `~/Library/Logs/DiagnosticReports` when an app crashes. We watch that folder with FSEvents
//! (through the `notify` crate) and turn each new crash report into a `crash` city event.
//!
//! A report is an `.ips` file: one line of JSON (the header: `bug_type`, `name`, `app_name`...),
//! then a JSON body (`pid`, `procName`, `procPath`, then threads and stack traces). Checked against
//! the real report on Jeffrey's Mac (MTLCompilerService, macOS 26.5): `bug_type` "309" is a crash.
//! "109" is the older crash type. Hangs, spins and analytics use other types and are skipped.
//!
//! We read only the process name and pid. The report's stack traces, paths and the rest are
//! never kept or sent; only the report's own path goes in the event, so the user can open it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use notify::{RecursiveMode, Watcher};
use serde_json::Value;

/// Crash bug types in the `.ips` header.
const CRASH_TYPES: &[&str] = &["309", "109"];

/// ReportCrash may still be writing when FSEvents tells us; keep trying this long.
const RETRY_FOR: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq)]
pub struct CrashReport {
    pub process_name: String,
    pub pid: Option<u32>,
    pub report_path: String,
}

#[derive(Debug, PartialEq)]
pub enum Parsed {
    Crash { process_name: String, pid: Option<u32> },
    /// A complete report that isn't a crash (a hang, a spin, analytics).
    NotACrash,
    /// Not readable yet (still being written).
    Incomplete,
}

/// Reads the name and pid out of an `.ips` report's text.
pub fn parse_report(text: &str) -> Parsed {
    let Some((head, body)) = text.split_once('\n') else { return Parsed::Incomplete };
    let Ok(head) = serde_json::from_str::<Value>(head) else { return Parsed::Incomplete };
    let bug_type = head.get("bug_type").and_then(Value::as_str).unwrap_or("");
    if !CRASH_TYPES.contains(&bug_type) {
        return Parsed::NotACrash;
    }
    let Ok(body) = serde_json::from_str::<Value>(body) else { return Parsed::Incomplete };
    let pid = body.get("pid").and_then(Value::as_u64).and_then(|p| u32::try_from(p).ok());
    let name = [body.get("procName"), head.get("name"), head.get("app_name")]
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find(|s| !s.is_empty())
        .unwrap_or("unknown")
        .to_string();
    Parsed::Crash { process_name: name, pid }
}

fn is_report(p: &Path) -> bool {
    p.extension().is_some_and(|e| e == "ips")
}

pub struct CrashWatcher {
    // Kept alive: dropping it stops the FSEvents stream.
    _watcher: notify::RecommendedWatcher,
    rx: mpsc::Receiver<notify::Result<notify::Event>>,
    dir: PathBuf,
    /// Reports handled (or there before we started).
    seen: HashSet<PathBuf>,
    /// Reports announced but not readable yet, with when we first heard of them.
    pending: HashMap<PathBuf, Instant>,
}

impl CrashWatcher {
    /// The user's crash report folder, `~/Library/Logs/DiagnosticReports`.
    pub fn default_dir() -> Option<PathBuf> {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Logs/DiagnosticReports"))
    }

    /// Starts watching `dir`. Reports already there are old news and are skipped.
    pub fn start(dir: &Path) -> Result<Self, String> {
        let (tx, rx) = mpsc::channel();
        let mut watcher = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
        watcher.watch(dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        let seen = std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .filter(|p| is_report(p))
            .collect();
        Ok(Self { _watcher: watcher, rx, dir: dir.to_path_buf(), seen, pending: HashMap::new() })
    }

    /// New crash reports since the last call. Never blocks.
    pub fn poll(&mut self) -> Vec<CrashReport> {
        let now = Instant::now();
        let mut announced = false;
        for ev in self.rx.try_iter().flatten() {
            announced = true;
            for p in ev.paths {
                if is_report(&p) && !self.seen.contains(&p) {
                    self.pending.entry(p).or_insert(now);
                }
            }
        }
        // FSEvents can coalesce or drop paths (`MustScanSubDirs`); a rescan on any event costs a
        // directory listing of a few files.
        if announced && let Ok(rd) = std::fs::read_dir(&self.dir) {
            for p in rd.flatten().map(|e| e.path()) {
                if is_report(&p) && !self.seen.contains(&p) {
                    self.pending.entry(p).or_insert(now);
                }
            }
        }

        let mut out = Vec::new();
        let mut done = Vec::new();
        for (path, first) in &self.pending {
            let parsed = std::fs::read_to_string(path).map(|t| parse_report(&t)).unwrap_or(Parsed::Incomplete);
            match parsed {
                Parsed::Crash { process_name, pid } => {
                    out.push(CrashReport { process_name, pid, report_path: path.to_string_lossy().into_owned() });
                    done.push(path.clone());
                }
                Parsed::NotACrash => done.push(path.clone()),
                Parsed::Incomplete if now.duration_since(*first) > RETRY_FOR => done.push(path.clone()),
                Parsed::Incomplete => {}
            }
        }
        for p in done {
            self.pending.remove(&p);
            self.seen.insert(p);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = r#"{"app_name":"Mail","timestamp":"2026-12-16 15:38:16.00 -0500","bug_type":"309","name":"Mail","incident_id":"X"}"#;
    const BODY: &str = r#"{"pid":74896,"procName":"Mail","procPath":"/System/Applications/Mail.app/Contents/MacOS/Mail","threads":[]}"#;

    #[test]
    fn reads_name_and_pid_from_a_crash_report() {
        assert_eq!(
            parse_report(&format!("{HEAD}\n{BODY}")),
            Parsed::Crash { process_name: "Mail".into(), pid: Some(74896) }
        );
    }

    #[test]
    fn half_written_reports_are_retried() {
        assert_eq!(parse_report(HEAD), Parsed::Incomplete);
        assert_eq!(parse_report(&format!("{HEAD}\n{}", &BODY[..30])), Parsed::Incomplete);
    }

    #[test]
    fn hangs_and_analytics_are_not_crashes() {
        let hang = HEAD.replace("\"309\"", "\"298\"");
        assert_eq!(parse_report(&format!("{hang}\n{BODY}")), Parsed::NotACrash);
    }

    #[test]
    fn the_real_report_on_this_mac_parses() {
        // Skipped quietly on a Mac without it.
        let Some(dir) = CrashWatcher::default_dir() else { return };
        let p = dir.join("MTLCompilerService-2026-12-16-153816.ips");
        let Ok(text) = std::fs::read_to_string(p) else { return };
        assert_eq!(parse_report(&text), Parsed::Crash { process_name: "MTLCompilerService".into(), pid: Some(74896) });
    }

    #[test]
    fn a_new_report_in_the_folder_is_found_once() {
        let dir = std::env::temp_dir().join(format!("underground-crash-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Old-1.ips"), format!("{HEAD}\n{BODY}")).unwrap();
        let mut w = CrashWatcher::start(&dir).unwrap();
        std::fs::write(dir.join("Mail-2.ips"), format!("{HEAD}\n{BODY}")).unwrap();
        std::fs::write(dir.join("notes.txt"), "not a report").unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut found = vec![];
        while Instant::now() < deadline && found.is_empty() {
            std::thread::sleep(Duration::from_millis(100));
            found.extend(w.poll());
        }
        std::thread::sleep(Duration::from_millis(300));
        found.extend(w.poll());
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(found[0].report_path.ends_with("Mail-2.ips"));
        assert_eq!(found[0].pid, Some(74896));
    }
}
