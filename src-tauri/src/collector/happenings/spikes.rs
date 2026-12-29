//! Spikes (PLAN.md Part 1): a process that stays over a CPU or memory threshold for a while
//! becomes a `spike` city event. One event per spike: it fires once the process has been over the
//! high mark for `SUSTAIN_MS`, and can fire again only after it drops under the low mark.
//!
//! Thresholds checked on a 3-minute recording of Jeffrey's Mac in ordinary use (BUILD.md log,
//! 2026-12-19, examples/rates_probe): processes peaked at up to 370% CPU but none stayed over 50%
//! for even 5 s, and the biggest used 643 MB, so neither mark fires on an ordinary day; they fire
//! on a real hog (a busy loop, a long compile) or a leak. The frontend mirrors the low marks to know when a spike is over
//! (src/app/data/cityStore.ts), so change both together.

use std::collections::HashMap;

use crate::collector::record::{EventKind, ProcessRecord};

/// CPU spike: at least this share of one core...
pub const CPU_HIGH: f32 = 90.0;
/// ...and over until it drops under this.
pub const CPU_LOW: f32 = 50.0;
/// Memory spike: grows past this (an eighth of a 16 GB Mac) while we watch...
pub const MEM_HIGH: u64 = 2 * 1024 * 1024 * 1024;
/// ...and over until it shrinks under this.
pub const MEM_LOW: u64 = MEM_HIGH / 10 * 8;
/// How long it has to stay over the high mark.
pub const SUSTAIN_MS: u64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Metric {
    Cpu,
    Memory,
}

impl Metric {
    pub fn as_str(self) -> &'static str {
        match self {
            Metric::Cpu => "cpu",
            Metric::Memory => "memory",
        }
    }
}

#[derive(Debug)]
struct Track {
    /// When it went over the high mark.
    since_ms: u64,
    fired: bool,
}

#[derive(Default)]
pub struct SpikeDetector {
    tracks: HashMap<(u32, Metric), Track>,
    /// Memory already over the high mark the first time we saw the process (an app that's simply
    /// big, not one that's growing): not a spike until it drops under the low mark and comes back.
    big_at_start: HashMap<u32, ()>,
    seen: HashMap<u32, ()>,
}

