// Rings of light that spread through the circuit board from one spot: disk reads and writes
// (repeating, faster and stronger with more bytes), a building's birth and its death. The ground
// shader draws them (lighting the copper as they pass); heavy writes also jolt the buildings the
// wave passes under (cityRenderer). No React: plain arrays the shader reads as uniforms.

import type { ProcessRecord } from "../../app/data/contracts";

export const RIPPLES = 24;

export const enum RippleKind {
  Read = 0,
  Write = 1,
  Birth = 2,
  Death = 3,
}

/** Seconds a ring lives, and how fast it spreads (world units per second), by kind. Keep in step
 * with the ground shader. */
export const RIPPLE_LIFE_S = [1.8, 1.8, 1.4, 1.4];
export const RIPPLE_SPEED = [4.5, 5.5, 4.5, 2.2];

/** A process reading or writing less than this per second makes no rings. */
export const DISK_MIN_BPS = 256 * 1024;
/** Writing at least this per second shakes the ground. */
export const HEAVY_WRITE_BPS = 32 * 1024 * 1024;

/** Rings per second for a disk rate: 0.5 at the minimum, up to 3 for hundreds of MB/s. */
export function ringsPerSecond(bps: number): number {
  if (bps < DISK_MIN_BPS) return 0;
  return Math.min(3, 0.5 + 0.8 * Math.log10(bps / DISK_MIN_BPS));
}

/** How bright a ring is for a disk rate: 0.3 at the minimum, 1 from about 256 MB/s. */
export function ringStrength(bps: number): number {
  return Math.min(1, Math.max(0.3, 0.3 + 0.7 * (Math.log10(Math.max(bps, 1) / DISK_MIN_BPS) / 3)));
}

export interface Where {
  x: number;
  z: number;
}

export class Ripples {
  /** Per ring: x, z, start time (s, scene clock), strength (0 = unused). */
  readonly data = new Float32Array(RIPPLES * 4);
  readonly kind = new Float32Array(RIPPLES);
  /** Heavy-write rings, for the shake: start times are in `data`. */
  readonly heavy = new Uint8Array(RIPPLES);
  private next = 0;
  private phase = new Map<number, [number, number]>();
  time = 0;

  emit(x: number, z: number, strength: number, kind: RippleKind, heavy = false) {
    // Take a free slot if there is one, else the oldest.
    let slot = -1;
    let oldest = Infinity;
    for (let k = 0; k < RIPPLES; k++) {
      const i = (this.next + k) % RIPPLES;
      const t0 = this.data[i * 4 + 2];
      const dead = this.data[i * 4 + 3] === 0 || this.time - t0 > RIPPLE_LIFE_S[this.kind[i]];
      if (dead) {
        slot = i;
        break;
      }
      if (t0 < oldest) {
        oldest = t0;
        slot = i;
      }
    }
    this.next = (slot + 1) % RIPPLES;
    this.data.set([x, z, this.time, strength], slot * 4);
    this.kind[slot] = kind;
    this.heavy[slot] = heavy ? 1 : 0;
  }

  /** Advances the clock and lets busy disks emit their rings. `where` finds a building. */
  update(time: number, dt: number, procs: Iterable<ProcessRecord>, where: (pid: number) => Where | null) {
    this.time = time;
    const seen = new Set<number>();
    for (const p of procs) {
      const r = p.disk_read_bytes_per_s ?? 0;
      const w = p.disk_write_bytes_per_s ?? 0;
      if (r < DISK_MIN_BPS && w < DISK_MIN_BPS) continue;
      seen.add(p.pid);
      const ph = this.phase.get(p.pid) ?? [Math.random(), Math.random()];
      ph[0] += dt * ringsPerSecond(r);
      ph[1] += dt * ringsPerSecond(w);
      for (const [k, bps, kind] of [[0, r, RippleKind.Read], [1, w, RippleKind.Write]] as const) {
        if (ph[k] < 1) continue;
        ph[k] -= Math.floor(ph[k]);
        const at = where(p.pid);
        if (at) this.emit(at.x, at.z, ringStrength(bps), kind, kind === RippleKind.Write && bps >= HEAVY_WRITE_BPS);
      }
      this.phase.set(p.pid, ph);
    }
    for (const pid of this.phase.keys()) if (!seen.has(pid)) this.phase.delete(pid);
  }

  /** How hard the ground under (x, z) is shaking right now from heavy writes, 0..1. */
  shakeAt(x: number, z: number): number {
    let s = 0;
    for (let i = 0; i < RIPPLES; i++) {
      if (!this.heavy[i]) continue;
      const age = this.time - this.data[i * 4 + 2];
      const life = RIPPLE_LIFE_S[RippleKind.Write];
      if (age < 0 || age > life) continue;
      const d = Math.hypot(x - this.data[i * 4], z - this.data[i * 4 + 1]);
      const off = (d - age * RIPPLE_SPEED[RippleKind.Write]) / 0.9;
      s = Math.max(s, Math.exp(-off * off) * (1 - age / life));
    }
    return s;
  }

  /** True if any heavy-write ring is spreading now (so the renderer can skip the shake check). */
  get shaking(): boolean {
    for (let i = 0; i < RIPPLES; i++)
      if (this.heavy[i] && this.time - this.data[i * 4 + 2] <= RIPPLE_LIFE_S[RippleKind.Write]) return true;
    return false;
  }
}
