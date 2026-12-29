//! The last 24 hours, for the `history_*` commands: the last 10 minutes in memory at every tick,
//! everything before that on disk every 5 s. Runs on its own thread and only looks at what the
//! collector already read.

pub mod disk;
pub mod line;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;

use super::record::{CityEvent, FeatureOff};
use super::{Handle, Latest, TICK, now_ms};
use disk::{Disk, KEEP_MS, Moment};
use line::{Frame, Line, State};

const DISK_EVERY_MS: u64 = 5000;
const MEMORY_MS: u64 = 10 * 60_000;
/// Memory is cut into stretches that each start with a key line, so old ones can be dropped.
const STRETCH_MS: u64 = 60_000;
/// Farther than this from any saved moment is a gap: asleep, or the app was closed.
const GAP_MS: u64 = 30_000;

/// CONTRACTS.md `history_range`.
#[derive(Debug, Clone, Serialize)]
pub struct Range {
    pub from_unix_ms: Option<u64>,
    pub to_unix_ms: Option<u64>,
    /// The stretches that were saved; between them the Mac slept or the app was closed.
    pub saved: Vec<(u64, u64)>,
    pub events: Vec<CityEvent>,
}

struct Stretch {
    start: u64,
    last: u64,
    /// JSON text: a tenth of the memory the parsed lines would take.
    lines: Vec<String>,
}

#[derive(Default)]
struct Recent {
    stretches: VecDeque<Stretch>,
    state: State,
    events: VecDeque<CityEvent>,
}

pub struct History {
    dir: Option<PathBuf>,
    recent: Mutex<Recent>,
    disk: Mutex<Saving>,
}

/// The files being written, and what's waiting to go in them.
#[derive(Default)]
struct Saving {
    disk: Option<Disk>,
    unsaved: Vec<CityEvent>,
    /// Goes up with each wipe, so a moment copied before one is never saved after it.
    wipes: u64,
}

impl History {
    /// `dir`: where the files go, or `None` to remember only the last 10 minutes.
    pub fn new(dir: Option<PathBuf>) -> Self {
        let events = dir.as_deref().map(disk::events).unwrap_or_default().into();
        Self { dir, recent: Mutex::new(Recent { events, ..Default::default() }), disk: Mutex::default() }
    }

    fn recent(&self) -> MutexGuard<'_, Recent> {
        self.recent.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn saving(&self) -> MutexGuard<'_, Saving> {
        self.disk.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Forgets everything saved, in memory and on disk, for good. Recording goes on from empty.
    pub fn wipe(&self) -> Result<(), String> {
        let mut s = self.saving();
        s.wipes += 1;
        s.unsaved.clear();
        *self.recent() = Recent::default();
        s.disk.as_mut().map_or(Ok(()), Disk::wipe).map_err(|e| format!("some of it couldn't be deleted ({e})"))
    }

    /// Saves a moment copied while there had been `wipes` wipes. None when it's out of date or
    /// nothing is being saved.
    fn save(&self, m: &Moment, wipes: u64) -> Option<std::io::Result<bool>> {
        let mut s = self.saving();
        if s.wipes != wipes {
            return None;
        }
        let events = std::mem::take(&mut s.unsaved);
        let d = s.disk.as_mut()?;
        Some(d.write(m, &events, m.vitals.and_then(|v| v.disk_free_bytes)).map(|()| d.paused))
    }

    /// Adds one moment to memory.
    fn note(&self, at: u64, l: &Latest, new_events: &[CityEvent]) {
        let mut r = self.recent();
        let key = r.stretches.back().is_none_or(|s| at < r.state.at || at - s.start >= STRETCH_MS || at - r.state.at > GAP_MS);
        let line = r.state.advance(at, key, &l.records, l.vitals.as_ref(), l.connections.as_ref());
        if key {
            r.stretches.push_back(Stretch { start: at, last: at, lines: Vec::new() });
        }
        if let (Ok(text), Some(s)) = (serde_json::to_string(&line), r.stretches.back_mut()) {
            s.lines.push(text);
            s.last = at;
        }
        while r.stretches.get(1).is_some_and(|s| s.start + MEMORY_MS < at) {
            r.stretches.pop_front();
        }
        r.events.extend(new_events.iter().cloned());
        while r.events.front().is_some_and(|e| e.at_unix_ms + KEEP_MS < at) {
            r.events.pop_front();
        }
    }

