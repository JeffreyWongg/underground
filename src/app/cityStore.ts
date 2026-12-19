// The live picture of the machine, fed by `snapshot` / `delta` / `city_event`.
// Plain mutable data, not React state: the 3D scene reads it every frame,
// and only the HUD re-renders (a few times a second) through `subscribe`.

import type { CityEvent, Delta, MemoryPressure, ProcessRecord, Snapshot, Vitals } from "./contracts";

export class CityStore {
  readonly processes = new Map<number, ProcessRecord>();
  /** Bumps on every change; the scene compares it to know when to re-read. */
  version = 0;
  lastTick = -1;
  /** `at_unix_ms` of the latest snapshot or delta (for the tick-to-screen measurement). */
  lastAtMs = 0;
  memoryPressure: MemoryPressure = "normal";
  /** Latest `vitals`, or null (fixtures, or before the first one arrives). */
  vitals: Vitals | null = null;
  private listeners = new Set<() => void>();

  applySnapshot(s: Snapshot) {
    this.processes.clear();
    for (const p of s.processes) this.processes.set(p.pid, { ...p });
    this.lastTick = s.tick;
    this.lastAtMs = s.at_unix_ms;
    this.memoryPressure = "normal";
    this.changed();
  }

  /** Returns false on a tick gap, so the caller can `resync`. */
  applyDelta(d: Delta): boolean {
    const gap = this.lastTick >= 0 && d.tick !== this.lastTick + 1;
    for (const pid of d.exited) this.processes.delete(pid);
    for (const p of d.spawned) this.processes.set(p.pid, { ...p });
    for (const u of d.updated) {
      const p = this.processes.get(u.pid);
      if (p) Object.assign(p, u);
    }
    this.lastTick = d.tick;
    this.lastAtMs = d.at_unix_ms;
    this.changed();
    return !gap;
  }

  applyCityEvent(e: CityEvent) {
    if (e.type === "memory_pressure_changed") {
      const level = e.level as MemoryPressure;
      if (level === "normal" || level === "warn" || level === "critical") this.memoryPressure = level;
      this.changed();
    }
    // Other types are handled by later steps; unknown types are ignored.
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
