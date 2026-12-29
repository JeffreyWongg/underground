//! Reads the system.
//!
//! v1 reads processes from libproc (`procs.rs`) 5 times a second and turns them into the
//! docs/CONTRACTS.md `snapshot` and `delta`, plus `city_event`s (builds, crashes, spikes, Docker
//! containers). It never reads environment variables, and reads command-line arguments only where `builds.rs` says (a few, for
//! JavaScript tools, to tell `npm install` from `npm run dev`; never kept or sent).

/// What's running: reading processes, sorting them into districts, and finding what changed.
pub mod processes {
    pub mod details;
    pub mod diff;
    pub mod districts;
    pub mod procs;
    pub mod terminals;
}
/// Things that happen: the detectors behind the city events.
pub mod happenings {
    pub mod builds;
    pub mod crashes;
    pub mod docker;
    pub mod spikes;
}
/// The machine itself: temperatures, power, battery, memory, disk, cores.
pub mod sensors {
    pub mod cores;
    pub mod power;
    pub mod smc;
    pub mod vitals;
}
/// Who the Mac talks to, and how much.
pub mod net {
    pub mod countries;
    pub mod geo;
    pub mod network;
    pub mod sockets;
    pub mod traffic;
}
pub mod history;
pub mod record;
pub mod watches;

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use processes::procs::{ProcReader, Raw};
use sensors::cores::CoreReader;
use happenings::builds::BuildDetector;
use happenings::crashes::{CrashReport, CrashWatcher};
use happenings::docker::{self, Containers, DockerWatcher};
use happenings::spikes::SpikeDetector;
use happenings::builds;
use net::network;
use processes::details;
use processes::diff;
use processes::districts;
use processes::terminals;
use sensors::vitals;
use record::{CityEvent, Delta, District, EventKind, FeatureOff, Kind, ProcessRecord, Snapshot, Vitals};

/// One tick every 200 ms (5 Hz).
pub const TICK: Duration = Duration::from_millis(200);

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub struct Collector {
    reader: ProcReader,
    tick: u64,
    /// What the frontend has been told, field by field.
    sent: HashMap<u32, ProcessRecord>,
    builds: BuildDetector<ArgsReader>,
    events: Vec<CityEvent>,
    latest: Arc<Mutex<Latest>>,
    crashes: Option<CrashWatcher>,
    /// Features that couldn't start, reported once.
    off: Vec<FeatureOff>,
    /// Processes that exited recently: pid -> (name, when), to match crash reports to buildings.
    exits: HashMap<u32, (String, u64)>,
    crash_ids: u64,
    spikes: SpikeDetector,
    spike_ids: u64,
    docker: Option<DockerWatcher>,
    containers: Containers,
    container_ids: u64,
}

/// A crash report names a process that died a moment ago (ReportCrash takes a second or more to
/// write it). Match it to a building that exited within this window.
const CRASH_MATCH_MS: u64 = 30_000;

/// The newest tick and recent city events, shared with the `process_details` command.
#[derive(Default)]
pub struct Latest {
    pub records: HashMap<u32, ProcessRecord>,
    pub events: VecDeque<CityEvent>,
    /// The newest `connections`, for `process_details`.
    pub connections: Option<network::Connections>,
    /// The newest `vitals`, for history.
    pub vitals: Option<Vitals>,
    /// How many events there have been, so a reader can tell which of `events` are new to it.
    pub events_seen: u64,
}

impl Latest {
    /// Keeps a city event for `process_details`, why chains and notices.
    pub fn remember(&mut self, e: &CityEvent) {
        if self.events.len() == RECENT_EVENTS {
            self.events.pop_front();
        }
        self.events.push_back(e.clone());
        self.events_seen += 1;
    }
}

/// How many city events `process_details` can look back through.
const RECENT_EVENTS: usize = 500;

type ArgsReader = fn(u32) -> Option<Vec<String>>;

fn js_args(pid: u32) -> Option<Vec<String>> {
    builds::read_args(pid, builds::ARGS_TO_READ)
}

impl Default for Collector {
    fn default() -> Self {
        Self::new()
    }
}