    pub fn range(&self) -> Range {
        let r = self.recent();
        let mut all = self.dir.as_deref().map(disk::spans).unwrap_or_default();
        let ends = r.stretches.iter().skip(1).map(|s| s.start).chain([r.state.at]);
        // A stretch in memory runs until the next one, unless that came much later.
        all.extend(r.stretches.iter().zip(ends).map(|(s, end)| (s.start, if end - s.start > STRETCH_MS + GAP_MS { s.last } else { end })));
        all.sort_unstable();
        let mut saved: Vec<(u64, u64)> = Vec::new();
        for (from, to) in all {
            match saved.last_mut() {
                Some(l) if from <= l.1 + GAP_MS => l.1 = l.1.max(to),
                _ => saved.push((from, to)),
            }
        }
        Range { from_unix_ms: saved.first().map(|s| s.0), to_unix_ms: saved.last().map(|s| s.1), saved, events: r.events.iter().cloned().collect() }
    }

    /// The saved moment nearest to `at`.
    pub fn frame(&self, at: u64) -> Option<Frame> {
        pick(self.lines(at, at), &[at], u64::MAX).pop()
    }

    /// Up to `max` moments evenly spread from `from` to `to`; none inside gaps.
    pub fn frames(&self, from: u64, to: u64, max: usize) -> Vec<Frame> {
        let n = max.clamp(1, 600) as u64;
        let step = to.saturating_sub(from) as f64 / (n - 1).max(1) as f64;
        let targets: Vec<u64> = (0..n).map(|i| from + (i as f64 * step).round() as u64).collect();
        pick(self.lines(from, to), &targets, GAP_MS)
    }

    /// Every saved line that could be nearest to a moment between `from` and `to`, in order. Each
    /// file is read only when it's reached.
    fn lines(&self, from: u64, to: u64) -> impl Iterator<Item = Line> {
        let (memory_start, recent) = {
            let r = self.recent();
            let start = r.stretches.front().map_or(u64::MAX, |s| s.start);
            // From the stretch before `from` to the one after `to`.
            let first = r.stretches.iter().rposition(|s| s.start <= from).unwrap_or(0);
            let last = r.stretches.iter().position(|s| s.start > to).map_or(r.stretches.len(), |i| i + 1);
            (start, r.stretches.range(first..last.max(first)).flat_map(|s| s.lines.iter().cloned()).collect::<Vec<_>>())
        };
        let mut files = Vec::new();
        if from < memory_start
            && let Some(d) = self.dir.as_deref()
        {
            let all = disk::starts(d);
            let first = all.iter().rposition(|s| *s <= from).unwrap_or(0);
            let last = all.iter().position(|s| *s > to).map_or(all.len(), |i| i + 1);
            files = all[first.min(last)..last].to_vec();
        }
        let dir = self.dir.clone().unwrap_or_default();
        let old = files.into_iter().flat_map(move |s| disk::lines(&dir, s)).take_while(move |l| l.t < memory_start);
        old.chain(recent.into_iter().filter_map(|t| serde_json::from_str(&t).ok()))
    }
}

/// Plays the lines and keeps the moment nearest to each target (in order), if it's within `limit`.
fn pick(lines: impl Iterator<Item = Line>, targets: &[u64], limit: u64) -> Vec<Frame> {
    let mut state = State::default();
    let mut out: Vec<Frame> = Vec::new();
    let mut todo = targets.iter().copied().peekable();
    let mut keep = |state: &State, t: u64| {
        if state.at > 0 && state.at.abs_diff(t) <= limit && out.last().is_none_or(|f| f.at_unix_ms != state.at) {
            out.push(state.frame());
        }
    };
    for l in lines {
        while let Some(t) = todo.next_if(|t| state.at > 0 && t.abs_diff(state.at) <= t.abs_diff(l.t)) {
            keep(&state, t);
        }
        if todo.peek().is_none() {
            break;
        }
        state.apply(&l);
    }
    for t in todo {
        keep(&state, t);
    }
    out
}