impl SpikeDetector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Call once per tick with every process; returns the spikes that started this tick.
    pub fn update(&mut self, current: &HashMap<u32, ProcessRecord>, now_ms: u64) -> Vec<EventKind> {
        self.tracks.retain(|(pid, _), _| current.contains_key(pid));
        self.big_at_start.retain(|pid, _| current.contains_key(pid));
        self.seen.retain(|pid, _| current.contains_key(pid));
        let mut out = Vec::new();
        let mut pids: Vec<&u32> = current.keys().collect();
        pids.sort();
        for pid in pids {
            let p = &current[pid];
            let first_sight = self.seen.insert(*pid, ()).is_none();
            if let Some(cpu) = p.cpu_percent {
                self.step(*pid, Metric::Cpu, cpu as f64, cpu >= CPU_HIGH, cpu < CPU_LOW, now_ms, &mut out);
            }
            if let Some(mem) = p.memory_bytes {
                if first_sight && mem >= MEM_HIGH {
                    self.big_at_start.insert(*pid, ());
                }
                if mem < MEM_LOW {
                    self.big_at_start.remove(pid);
                }
                let high = mem >= MEM_HIGH && !self.big_at_start.contains_key(pid);
                self.step(*pid, Metric::Memory, mem as f64, high, mem < MEM_LOW, now_ms, &mut out);
            }
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn step(&mut self, pid: u32, metric: Metric, value: f64, high: bool, low: bool, now_ms: u64, out: &mut Vec<EventKind>) {
        let key = (pid, metric);
        if high {
            let t = self.tracks.entry(key).or_insert(Track { since_ms: now_ms, fired: false });
            let held = now_ms.saturating_sub(t.since_ms);
            if !t.fired && held >= SUSTAIN_MS {
                t.fired = true;
                out.push(EventKind::Spike { pid, metric: metric.as_str(), value, sustained_s: held as f64 / 1000.0 });
            }
        } else if low || self.tracks.get(&key).is_some_and(|t| !t.fired) {
            // Under the low mark ends a spike; dipping under the high mark before it fired
            // restarts the clock.
            self.tracks.remove(&key);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collector::record::{District, Kind};

    fn rec(pid: u32, cpu: f32, mem: u64) -> ProcessRecord {
        ProcessRecord {
            pid, ppid: 1, name: "x".into(), exe_path: "/x".into(), kind: Kind::App, district: District::Other,
            group_id: pid, terminal_id: None, container_id: None, cpu_percent: Some(cpu), memory_bytes: Some(mem),
            threads: Some(1), disk_read_bytes_per_s: Some(0), disk_write_bytes_per_s: Some(0),
            started_at_unix_s: Some(1), restricted: false,
        }
    }
    fn world(recs: &[ProcessRecord]) -> HashMap<u32, ProcessRecord> {
        recs.iter().map(|r| (r.pid, r.clone())).collect()
    }
    const MB: u64 = 1024 * 1024;

    /// Runs one process through a series of (cpu, mem) readings 1 s apart; returns the seconds
    /// at which spikes fired, with their metric.
    fn run(readings: &[(f32, u64)]) -> Vec<(u64, &'static str)> {
        let mut d = SpikeDetector::new();
        let mut fired = Vec::new();
        for (s, (cpu, mem)) in readings.iter().enumerate() {
            for e in d.update(&world(&[rec(7, *cpu, *mem)]), s as u64 * 1000) {
                let EventKind::Spike { metric, pid, sustained_s, .. } = e else { panic!() };
                assert_eq!(pid, 7);
                assert!(sustained_s >= 10.0);
                fired.push((s as u64, metric));
            }
        }
        fired
    }

    #[test]
    fn cpu_spike_fires_once_after_ten_seconds_over() {
        let r: Vec<_> = (0..30).map(|_| (150.0, 100 * MB)).collect();
        assert_eq!(run(&r), vec![(10, "cpu")]);
    }

    #[test]
    fn a_dip_before_it_fires_restarts_the_clock() {
        let mut r: Vec<_> = (0..8).map(|_| (150.0, 100 * MB)).collect();
        r.push((70.0, 100 * MB)); // under the high mark, over the low one
        r.extend((0..12).map(|_| (150.0, 100 * MB)));
        assert_eq!(run(&r), vec![(19, "cpu")]);
    }

    #[test]
    fn fires_again_only_after_dropping_under_the_low_mark() {
        let mut r: Vec<_> = (0..12).map(|_| (150.0, 100 * MB)).collect();
        r.extend((0..3).map(|_| (60.0, 100 * MB))); // still a spike (hysteresis)
        r.extend((0..12).map(|_| (150.0, 100 * MB))); // same spike, no new event
        r.push((10.0, 100 * MB)); // over
        r.extend((0..11).map(|_| (150.0, 100 * MB)));
        assert_eq!(run(&r), vec![(10, "cpu"), (38, "cpu")]);
    }

    #[test]
    fn memory_spike_needs_growth_not_just_a_big_app() {
        // Already 3 GB when first seen: just big.
        let big: Vec<_> = (0..30).map(|_| (1.0, 3 * 1024 * MB)).collect();
        assert!(run(&big).is_empty());
        // Grows from 1 GB past 2 GB while we watch: a spike.
        let mut grow: Vec<_> = (0..3).map(|_| (1.0, 1024 * MB)).collect();
        grow.extend((0..15).map(|_| (1.0, 2500 * MB)));
        assert_eq!(run(&grow), vec![(13, "memory")]);
    }

    #[test]
    fn restricted_processes_never_spike_and_exits_forget() {
        let mut d = SpikeDetector::new();
        let mut r = rec(9, 0.0, 0);
        r.cpu_percent = None;
        r.memory_bytes = None;
        for s in 0..20 {
            assert!(d.update(&world(&[r.clone()]), s * 1000).is_empty());
        }
        for s in 0..5 {
            d.update(&world(&[rec(8, 150.0, MB)]), s * 1000);
        }
        d.update(&HashMap::new(), 6000);
        assert!(d.tracks.is_empty());
    }

    #[test]
    fn spike_json_matches_the_contract() {
        let e = crate::collector::record::CityEvent {
            event_id: "s1".into(),
            at_unix_ms: 5,
            kind: EventKind::Spike { pid: 7, metric: "cpu", value: 150.0, sustained_s: 10.0 },
        };
        let j = serde_json::to_value(&e).unwrap();
        assert_eq!(j["type"], "spike");
        assert_eq!(j["metric"], "cpu");
        assert_eq!(j["pid"], 7);
        assert_eq!(j["sustained_s"], 10.0);
    }
}
