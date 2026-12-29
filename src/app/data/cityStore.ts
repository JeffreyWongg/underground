// The live picture of the machine, fed by `snapshot` / `delta` / `city_event`.
// Plain mutable data, not React state: the 3D scene reads it every frame,
// and only the HUD re-renders (a few times a second) through `subscribe`.

import { CityLog, eventText } from "./cityLog";
import type { CityEvent, Connections, Delta, MemoryPressure, ProcessRecord, Snapshot, Vitals, Notice } from "./contracts";

/** A build the city is showing as a construction site (from `build_started` / `build_finished`). */
export interface Build {
  pid: number;
  tool: string;
  /** performance.now() / 1000 when it started and (if it has) finished, on this page's clock. */
  startedAt: number;
  finishedAt: number | null;
  durationS: number | null;
  /** null when macOS won't say (it usually won't: we're not the build's parent). */
  exitStatus: number | null;
}

/** A crash the city is showing as a collapse and then rubble (from `crash`). */
export interface Crash {
  eventId: string;
  /** null when the collector couldn't match it to a building (nothing to collapse). */
  pid: number | null;
  processName: string;
  reportPath: string;
  /** performance.now() / 1000 when it arrived. */
  at: number;
}

/** A process that stayed over a CPU or memory mark (from `spike`); over when it falls back. */
export interface Spike {
  pid: number;
  metric: "cpu" | "memory";
  value: number;
  /** performance.now() / 1000 when it arrived. */
  at: number;
}

/** A running Docker container (from `container_up`), drawn as a walled compound; `downAt` is set by
 * `container_down` and the compound comes down. */
export interface Container {
  id: string;
  name: string;
  image: string;
  /** performance.now() / 1000 when it came up and (if it has) went down. */
  upAt: number;
  downAt: number | null;
}

/** Stopped containers are forgotten after this long (their compound is long gone by then). */
export const CONTAINER_KEEP_S = 10;

/** When a spike is over. Mirrors CPU_LOW / MEM_LOW in src-tauri/src/collector/happenings/spikes.rs. */
export const SPIKE_CPU_LOW = 50;
export const SPIKE_MEM_LOW = Math.floor((2 * 1024 * 1024 * 1024) / 10) * 8;

/** Rubble stays this long, then clears (and the store forgets the crash). */
export const CRASH_KEEP_S = 180;

/** Finished builds are forgotten after this long (their site is long gone by then). */
const BUILD_KEEP_S = 30;
const nowS = () => performance.now() / 1000;

/** What a city event was about (for flying the camera to it). */
export interface EventSubject {
  type: string;
  pid: number | null;
  containerId: string | null;
}

/** How many events' subjects are remembered. */
const EVENT_SUBJECTS_KEEP = 500;

export class CityStore {
  readonly processes = new Map<number, ProcessRecord>();
  /** What just happened, for the dock. */
  readonly log = new CityLog();
  /** Bumps on every change; the scene compares it to know when to re-read. */
  version = 0;
  lastTick = -1;
  /** `at_unix_ms` of the latest snapshot or delta (for the tick-to-screen measurement). */
  lastAtMs = 0;
  memoryPressure: MemoryPressure = "normal";
  /** Latest `vitals`, or null (fixtures, or before the first one arrives). */
  vitals: Vitals | null = null;
  /** Builds by pid: running ones, and finished ones for a little while. */
  readonly builds = new Map<number, Build>();
  /** Recent crashes by event id, oldest first. */
  readonly crashes = new Map<string, Crash>();
  /** Spikes going on now, by pid (one per process: the newest metric wins). */
  readonly spikes = new Map<number, Spike>();
  /** Docker containers by id: running ones, and stopped ones for a little while. */
  readonly containers = new Map<string, Container>();
  /** What each recent city event was about, for the camera: its building, container or crash. */
  readonly eventSubjects = new Map<string, EventSubject>();
  /** The newest `notice`, or null. */
  notice: Notice | null = null;
  /** Notices the card hasn't taken yet: every fired watch, and the newest of the city's own. */
  private unshown: Notice[] = [];
  /** When each watch last fired (unix ms), since the app started. */
  readonly watchFiredAt = new Map<string, number>();
  /** Latest `connections`, or null (no network data yet). */
  connections: Connections | null = null;
  /** Bumps when `connections` changes (the roads re-read only then). */
  connectionsVersion = 0;
  private listeners = new Set<() => void>();

  applySnapshot(s: Snapshot) {
    this.processes.clear();
    for (const p of s.processes) this.processes.set(p.pid, { ...p });
    this.lastTick = s.tick;
    this.lastAtMs = s.at_unix_ms;
    this.builds.clear();
    this.crashes.clear();
    this.spikes.clear();
    // The collector sends `container_up` again for every running container after a snapshot.
    this.containers.clear();
    this.memoryPressure = "normal";
    this.changed();
  }

  /** Returns false on a tick gap, so the caller can `resync`. */
  applyDelta(d: Delta): boolean {
    const gap = this.lastTick >= 0 && d.tick !== this.lastTick + 1;
    for (const pid of d.exited) {
      const p = this.processes.get(pid);
      if (p) this.log.quit(p);
      this.processes.delete(pid);
    }
    for (const p of d.spawned) {
      if (!this.processes.has(p.pid)) this.log.started(p);
      this.processes.set(p.pid, { ...p });
    }
    for (const u of d.updated) {
      const p = this.processes.get(u.pid);
      if (p) Object.assign(p, u);
    }
    this.endSpikes();
    this.lastTick = d.tick;
    this.lastAtMs = d.at_unix_ms;
    this.changed();
    return !gap;
  }