impl Collector {
    pub fn new() -> Self {
        let mut reader = ProcReader::new();
        // CPU and disk rates need two readings; take the first now.
        reader.read();
        let mut off = Vec::new();
        let crashes = match CrashWatcher::default_dir().ok_or("no home folder".to_string()).and_then(|d| CrashWatcher::start(&d)) {
            Ok(w) => Some(w),
            Err(e) => {
                off.push(FeatureOff { feature: "crashes", message: format!("Can't watch crash reports ({e}), so crashes won't show.") });
                None
            }
        };
        // Docker is optional: say so once if it isn't running at start, and pick it up if it
        // starts later.
        if docker::socket_path().and_then(|p| docker::list(&p).ok()).is_none() {
            off.push(FeatureOff { feature: "docker", message: "Docker isn't running, so containers aren't shown as compounds.".into() });
        }
        Self {
            reader,
            tick: 0,
            sent: HashMap::new(),
            builds: BuildDetector::new(js_args),
            events: Vec::new(),
            latest: Arc::default(),
            crashes,
            off,
            exits: HashMap::new(),
            crash_ids: 0,
            spikes: SpikeDetector::new(),
            spike_ids: 0,
            docker: Some(DockerWatcher::start()),
            containers: Containers::default(),
            container_ids: 0,
        }
    }

    fn read(&mut self) -> HashMap<u32, ProcessRecord> {
        let current = build_records(&self.reader.read());
        let now = now_ms();
        let mut events = self.builds.update(&current, now);
        // Before the crash reports: a program and its report can show up gone and written in the same tick.
        self.note_exits(&current, now);
        if let Some(w) = self.crashes.as_mut() {
            let reports = w.poll();
            events.extend(reports.into_iter().map(|r| self.crash_event(r, &current, now)));
        }
        for kind in self.spikes.update(&current, now) {
            self.spike_ids += 1;
            events.push(CityEvent { event_id: format!("s{}", self.spike_ids), at_unix_ms: now, kind });
        }
        if let Some(list) = self.docker.as_ref().and_then(DockerWatcher::poll) {
            for kind in self.containers.update(list) {
                events.push(self.container_event(kind, now));
            }
        }
        if let Ok(mut l) = self.latest.lock() {
            l.records = current.clone();
            for e in &events {
                l.remember(e);
            }
        }
        self.events.extend(events);
        current
    }

    /// Remembers who left since the last tick, for `CRASH_MATCH_MS`.
    fn note_exits(&mut self, current: &HashMap<u32, ProcessRecord>, now: u64) {
        if let Ok(l) = self.latest.lock() {
            for (pid, r) in l.records.iter().filter(|(pid, _)| !current.contains_key(pid)) {
                self.exits.insert(*pid, (r.name.clone(), now));
            }
        }
        self.exits.retain(|_, (_, at)| now.saturating_sub(*at) <= CRASH_MATCH_MS);
    }

    fn crash_event(&mut self, r: CrashReport, current: &HashMap<u32, ProcessRecord>, now: u64) -> CityEvent {
        let same = |name: &str| name.eq_ignore_ascii_case(&r.process_name);
        let pid = r.pid.filter(|pid| {
            current.get(pid).is_some_and(|p| same(&p.name)) || self.exits.get(pid).is_some_and(|(n, _)| same(n))
        });
        self.crash_ids += 1;
        CityEvent {
            event_id: format!("c{}", self.crash_ids),
            at_unix_ms: now,
            kind: EventKind::Crash { process_name: r.process_name, pid, report_path: r.report_path },
        }
    }

    fn container_event(&mut self, kind: EventKind, now: u64) -> CityEvent {
        self.container_ids += 1;
        CityEvent { event_id: format!("d{}", self.container_ids), at_unix_ms: now, kind }
    }

    /// Features that couldn't start (sent once, at start).
    pub fn take_feature_off(&mut self) -> Vec<FeatureOff> {
        std::mem::take(&mut self.off)
    }

    /// City events found since the last call (send them after the snapshot or delta, so the
    /// frontend already has the building they refer to).
    pub fn take_events(&mut self) -> Vec<CityEvent> {
        std::mem::take(&mut self.events)
    }

    /// A full picture. Also resets what the frontend is assumed to know.
    pub fn snapshot(&mut self) -> Snapshot {
        let current = self.read();
        self.sent = current.clone();
        // The frontend starts from scratch on a snapshot: tell it again which containers run.
        // (Any ups this read found are already in the list; drop them so none goes out twice.)
        self.events.retain(|e| !matches!(e.kind, EventKind::ContainerUp { .. }));
        let now = now_ms();
        for kind in self.containers.announce_all() {
            let e = self.container_event(kind, now);
            self.events.push(e);
        }
        let mut processes: Vec<ProcessRecord> = current.into_values().collect();
        processes.sort_by_key(|p| p.pid);
        Snapshot { tick: self.tick, at_unix_ms: now_ms(), processes }
    }

