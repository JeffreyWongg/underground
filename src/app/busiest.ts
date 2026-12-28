// The few busiest processes, held steady enough to read: CPU is averaged over a few seconds, and a
// process on the list keeps its place until another is clearly busier. The list in the corner and
// the numbered markers on the drawing share it, so their numbers always agree.

import type { ProcessRecord } from "./contracts";

export const BUSIEST = 5;
const SMOOTH_S = 3;
/** Below this it isn't worth a marker. */
const MIN_PERCENT = 1;
/** How much busier another has to be to take a place. */
const EDGE = 1.25;

export class Busiest {
  list: Array<{ pid: number; cpu: number }> = [];
  private avg = new Map<number, number>();

  update(processes: Map<number, ProcessRecord>, dt: number) {
    const a = 1 - Math.exp(-dt / SMOOTH_S);
    for (const pid of this.avg.keys()) if (!processes.has(pid)) this.avg.delete(pid);
    for (const p of processes.values()) {
      const now = p.cpu_percent ?? 0;
      const was = this.avg.get(p.pid);
      this.avg.set(p.pid, was == null ? now : was + (now - was) * a);
    }
    const held = new Set(this.list.map((x) => x.pid));
    const rank = (pid: number, cpu: number) => (held.has(pid) ? cpu * EDGE : cpu);
    const picked = [...this.avg].filter(([, cpu]) => cpu >= MIN_PERCENT).sort((x, y) => rank(...y) - rank(...x)).slice(0, BUSIEST);
    // Those already listed stay in order unless one is clearly ahead of the one above it.
    const order = this.list.map((x) => x.pid);
    const cpuOf = new Map(picked);
    const kept = order.filter((pid) => cpuOf.has(pid));
    for (const [pid] of picked) if (!held.has(pid)) kept.push(pid);
    for (let n = 0; n < kept.length; n++)
      for (let i = kept.length - 1; i > 0; i--)
        if (cpuOf.get(kept[i])! > cpuOf.get(kept[i - 1])! * EDGE) [kept[i], kept[i - 1]] = [kept[i - 1], kept[i]];
    this.list = kept.map((pid) => ({ pid, cpu: cpuOf.get(pid)! }));
  }
}
