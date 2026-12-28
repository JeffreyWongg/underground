// The few busiest processes, held steady enough to read: CPU is averaged over a few seconds, so a
// burst as something starts doesn't count, and the list is drawn up every couple of seconds, with
// a small advantage for those already on it. The list in the corner and
// the numbered markers on the drawing share it, so their numbers always agree.

import type { ProcessRecord } from "./contracts";

export const BUSIEST = 5;
const SMOOTH_S = 4;
const REDRAW_S = 2;
/** Below this it isn't worth a marker. */
const MIN_PERCENT = 1;
/** How much busier another has to be to take a place. */
const EDGE = 1.25;

export class Busiest {
  list: Array<{ pid: number; cpu: number }> = [];
  private avg = new Map<number, number>();
  private since = Infinity;

  update(processes: Map<number, ProcessRecord>, dt: number) {
    const a = 1 - Math.exp(-dt / SMOOTH_S);
    // The first look takes everyone as they are; anything that starts later has to earn its place.
    const first = this.avg.size === 0;
    for (const pid of this.avg.keys()) if (!processes.has(pid)) this.avg.delete(pid);
    for (const p of processes.values()) {
      const now = p.cpu_percent ?? 0;
      const was = this.avg.get(p.pid) ?? (first ? now : 0);
      this.avg.set(p.pid, was + (now - was) * a);
    }
    this.since += dt;
    if (this.since < REDRAW_S && this.list.every((x) => processes.has(x.pid))) return;
    this.since = 0;
    const held = new Set(this.list.map((x) => x.pid));
    const rank = (pid: number, cpu: number) => (held.has(pid) ? cpu * EDGE : cpu);
    this.list = [...this.avg]
      .filter(([, cpu]) => cpu >= MIN_PERCENT)
      .sort((x, y) => rank(...y) - rank(...x))
      .slice(0, BUSIEST)
      .sort((x, y) => y[1] - x[1])
      .map(([pid, cpu]) => ({ pid, cpu }));
    for (const l of this.listeners) l();
  }

  private listeners = new Set<() => void>();
  /** Called when the list is redrawn, so the corner list and the markers change together. */
  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
}