/// Starts recording what `collector` sees. `off` hears about it when nothing can be saved.
pub fn start(collector: Handle, dir: Result<PathBuf, String>, off: impl Fn(FeatureOff) + Send + 'static) -> Arc<History> {
    let say = move |message: String| off(FeatureOff { feature: "history", message });
    let opened = dir.and_then(|d| Disk::new(&d).map(|disk| (d, disk)).map_err(|e| e.to_string()));
    let (dir, disk) = match opened {
        Ok((d, disk)) => (Some(d), Some(disk)),
        Err(e) => {
            say(format!("Can't save history ({e}), so only the last 10 minutes can be rewound."));
            (None, None)
        }
    };
    let history = Arc::new(History::new(dir));
    history.saving().disk = disk;
    let h = history.clone();
    let run = move || {
        let (mut seen, mut last, mut last_disk) = (0u64, None, 0u64);
        loop {
            std::thread::sleep(TICK);
            let at = now_ms();
            let save = at.abs_diff(last_disk) >= DISK_EVERY_MS;
            let wipes = h.saving().wipes;
            let copied = collector.read(|l| {
                if l.records.is_empty() {
                    return None;
                }
                let new = (l.events_seen - seen).min(l.events.len() as u64) as usize;
                seen = l.events_seen;
                let new: Vec<CityEvent> = l.events.range(l.events.len() - new..).cloned().collect();
                h.note(at, l, &new);
                let mut s = h.saving();
                if s.wipes == wipes && s.disk.is_some() {
                    s.unsaved.extend(new);
                }
                // Copied, so the collector never waits for the disk.
                save.then(|| (l.records.clone(), l.vitals.clone(), l.connections.clone()))
            });
            if let Some((records, vitals, connections)) = copied.flatten() {
                last_disk = at;
                let m = Moment { at, records: &records, vitals: vitals.as_ref(), connections: connections.as_ref() };
                let Some(wrote) = h.save(&m, wipes) else { continue };
                let problem = match wrote {
                    Err(e) => Some(format!("Can't save history ({e}).")),
                    Ok(true) => Some("The disk is nearly full, so history isn't being saved until there's more room.".to_string()),
                    Ok(false) => None,
                };
                if last != problem {
                    if let Some(p) = &problem {
                        say(p.clone());
                    }
                    last = problem;
                }
            }
        }
    };
    let _ = std::thread::Builder::new().name("history".into()).spawn(run);
    history
}

/// Bytes the files take, for measuring.
pub fn bytes_on_disk(dir: &Path) -> u64 {
    std::fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()
}

#[cfg(test)]
mod tests {
    use super::line::tests::{city, rec};
    use super::*;
    use crate::collector::record::EventKind;