    /// What changed since the last snapshot or delta, or `None` if nothing did. The tick
    /// number advances only when a delta is sent, so the frontend can treat any jump as a gap.
    pub fn tick(&mut self) -> Option<Delta> {
        let current = self.read();
        let delta = diff::diff(&mut self.sent, &current, self.tick + 1, now_ms());
        if delta.is_empty() {
            return None;
        }
        self.tick += 1;
        Some(delta)
    }

    pub fn tick_number(&self) -> u64 {
        self.tick
    }
}

/// What the background loop hands to whoever forwards it to the frontend (the shell).
pub enum Output {
    Snapshot(Snapshot),
    Delta(Delta),
    Vitals(Vitals),
    CityEvent(CityEvent),
    FeatureOff(FeatureOff),
    Connections(network::Connections),
    /// A watch the user set matched.
    WatchFired(Box<watches::WatchFired>),
}

/// Vitals go out every this many ticks (5 ticks of 200 ms: about once a second).
const VITALS_EVERY: u64 = 5;

/// Total physical memory (sysctl hw.memsize), read once.
fn memory_total_bytes() -> Option<u64> {
    let name = std::ffi::CString::new("hw.memsize").ok()?;
    let mut v: u64 = 0;
    let mut len = std::mem::size_of::<u64>();
    // SAFETY: a 64-bit integer sysctl into a buffer of `len` bytes.
    let r = unsafe { libc::sysctlbyname(name.as_ptr(), &mut v as *mut u64 as *mut std::ffi::c_void, &mut len, std::ptr::null_mut(), 0) };
    (r == 0 && len == std::mem::size_of::<u64>()).then_some(v)
}

/// Asks the running loop for a fresh snapshot (the `resync` command).
#[derive(Clone)]
pub struct Handle {
    resync: mpsc::Sender<()>,
    latest: Arc<Mutex<Latest>>,
    watches: Arc<Mutex<watches::Engine>>,
}

impl Handle {
    /// The watch rule engine, for the watch commands.
    pub fn watches(&self) -> std::sync::MutexGuard<'_, watches::Engine> {
        self.watches.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn resync(&self) {
        let _ = self.resync.send(());
    }

    /// The `process_details` command: the newest record for `pid`, or `None` if it isn't running.
    pub fn process_details(&self, pid: u32) -> Option<details::ProcessDetails> {
        let l = self.latest.lock().ok()?;
        details::details(&l, pid)
    }

    /// Reads the collector's newest state (for the guide's why chains). `None` if the lock is poisoned.
    pub fn read<T>(&self, f: impl FnOnce(&Latest) -> T) -> Option<T> {
        let l = self.latest.lock().ok()?;
        Some(f(&l))
    }
}

