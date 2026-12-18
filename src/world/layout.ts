// Deterministic, stable city layout (PLAN.md Part 2, "Layout").
//
// Each district is a grid of lots around a fixed centre. Every 4th row and column is a street,
// so lots come in 3x3 blocks. A new block root takes the next free lot in a spiral out from the
// district centre; a child takes the free lot nearest its group's anchor. A process keeps its lot
// until it exits. Nothing is ever moved.

import type { District } from "../app/contracts";

export const LOT = 1.25; // world units between lot centres
const STREET_EVERY = 4;
const MAX_RING = 34; // cells from the centre; far beyond any real machine

/** Downtown (system) in the middle, the other six around it. Angles are fixed forever. */
const RING_ORDER: District[] = ["browser", "dev", "creative", "media", "other", "communication"];
export const DEFAULT_RING_RADIUS = 44;

export function districtCenters(ringRadius: number): Record<District, { x: number; z: number }> {
  const c = { system: { x: 0, z: 0 } } as Record<District, { x: number; z: number }>;
  RING_ORDER.forEach((d, i) => {
    const a = (i / RING_ORDER.length) * Math.PI * 2 - Math.PI / 2;
    c[d] = { x: Math.round(Math.cos(a) * ringRadius), z: Math.round(Math.sin(a) * ringRadius) };
  });
  return c;
}

/**
 * Ring size for a city, chosen once from the first snapshot and then fixed for the session,
 * so a small city is compact and a big one has room. 1.4x headroom for districts that grow.
 */
export function ringRadiusFor(countByDistrict: Partial<Record<District, number>>): number {
  // A district of c processes fills about c / (9/16) cells (streets take the rest), in a square.
  const half = (d: District) => (Math.sqrt(((countByDistrict[d] ?? 0) * 16) / 9) / 2 + 1) * LOT;
  let need = 0;
  for (let i = 0; i < RING_ORDER.length; i++) {
    const d = RING_ORDER[i];
    const next = RING_ORDER[(i + 1) % RING_ORDER.length];
    need = Math.max(need, half("system") + half(d) + 6, half(d) + half(next) + 6); // hexagon: neighbour chord = radius
  }
  return Math.max(24, Math.ceil(need * 1.4));
}

const isStreet = (i: number, j: number) => i % STREET_EVERY === 0 || j % STREET_EVERY === 0;

/** Buildable cell offsets sorted by distance from (0,0); ties broken by angle so order is fixed. */
const OFFSETS: Array<[number, number]> = (() => {
  const out: Array<[number, number, number, number]> = [];
  for (let i = -MAX_RING; i <= MAX_RING; i++)
    for (let j = -MAX_RING; j <= MAX_RING; j++) out.push([i, j, i * i + j * j, Math.atan2(j, i)]);
  out.sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  return out.map(([i, j]) => [i, j]);
})();

// The district centre sits in the middle of a block (cell 2,2 of a 4-cell period).
const CENTRE_SHIFT = 2;

export interface Lot {
  district: District;
  i: number;
  j: number;
  x: number;
  z: number;
}

export interface Placeable {
  pid: number;
  group_id: number;
  district: District;
}

export class CityLayout {
  readonly centers: Record<District, { x: number; z: number }>;
  constructor(readonly ringRadius = DEFAULT_RING_RADIUS) {
    this.centers = districtCenters(ringRadius);
  }

  private lots = new Map<number, Lot>();
  private taken = new Map<District, Set<string>>();
  /** Where each group (block) is anchored, kept while any member is alive. */
  private anchors = new Map<number, { district: District; i: number; j: number; members: number }>();
  private groupOf = new Map<number, number>();

  get(pid: number): Lot | undefined {
    return this.lots.get(pid);
  }

  get size() {
    return this.lots.size;
  }

  /** Places a process if it isn't placed yet; returns its lot. */
  place(p: Placeable): Lot {
    const existing = this.lots.get(p.pid);
    if (existing) return existing;
    const anchor = this.anchors.get(p.group_id);
    let cell: [number, number] | null;
    if (anchor && anchor.district === p.district) {
      cell = this.nearestFree(p.district, anchor.i, anchor.j);
      anchor.members++;
    } else {
      cell = this.nearestFree(p.district, CENTRE_SHIFT, CENTRE_SHIFT);
      if (!anchor) this.anchors.set(p.group_id, { district: p.district, i: cell![0], j: cell![1], members: 1 });
      else anchor.members++;
    }
    if (!cell) throw new Error(`district ${p.district} is full`);
    const [i, j] = cell;
    this.takenSet(p.district).add(`${i},${j}`);
    const c = this.centers[p.district];
    const lot: Lot = {
      district: p.district,
      i,
      j,
      x: c.x + (i - CENTRE_SHIFT) * LOT,
      z: c.z + (j - CENTRE_SHIFT) * LOT,
    };
    this.lots.set(p.pid, lot);
    this.groupOf.set(p.pid, p.group_id);
    return lot;
  }

  /** Frees a process's lot. */
  remove(pid: number) {
    const lot = this.lots.get(pid);
    if (!lot) return;
    this.takenSet(lot.district).delete(`${lot.i},${lot.j}`);
    this.lots.delete(pid);
    const g = this.groupOf.get(pid);
    this.groupOf.delete(pid);
    if (g !== undefined) {
      const a = this.anchors.get(g);
      if (a && --a.members <= 0) this.anchors.delete(g);
    }
  }

  /** Half-size (world units) of the square around a district's centre that holds all its lots. */
  extent(d: District): number {
    let r = 0;
    for (const key of this.takenSet(d)) {
      const [i, j] = key.split(",").map(Number);
      r = Math.max(r, Math.abs(i - CENTRE_SHIFT), Math.abs(j - CENTRE_SHIFT));
    }
    return r * LOT;
  }

  private takenSet(d: District) {
    let s = this.taken.get(d);
    if (!s) this.taken.set(d, (s = new Set()));
    return s;
  }

  private nearestFree(d: District, ci: number, cj: number): [number, number] | null {
    const taken = this.takenSet(d);
    for (const [di, dj] of OFFSETS) {
      const i = ci + di;
      const j = cj + dj;
      if (isStreet(((i % STREET_EVERY) + STREET_EVERY) % STREET_EVERY, ((j % STREET_EVERY) + STREET_EVERY) % STREET_EVERY)) continue;
      if (!taken.has(`${i},${j}`)) return [i, j];
    }
    return null;
  }
}

/** Order in which a snapshot's processes are placed: by start time, then pid; roots before their children. */
export function placementOrder<T extends Placeable & { started_at_unix_s: number }>(procs: T[]): T[] {
  const sorted = [...procs].sort((a, b) => a.started_at_unix_s - b.started_at_unix_s || a.pid - b.pid);
  const byPid = new Map(sorted.map((p) => [p.pid, p]));
  const done = new Set<number>();
  const out: T[] = [];
  for (const p of sorted) {
    const root = byPid.get(p.group_id);
    if (root && !done.has(root.pid)) {
      done.add(root.pid);
      out.push(root);
    }
    if (!done.has(p.pid)) {
      done.add(p.pid);
      out.push(p);
    }
  }
  return out;
}