    fn latest(memory: u64) -> Latest {
        Latest { records: city(&[rec(1, 0.0, memory)]), ..Default::default() }
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("underground-rewind-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    /// 30 minutes from `T0`: a line every second in memory, every 5 s on disk, asleep from
    /// minute 8 to minute 12. Memory in use doubles every minute, so each moment is told apart.
    const T0: u64 = 1_000_000_000;
    fn half_hour(dir: &Path) -> History {
        let mut d = Disk::new(dir).unwrap();
        let h = History::new(Some(dir.to_path_buf()));
        for s in (0..=1800u64).filter(|s| !(480..720).contains(s)) {
            let (at, l) = (T0 + s * 1000, latest(1 << (s / 60)));
            let e = CityEvent { event_id: format!("e{s}"), at_unix_ms: at, kind: EventKind::DiskLow { disk_free_bytes: 1 } };
            let new = if s % 600 == 0 { vec![e] } else { vec![] };
            h.note(at, &l, &new);
            if s % 5 == 0 {
                d.write(&Moment { at, records: &l.records, vitals: None, connections: None }, &new, None).unwrap();
            }
        }
        h
    }

    fn seen(f: &Frame) -> (u64, u64) {
        ((f.at_unix_ms - T0) / 1000, f.processes[0].memory_bytes.unwrap())
    }

    #[test]
    fn any_moment_can_be_asked_for() {
        let dir = temp("any");
        let h = half_hour(&dir);
        let at = |s: u64| seen(&h.frame(T0 + s * 1000).unwrap());
        assert_eq!(at(0), (0, 1), "from disk");
        assert_eq!(at(63), (65, 2), "the nearest of every 5 s");
        assert_eq!(at(1799), (1799, 1 << 29), "every tick for the last 10 minutes");
        assert_eq!(at(9999), (1800, 1 << 30), "past the end is now");
        assert_eq!(seen(&h.frame(5).unwrap()), (0, 1), "before the start is the start");
        assert_eq!((at(490).0, at(700).0), (475, 720), "asleep: the nearer edge of the gap");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn memory_and_disk_meet_without_a_seam() {
        let dir = temp("seam");
        let h = half_hour(&dir);
        let start = h.recent().stretches.front().unwrap().start;
        for off in -15i64..15 {
            let at = start.saturating_add_signed(off * 1000);
            let f = h.frame(at).unwrap();
            assert!(f.at_unix_ms.abs_diff(at) <= 3000, "asked {at}, got {}", f.at_unix_ms);
            let s = (f.at_unix_ms - T0) / 1000;
            assert_eq!(f.processes[0].memory_bytes, Some(1 << (s / 60)));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_whole_stretch_evenly_with_the_gap_left_out() {
        let dir = temp("even");
        let h = half_hour(&dir);
        let f = h.frames(T0, T0 + 1_800_000, 31);
        let times: Vec<u64> = f.iter().map(|f| seen(f).0 / 60).collect();
        // Minute 8 is 5 s past the last moment before the gap, near enough to show it.
        assert_eq!(times, [0, 1, 2, 3, 4, 5, 6, 7, 7].into_iter().chain(12..=30).collect::<Vec<_>>());
        for x in &f {
            let (s, m) = seen(x);
            assert_eq!(m, 1 << (s / 60));
        }
        assert!(h.frames(T0 + 520_000, T0 + 600_000, 5).is_empty(), "nothing is made up inside a gap");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_launch_still_has_the_old_one() {
        let dir = temp("relaunch");
        let r = half_hour(&dir).range();
        assert_eq!(r.from_unix_ms, Some(T0));
        assert_eq!(r.events.iter().map(|e| e.event_id.as_str()).collect::<Vec<_>>(), ["e0", "e1200", "e1800"]);
        let h = History::new(Some(dir.clone()));
        assert_eq!(h.range().events.len(), 3);
        assert_eq!(seen(&h.frame(T0 + 1_795_000).unwrap()), (1795, 1 << 29));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_sleep_splits_what_was_saved() {
        let h = History::new(None);
        for s in (0..=300u64).filter(|s| !(100..200).contains(s)) {
            h.note(T0 + s * 1000, &latest(1), &[]);
        }
        assert_eq!(h.range().saved, vec![(T0, T0 + 99_000), (T0 + 200_000, T0 + 300_000)]);
    }

    #[test]
    fn wiping_leaves_nothing_and_a_save_in_progress_puts_nothing_back() {
        let dir = temp("wipe");
        let h = half_hour(&dir);
        h.saving().disk = Some(Disk::new(&dir).unwrap());
        std::fs::write(dir.join("notes.txt"), "not ours").unwrap();
        assert!(h.frame(T0).is_some());
        let before = h.saving().wipes;
        h.wipe().unwrap();
        let r = h.range();
        assert_eq!((r.from_unix_ms, r.to_unix_ms, r.saved.len(), r.events.len()), (None, None, 0, 0));
        assert!(h.frame(T0).is_none());
        let l = latest(5);
        let m = Moment { at: T0 + 2_000_000, records: &l.records, vitals: None, connections: None };
        assert!(h.save(&m, before).is_none());
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, vec!["notes.txt"]);
        // And it goes on from empty.
        h.note(m.at, &l, &[]);
        assert!(h.save(&m, before + 1).unwrap().is_ok());
        assert_eq!(h.range().from_unix_ms, Some(m.at));
        assert_eq!(disk::starts(&dir), vec![m.at]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn nothing_saved_yet_is_nothing() {
        let h = History::new(None);
        assert!(h.frame(5).is_none() && h.frames(0, 10, 3).is_empty() && h.range().from_unix_ms.is_none());
    }
}