/// Starts the tick loop on its own thread: a snapshot first, then a delta every `TICK` that
/// something changed, and a new snapshot whenever `Handle::resync` is called. Stops when
/// `emit` returns false.
pub fn spawn(mut emit: impl FnMut(Output) -> bool + Send + 'static) -> Handle {
    let (tx, rx) = mpsc::channel::<()>();
    let c = Collector::new();
    let latest = c.latest.clone();
    let watches = Arc::new(Mutex::new(watches::Engine::default()));
    let engine = watches.clone();
    std::thread::Builder::new()
        .name("collector".into())
        .spawn(move || {
            let mut c = c;
            let mut cores = CoreReader::new();
            let memory_total = memory_total_bytes();
            let mut n: u64 = 0;
            let mut vital_events = vitals::VitalsEvents::default();
            let (mut sensors, problems) = vitals::SensorWatcher::start();
            if !problems.is_empty() {
                let message = format!("Some vitals can't be read ({}); the weather follows CPU load where temperatures are missing.", problems.join("; "));
                let _ = emit(Output::FeatureOff(FeatureOff { feature: "vitals", message }));
            }
            let mut vital_ids: u64 = 0;
            let (mut net, net_off) = network::Network::start();
            for (feature, message) in net_off {
                let _ = emit(Output::FeatureOff(FeatureOff { feature, message }));
            }
            std::thread::sleep(TICK);
            if !emit(Output::Snapshot(c.snapshot())) {
                return;
            }
            for f in c.take_feature_off() {
                if !emit(Output::FeatureOff(f)) {
                    return;
                }
            }
            let mut next = Instant::now() + TICK;
            let mut last_vitals: Option<Vitals> = None;
            let mut moved = None;
            loop {
                std::thread::sleep(next.saturating_duration_since(Instant::now()));
                next += TICK;
                // Fell far behind (machine asleep, debugger)? Don't burst to catch up.
                if next < Instant::now() {
                    next = Instant::now() + TICK;
                }
                let out = if rx.try_iter().count() > 0 {
                    Some(Output::Snapshot(c.snapshot()))
                } else {
                    c.tick().map(Output::Delta)
                };
                if let Some(out) = out
                    && !emit(out)
                {
                    return;
                }
                let mut fired = Vec::new();
                for e in c.take_events() {
                    fired.extend(watch(&engine, &c, |w, l| w.on_event(&e, &l.records)));
                    if !emit(Output::CityEvent(e)) {
                        return;
                    }
                }
                let traffic: Option<Vec<watches::Moved>> = moved.take();
                fired.extend(watch(&engine, &c, |w, l| w.tick(now_ms(), &l.records, last_vitals.as_ref(), traffic.as_deref())));
                n += 1;
                if n.is_multiple_of(VITALS_EVERY) {
                    let r = vitals::read();
                    let now = now_ms();
                    for kind in vital_events.update(&r) {
                        vital_ids += 1;
                        let e = CityEvent { event_id: format!("v{vital_ids}"), at_unix_ms: now, kind };
                        if let Ok(mut l) = c.latest.lock() {
                            l.remember(&e);
                        }
                        fired.extend(watch(&engine, &c, |w, l| w.on_event(&e, &l.records)));
                        if !emit(Output::CityEvent(e)) {
                            return;
                        }
                    }
                    let sn = sensors.latest().clone();
                    let sr = sn.smc;
                    let v = Vitals {
                        at_unix_ms: now,
                        cpu_temp_c: sr.cpu_temp_c,
                        gpu_temp_c: sr.gpu_temp_c,
                        fan_rpm: sr.fan_rpm,
                        cpu_power_w: sn.power.cpu_w,
                        gpu_power_w: sn.power.gpu_w,
                        cpu_cores: cores.read(),
                        memory_total_bytes: memory_total,
                        memory_used_bytes: r.memory_used_bytes,
                        memory_pressure: r.memory_pressure.map(|p| p.as_str().to_string()),
                        battery_percent: r.battery_percent,
                        on_charger: r.on_charger,
                        disk_free_bytes: r.disk_free_bytes,
                        disk_total_bytes: r.disk_total_bytes,
                    };
                    last_vitals = Some(v.clone());
                    if let Ok(mut l) = c.latest.lock() {
                        l.vitals = Some(v.clone());
                    }
                    if !emit(Output::Vitals(v)) {
                        return;
                    }
                    let pids: Vec<u32> = latest_pids(&c);
                    let conns = net.read(pids, now);
                    if let Ok(mut l) = c.latest.lock() {
                        l.connections = Some(conns.clone());
                    }
                    moved = net.take_moved();
                    if !emit(Output::Connections(conns)) {
                        return;
                    }
                }
                for f in fired {
                    if !emit(Output::WatchFired(Box::new(f))) {
                        return;
                    }
                }
            }
        })
        .expect("spawn collector thread");
    Handle { resync: tx, latest, watches }
}

/// Runs the watch engine against the newest records. Nothing fires if either lock is poisoned.
fn watch(
    engine: &Mutex<watches::Engine>,
    c: &Collector,
    f: impl FnOnce(&mut watches::Engine, &Latest) -> Vec<watches::WatchFired>,
) -> Vec<watches::WatchFired> {
    match (engine.lock(), c.latest.lock()) {
        (Ok(mut w), Ok(l)) => f(&mut w, &l),
        _ => Vec::new(),
    }
}

fn latest_pids(c: &Collector) -> Vec<u32> {
    c.latest.lock().map(|l| l.records.keys().copied().collect()).unwrap_or_default()
}

