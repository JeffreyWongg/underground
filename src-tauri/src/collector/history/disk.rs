//! History on disk: one file per 10 minutes, each starting with a key line, so a jump reads one
//! file. Beside it, that stretch's city events. Old files are deleted whole. A file cut short by a
//! crash loses only its last line.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use super::line::{Line, State};
use crate::collector::net::network::Connections;
use crate::collector::record::{CityEvent, ProcessRecord, Vitals};

const CHUNK_MS: u64 = 10 * 60_000;
pub const KEEP_MS: u64 = 24 * 3_600_000;
/// Longer than this without a line (asleep, paused) and a new file starts, so gaps stay gaps.
const GAP_MS: u64 = 30_000;
const MAX_BYTES: u64 = 200 << 20;
/// Stops writing under this much free disk, and starts again above the second.
const LOW_BYTES: u64 = 1 << 30;
const ENOUGH_BYTES: u64 = 2 << 30;

/// What there is to save about one moment.
pub struct Moment<'a> {
    pub at: u64,
    pub records: &'a HashMap<u32, ProcessRecord>,
    pub vitals: Option<&'a Vitals>,
    pub connections: Option<&'a Connections>,
}

struct Open {
    start: u64,
    last: u64,
    frames: File,
    events: File,
    state: State,
}

pub struct Disk {
    dir: PathBuf,
    open: Option<Open>,
    /// Not writing: the disk is nearly full.
    pub paused: bool,
}

fn frames_path(dir: &Path, start: u64) -> PathBuf {
    dir.join(format!("{start}.jsonl"))
}

fn events_path(dir: &Path, start: u64) -> PathBuf {
    dir.join(format!("{start}.events.jsonl"))
}

/// The files in a folder by start time, oldest first. Anything else in there is left alone.
pub fn starts(dir: &Path) -> Vec<u64> {
    let mut v: Vec<u64> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.strip_suffix(".jsonl")?.parse().ok())
        .collect();
    v.sort_unstable();
    v
}

/// From when to when each file has something. A file's end is when it was last written to.
pub fn spans(dir: &Path) -> Vec<(u64, u64)> {
    let end = |s: u64| {
        let t = frames_path(dir, s).metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        Some((t.as_millis() as u64).clamp(s, s + CHUNK_MS))
    };
    starts(dir).into_iter().map(|s| (s, end(s).unwrap_or(s))).collect()
}

/// The lines of one file, up to the first that can't be read (a crash while writing).
pub fn lines(dir: &Path, start: u64) -> Vec<Line> {
    let text = fs::read(frames_path(dir, start)).unwrap_or_default();
    text.split(|b| *b == b'\n').map_while(|l| serde_json::from_slice(l).ok()).collect()
}

/// Every event on disk, oldest first. Event ids start over with each launch, so an earlier
/// launch's get their file's start time in front to stay unique.
pub fn events(dir: &Path) -> Vec<CityEvent> {
    let mut out = Vec::new();
    for start in starts(dir) {
        let text = fs::read(events_path(dir, start)).unwrap_or_default();
        for l in text.split(|b| *b == b'\n') {
            let Some(mut e) = serde_json::from_slice(l).ok().and_then(|v| CityEvent::from_json(&v).ok()) else { continue };
            e.event_id = format!("{start}-{}", e.event_id);
            out.push(e);
        }
    }
    out
}

impl Disk {
    pub fn new(dir: &Path) -> io::Result<Self> {
        // What ran on this Mac is nobody else's business: only this user can open it.
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        Ok(Self { dir: dir.to_path_buf(), open: None, paused: false })
    }

    /// Saves one moment and the events since the last one. `free` is the free disk space.
    pub fn write(&mut self, m: &Moment, events: &[CityEvent], free: Option<u64>) -> io::Result<()> {
        if let Some(f) = free {
            self.paused = f < if self.paused { ENOUGH_BYTES } else { LOW_BYTES };
        }
        if self.paused {
            self.open = None;
            return Ok(());
        }
        let fits = self.open.as_ref().is_some_and(|o| m.at >= o.last && m.at - o.last <= GAP_MS && m.at - o.start < CHUNK_MS);
        if !fits {
            self.open = None;
            self.tidy(m.at, MAX_BYTES);
            let new = |p: PathBuf| OpenOptions::new().create(true).append(true).mode(0o600).open(p);
            self.open = Some(Open { start: m.at, last: m.at, frames: new(frames_path(&self.dir, m.at))?, events: new(events_path(&self.dir, m.at))?, state: State::default() });
        }
        let o = self.open.as_mut().expect("opened above");
        let mut text = serde_json::to_vec(&o.state.advance(m.at, !fits, m.records, m.vitals, m.connections))?;
        text.push(b'\n');
        let mut said = Vec::new();
        for e in events {
            serde_json::to_writer(&mut said, e)?;
            said.push(b'\n');
        }
        o.last = m.at;
        let done = o.frames.write_all(&text).and_then(|()| o.events.write_all(&said));
        if done.is_err() {
            // Half a line may be in there: the next moment starts a clean file.
            self.open = None;
        }
        done
    }