  applyCityEvent(e: CityEvent) {
    const pid = typeof e.pid === "number" ? e.pid : null;
    const who = pid != null ? this.processes.get(pid) : undefined;
    const line = eventText(e, () => who?.name);
    if (line) this.log.add({ ...line, district: who?.district ?? (e.type.startsWith("container") ? "dev" : e.type === "crash" ? this.log.districtOf(String(e.process_name)) : null), pid });
    this.eventSubjects.set(e.event_id, {
      type: e.type,
      pid: typeof e.pid === "number" ? e.pid : null,
      containerId: typeof e.container_id === "string" ? e.container_id : null,
    });
    if (this.eventSubjects.size > EVENT_SUBJECTS_KEEP) this.eventSubjects.delete(this.eventSubjects.keys().next().value!);
    if (e.type === "memory_pressure_changed") {
      const level = e.level as MemoryPressure;
      if (level === "normal" || level === "warn" || level === "critical") this.memoryPressure = level;
      this.changed();
    }
    if (e.type === "build_started" && typeof e.pid === "number") {
      this.builds.set(e.pid, { pid: e.pid, tool: String(e.tool ?? "build"), startedAt: nowS(), finishedAt: null, durationS: null, exitStatus: null });
      this.changed();
    }
    if (e.type === "build_finished" && typeof e.pid === "number") {
      const b = this.builds.get(e.pid);
      if (b) {
        b.finishedAt = nowS();
        b.durationS = typeof e.duration_s === "number" ? e.duration_s : null;
        b.exitStatus = typeof e.exit_status === "number" ? e.exit_status : null;
      }
      const cutoff = nowS() - BUILD_KEEP_S;
      for (const [pid, old] of this.builds) if (old.finishedAt != null && old.finishedAt < cutoff) this.builds.delete(pid);
      this.changed();
    }
    if (e.type === "crash") {
      const cutoff = nowS() - CRASH_KEEP_S;
      for (const [id, old] of this.crashes) if (old.at < cutoff) this.crashes.delete(id);
      this.crashes.set(e.event_id, {
        eventId: e.event_id,
        pid: typeof e.pid === "number" ? e.pid : null,
        processName: String(e.process_name ?? "unknown"),
        reportPath: String(e.report_path ?? ""),
        at: nowS(),
      });
      this.changed();
    }
    if (e.type === "spike" && typeof e.pid === "number" && (e.metric === "cpu" || e.metric === "memory")) {
      this.spikes.set(e.pid, { pid: e.pid, metric: e.metric, value: Number(e.value) || 0, at: nowS() });
      this.changed();
    }
    if ((e.type === "container_up" || e.type === "container_down") && typeof e.container_id === "string") {
      const cutoff = nowS() - CONTAINER_KEEP_S;
      for (const [id, old] of this.containers) if (old.downAt != null && old.downAt < cutoff) this.containers.delete(id);
      const id = e.container_id;
      if (e.type === "container_up") {
        const name = typeof e.container_name === "string" ? e.container_name : id;
        const image = typeof e.image === "string" ? e.image : "";
        const old = this.containers.get(id);
        // Up again while still coming down: start a fresh compound.
        if (!old || old.downAt != null) this.containers.set(id, { id, name, image, upAt: nowS(), downAt: null });
      } else {
        const c = this.containers.get(id);
        if (c && c.downAt == null) c.downAt = nowS();
      }
      this.changed();
    }
    // Other types are handled by later steps; unknown types are ignored.
  }

  /** Spikes end when their process exits or falls back under the low mark. */
  private endSpikes() {
    for (const [pid, sp] of this.spikes) {
      const p = this.processes.get(pid);
      const v = p ? (sp.metric === "cpu" ? p.cpu_percent : p.memory_bytes) : null;
      if (v == null || v < (sp.metric === "cpu" ? SPIKE_CPU_LOW : SPIKE_MEM_LOW)) this.spikes.delete(pid);
    }
  }

  applyNotice(n: Notice) {
    this.notice = n;
    if (n.source === "watch" && n.watch_id) this.watchFiredAt.set(n.watch_id, n.at_unix_ms);
    this.unshown = [...this.unshown.filter((u) => u.source === "watch" || n.source === "watch"), n];
    this.changed();
  }

  /** The next notice to show: watches first, in order. Muted, the city's own are dropped. */
  takeNotice(muted: boolean): Notice | null {
    if (muted) this.unshown = this.unshown.filter((u) => u.source === "watch");
    const i = Math.max(0, this.unshown.findIndex((u) => u.source === "watch"));
    return this.unshown.splice(i, 1)[0] ?? null;
  }

  applyConnections(c: Connections) {
    this.connections = c;
    this.connectionsVersion++;
  }

  clearConnections() {
    this.connections = null;
    this.connectionsVersion++;
  }

  applyVitals(v: Vitals) {
    this.vitals = v;
    if (v.memory_pressure) this.memoryPressure = v.memory_pressure;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}