/// Builds contract records: classifies each process, then gives children their top-level app's
/// group and district. Pure, so it can be tested without a live system.
fn build_records(raws: &[Raw]) -> HashMap<u32, ProcessRecord> {
    let by_pid: HashMap<u32, &Raw> = raws.iter().map(|r| (r.pid, r)).collect();

    // Top-level ancestor below launchd (pid 1) / kernel (pid 0). Bounded walk in case of cycles.
    let top = |pid: u32| -> u32 {
        let mut cur = pid;
        for _ in 0..64 {
            match by_pid.get(&cur) {
                Some(r) if r.ppid > 1 && by_pid.contains_key(&r.ppid) => cur = r.ppid,
                _ => break,
            }
        }
        cur
    };

    let nodes: Vec<terminals::Node> =
        raws.iter().map(|r| terminals::Node { pid: r.pid, ppid: r.ppid, exe: &r.exe, name: &r.name }).collect();
    let terminal = terminals::terminal_ids(&nodes);

    let own: HashMap<u32, (Kind, District)> = raws
        .iter()
        .map(|r| (r.pid, districts::classify(&r.exe, &r.name, r.uid == Some(0))))
        .collect();

    raws.iter()
        .map(|r| {
            let (own_kind, own_district) = own[&r.pid];
            let group = top(r.pid);
            let district = if group == r.pid { own_district } else { own[&group].1 };
            // macOS refuses task info for processes we may not inspect (root-owned, sandboxed).
            let restricted = r.memory_bytes.is_none();
            let kind = if restricted { Kind::Restricted } else { own_kind };
            let rec = ProcessRecord {
                pid: r.pid,
                ppid: r.ppid,
                name: r.name.clone(),
                exe_path: r.exe.clone(),
                kind,
                district,
                group_id: group,
                terminal_id: terminal.get(&r.pid).copied(),
                container_id: None,
                cpu_percent: r.cpu_percent.map(|c| (c * 10.0).round() / 10.0),
                memory_bytes: r.memory_bytes,
                threads: r.threads,
                disk_read_bytes_per_s: r.disk_read_bytes_per_s,
                disk_write_bytes_per_s: r.disk_write_bytes_per_s,
                started_at_unix_s: r.started_at_unix_s,
                restricted,
            };
            (r.pid, rec)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(pid: u32, ppid: u32, exe: &str) -> Raw {
        Raw {
            pid, ppid, name: exe.rsplit('/').next().unwrap().into(), exe: exe.into(), uid: Some(501),
            cpu_percent: Some(1.26), memory_bytes: Some(1000), threads: Some(4),
            disk_read_bytes_per_s: Some(20000), disk_write_bytes_per_s: Some(0), started_at_unix_s: Some(1),
        }
    }

    #[test]
    fn children_inherit_their_apps_group_and_district() {
        let raws = vec![
            raw(1, 0, "/sbin/launchd"),
            raw(100, 1, "/Applications/Visual Studio Code.app/Contents/MacOS/Electron"),
            raw(101, 100, "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper"),
            raw(102, 101, "/usr/bin/python3"),
            raw(200, 1, "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal"),
            raw(201, 200, "/usr/bin/login"),
            raw(202, 201, "/bin/zsh"),
            raw(300, 1, "/usr/libexec/logd"),
        ];
        let recs = build_records(&raws);
        assert_eq!(recs[&102].group_id, 100);
        assert_eq!(recs[&102].district, District::Dev);
        assert_eq!(recs[&202].group_id, 200);
        assert_eq!(recs[&202].district, District::Dev, "a shell inside Terminal is in the dev district");
        assert_eq!(recs[&201].district, District::Dev, "/usr/bin/login under Terminal inherits too");
        assert_eq!(recs[&300].group_id, 300);
        assert_eq!(recs[&300].district, District::System);
        assert_eq!(recs[&1].group_id, 1);
    }

    #[test]
    fn unreadable_processes_are_restricted_with_nulls() {
        let mut root = raw(50, 1, "/usr/libexec/securityd");
        root.uid = Some(0);
        root.cpu_percent = None;
        root.memory_bytes = None;
        root.threads = None;
        let mut hidden = raw(51, 1, "");
        hidden.name = "kernel_task".into();
        hidden.memory_bytes = None;
        hidden.cpu_percent = None;
        let recs = build_records(&[root, hidden]);
        for pid in [50, 51] {
            let r = &recs[&pid];
            assert!(r.restricted);
            assert_eq!(r.kind, Kind::Restricted);
            assert_eq!(r.cpu_percent, None);
            assert_eq!(r.memory_bytes, None);
        }
    }

    #[test]
    fn cpu_is_rounded_to_a_tenth() {
        let recs = build_records(&[raw(7, 1, "/usr/bin/x")]);
        assert_eq!(recs[&7].cpu_percent, Some(1.3));
        assert_eq!(recs[&7].threads, Some(4));
    }

    #[test]
    fn loop_sends_a_snapshot_then_consecutive_deltas_and_resyncs() {
        let (tx, rx) = mpsc::channel();
        let handle = spawn(move |out| tx.send(out).is_ok());
        let first = rx.recv_timeout(Duration::from_secs(5)).expect("snapshot");
        let Output::Snapshot(s) = first else { panic!("first output must be a snapshot") };
        assert!(s.processes.len() > 10, "a real Mac has more than 10 processes");
        assert!(s.processes.iter().any(|p| p.pid == std::process::id()), "sees itself");
        handle.resync();
        let mut last_tick = s.tick;
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut resynced = false;
        while Instant::now() < deadline && !resynced {
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(Output::Delta(d)) => {
                    assert_eq!(d.tick, last_tick + 1, "ticks are consecutive");
                    last_tick = d.tick;
                }
                Ok(Output::Snapshot(_)) => resynced = true,
                Ok(Output::Vitals(_) | Output::CityEvent(_) | Output::FeatureOff(_) | Output::Connections(_) | Output::WatchFired(_)) | Err(_) => {}
            }
        }
        assert!(resynced, "resync produced a snapshot");
    }

    #[test]
    fn crashes_match_a_building_only_by_pid_and_name() {
        let mut c = Collector::new();
        let now = now_ms();
        c.exits.insert(99_001, ("Mail".into(), now));
        let report = |name: &str, pid: u32| CrashReport { process_name: name.into(), pid: Some(pid), report_path: "/r.ips".into() };
        let pid_of = |e: CityEvent| match e.kind {
            EventKind::Crash { pid, .. } => pid,
            _ => panic!("not a crash"),
        };
        let none = HashMap::new();
        assert_eq!(pid_of(c.crash_event(report("Mail", 99_001), &none, now)), Some(99_001), "just exited");
        assert_eq!(pid_of(c.crash_event(report("Notes", 99_001), &none, now)), None, "pid reused by another app");
        assert_eq!(pid_of(c.crash_event(report("Mail", 99_002), &none, now)), None, "never seen");
        let e = c.crash_event(report("Mail", 99_001), &none, now);
        assert!(e.event_id.starts_with('c'));
        let json = serde_json::to_value(&e).unwrap();
        assert_eq!(json["type"], "crash");
        assert_eq!(json["process_name"], "Mail");
        assert_eq!(json["report_path"], "/r.ips");
    }

    #[test]
    fn a_crash_reported_in_the_tick_the_program_leaves_still_matches() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("underground-crash-tick-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut c = Collector::new();
        c.crashes = Some(CrashWatcher::start(&dir).unwrap());
        // Seen on the last tick, gone on this one (no real process has this pid).
        let mut gone = build_records(&[raw(7_000_001, 1, "/usr/bin/x")]);
        gone.get_mut(&7_000_001).unwrap().name = "x".into();
        let mut f = std::fs::File::create(dir.join("x.ips")).unwrap();
        write!(f, "{{\"bug_type\":\"309\"}}\n{{\"pid\":7000001,\"procName\":\"x\"}}").unwrap();
        let mut found = None;
        for _ in 0..50 {
            c.latest.lock().unwrap().records = gone.clone();
            c.exits.clear();
            c.read();
            found = c.take_events().into_iter().find_map(|e| match e.kind {
                EventKind::Crash { pid, .. } => Some(pid),
                _ => None,
            });
            if found.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(found, Some(Some(7_000_001)));
    }

    #[test]
    fn records_never_carry_arguments_or_environment() {
        let recs = build_records(&[raw(7, 1, "/usr/bin/x")]);
        let json = serde_json::to_string(&recs[&7]).unwrap();
        for banned in ["cmd", "args", "argv", "environ", "env"] {
            assert!(!json.contains(&format!("\"{banned}")), "record has a {banned} field: {json}");
        }
    }
}