    /// Deletes every history file, for good. Only files this wrote: anything else in the folder stays.
    pub fn wipe(&mut self) -> io::Result<()> {
        self.open = None;
        for e in fs::read_dir(&self.dir)? {
            let e = e?;
            let name = e.file_name();
            let ours = name.to_str().and_then(|n| n.strip_suffix(".jsonl")).map(|n| n.strip_suffix(".events").unwrap_or(n)).is_some_and(|n| n.parse::<u64>().is_ok());
            if ours {
                fs::remove_file(e.path())?;
            }
        }
        Ok(())
    }

    /// Deletes what's older than 24 hours, then the oldest until the rest fits.
    fn tidy(&self, now: u64, max: u64) {
        let size = |s: u64| [frames_path(&self.dir, s), events_path(&self.dir, s)].iter().filter_map(|p| p.metadata().ok()).map(|m| m.len()).sum::<u64>();
        let all: Vec<(u64, u64)> = starts(&self.dir).into_iter().map(|s| (s, size(s))).collect();
        let mut total: u64 = all.iter().map(|f| f.1).sum();
        for (start, bytes) in all {
            if start + CHUNK_MS + KEEP_MS >= now && total <= max {
                break;
            }
            let _ = fs::remove_file(frames_path(&self.dir, start));
            let _ = fs::remove_file(events_path(&self.dir, start));
            total -= bytes;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::line::tests::{city, rec};
    use super::*;
    use crate::collector::record::EventKind;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let d = std::env::temp_dir().join(format!("underground-history-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            Self(d)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const PLENTY: Option<u64> = Some(50 << 30);

    fn write(d: &mut Disk, at: u64, free: Option<u64>) {
        let records = city(&[rec(1, 0.0, at), rec(2, 5.0, 10)]);
        let e = CityEvent { event_id: "b1".into(), at_unix_ms: at, kind: EventKind::DiskLow { disk_free_bytes: at } };
        d.write(&Moment { at, records: &records, vitals: None, connections: None }, &[e], free).unwrap();
    }

    fn last_memory(dir: &Path, start: u64) -> Option<u64> {
        let mut s = State::default();
        lines(dir, start).iter().for_each(|l| s.apply(l));
        s.frame().processes.first().and_then(|r| r.memory_bytes)
    }

    #[test]
    fn a_new_file_every_ten_minutes_and_after_a_gap() {
        let t = Temp::new("files");
        let mut d = Disk::new(&t.0).unwrap();
        for i in 0..=130 {
            write(&mut d, 1_000_000 + i * 5000, PLENTY);
        }
        write(&mut d, 9_000_000, PLENTY); // woke up later
        assert_eq!(starts(&t.0), vec![1_000_000, 1_600_000, 9_000_000]);
        assert_eq!(lines(&t.0, 1_000_000).len(), 120);
        let got = last_memory(&t.0, 1_600_000).unwrap() as f64;
        assert!((got / 1_650_000.0 - 1.0).abs() < 0.02, "each file reads on its own, to within a step: {got}");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&t.0).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(frames_path(&t.0, 9_000_000)).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn a_half_written_line_loses_only_itself() {
        let t = Temp::new("cut");
        let mut d = Disk::new(&t.0).unwrap();
        for at in [5000, 10_000, 15_000] {
            write(&mut d, at, PLENTY);
        }
        let p = frames_path(&t.0, 5000);
        let text = fs::read(&p).unwrap();
        fs::write(&p, &text[..text.len() - 6]).unwrap();
        assert_eq!(lines(&t.0, 5000).len(), 2);
        assert_eq!(last_memory(&t.0, 5000), Some(10_000));
    }

    #[test]
    fn stops_when_the_disk_is_nearly_full_and_starts_again_later() {
        let t = Temp::new("full");
        let mut d = Disk::new(&t.0).unwrap();
        write(&mut d, 5000, PLENTY);
        write(&mut d, 10_000, Some(900 << 20));
        write(&mut d, 15_000, Some(1500 << 20));
        assert!(d.paused, "no flapping around the line");
        write(&mut d, 20_000, Some(3 << 30));
        assert_eq!(starts(&t.0), vec![5000, 20_000]);
        assert_eq!(lines(&t.0, 5000).len(), 1);
    }

    #[test]
    fn old_files_go_and_so_do_the_oldest_when_it_gets_too_big() {
        let t = Temp::new("tidy");
        let mut d = Disk::new(&t.0).unwrap();
        fs::write(t.0.join("notes.txt"), "not ours").unwrap();
        let day = KEEP_MS;
        for at in [1000, day / 2, day, day + CHUNK_MS + 2000] {
            write(&mut d, at, PLENTY);
        }
        assert_eq!(starts(&t.0), vec![day / 2, day, day + CHUNK_MS + 2000]);
        assert!(!events_path(&t.0, 1000).exists());
        let one = fs::metadata(frames_path(&t.0, day)).unwrap().len() + fs::metadata(events_path(&t.0, day)).unwrap().len();
        d.tidy(day + CHUNK_MS + 2000, one + one / 2);
        assert_eq!(starts(&t.0), vec![day + CHUNK_MS + 2000]);
        assert!(t.0.join("notes.txt").exists());
    }

    #[test]
    fn events_from_two_launches_stay_apart() {
        let t = Temp::new("events");
        write(&mut Disk::new(&t.0).unwrap(), 5000, PLENTY);
        write(&mut Disk::new(&t.0).unwrap(), 8000, PLENTY);
        let ids: Vec<String> = events(&t.0).into_iter().map(|e| e.event_id).collect();
        assert_eq!(ids, vec!["5000-b1", "8000-b1"]);
    }
}
