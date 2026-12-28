// Deterministic, stable city layout (PLAN.md Part 2, "Layout").
//
// One rectangular die on one street grid, planned like a chip. Downtown (system) is the middle
// column, around the processor; the other six districts are rectangles stacked in a column on each
// side. Sizes are worked out once, from the first snapshot. A district that outgrows its
// rectangle keeps going outward (the side columns sideways, downtown up and down), so nothing is
// ever moved. Every 4th grid row and column is a street, so lots come in 3x3 blocks, and district
// borders always run down the middle of a street.
//
// Buildings come in different sizes: a process's footprint spans 1x1 up to 3x3 lots inside one
// city block (never across a street), from its thread count (wider = more threads; height stays
// memory). Tiny and restricted processes are small kiosks on a single lot.
//
// A new block root takes the first place its footprint fits in its district's fill order (from
// the processor outward). A child takes the nearest place it fits around its block's anchor. A
// process keeps its lot until it exits.

import type { District } from "../app/contracts";

export const LOT = 1.25; // world units between lot centres
export const STREET_EVERY = 4;
/** A city block with its street: the grid the districts are cut from. */
export const BLOCK = STREET_EVERY * LOT;
export const PLAZA_R = BLOCK; // half the processor's square: the 2x2 blocks in the middle
const NEAR_RADIUS = 24; // cells searched around a block's anchor for its next building
const LOTS_PER_BLOCK = 9;
const HEADROOM = 1.15; // spare lots for growth before a district spills outward
/** The die runs this far past the outermost district border. */
export const DIE_MARGIN = 2.5;

/** The side columns, top (north) to bottom. */
export const LEFT: District[] = ["browser", "media", "creative"];
export const RIGHT: District[] = ["dev", "communication", "other"];

/** A district's rectangle, in world units. */
export interface Region {
  district: District;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Territory {
  /** The planned city's west and east borders and half its depth (without the die's margin). The
   * processor is always at 0, 0. */
  west: number;
  east: number;
  halfD: number;
  regions: Region[];
}

export type Counts = Partial<Record<District, number>>;

const blocksFor = (lots: number) => Math.max(1, Math.ceil((lots * HEADROOM) / LOTS_PER_BLOCK));

/** Splits `rows` between the districts of a column by need, at least one row each. */
function splitRows(need: number[], rows: number): number[] {
  const out = need.map(() => 1);
  for (let left = rows - need.length; left > 0; left--) {
    let k = 0;
    need.forEach((n, i) => {
      if (n / out[i] > need[k] / out[k]) k = i;
    });
    out[k]++;
  }
  return out;
}

/** Plans the die for a city, once: the depth that wastes least while staying near 3:2. */
export function territoryFor(counts: Counts): Territory {
  const sys = blocksFor(counts.system ?? 0) + 4; // and the processor's 2x2
  const needs = [LEFT, RIGHT].map((side) => side.map((d) => blocksFor(counts[d] ?? 0)));
  let best: { score: number; rows: number; sysW: number; cols: Array<{ w: number; split: number[] }> } | null = null;
  for (let rows = 4; rows <= 60; rows += 2) {
    const sysW = Math.max(4, Math.ceil(sys / rows / 2) * 2); // even, so the processor is centred
    const cols = needs.map((need) => {
      const split = splitRows(need, rows);
      return { split, w: Math.max(1, ...need.map((n, i) => Math.ceil(n / split[i]))) };
    });
    const width = sysW + cols[0].w + cols[1].w;
    const used = sys + needs.flat().reduce((a, b) => a + b, 0);
    const score = (width * rows) / used + 1.5 * Math.abs(Math.log(width / rows / 1.5));
    if (!best || score < best.score) best = { score, rows, sysW, cols };
  }
  const { rows, sysW, cols } = best!;
  const halfD = (rows / 2) * BLOCK;
  const sx = (sysW / 2) * BLOCK;
  const west = -sx - cols[0].w * BLOCK;
  const east = sx + cols[1].w * BLOCK;
  const regions: Region[] = [{ district: "system", x0: -sx, z0: -halfD, x1: sx, z1: halfD }];
  [LEFT, RIGHT].forEach((side, k) => {
    let z = -halfD;
    side.forEach((district, i) => {
      const z1 = z + cols[k].split[i] * BLOCK;
      regions.push(k === 0 ? { district, x0: west, z0: z, x1: -sx, z1 } : { district, x0: sx, z0: z, x1: east, z1 });
      z = z1;
    });
  });
  return { west, east, halfD, regions };
}

/** Which district owns a ground point, or null for the processor and land nobody owns. Districts
 * carry on past the die's edge (see the top). `margin` keeps buildings off the border. */
export function districtAt(t: Territory, x: number, z: number, margin = 0): District | null {
  if (Math.max(Math.abs(x), Math.abs(z)) < PLAZA_R + margin) return null;
  for (const r of t.regions) {
    const x0 = x < 0 && r.x0 === t.west ? -Infinity : r.x0;
    const x1 = x > 0 && r.x1 === t.east ? Infinity : r.x1;
    const z0 = r.district === "system" ? -Infinity : r.z0;
    const z1 = r.district === "system" ? Infinity : r.z1;
    if (x >= x0 + margin && x <= x1 - margin && z >= z0 + margin && z <= z1 - margin) return r.district;
  }
  return null;
}

/** Grid ids from here up are off-grid buildings (`overflowCell`). */
const OVERFLOW_I = 3000;

const mod = (a: number, n: number) => ((a % n) + n) % n;
const isStreet = (i: number, j: number) => mod(i, STREET_EVERY) === 0 || mod(j, STREET_EVERY) === 0;
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

interface Cell {
  i: number;
  j: number;
  x: number;
  z: number;
  sort: number;
}

/** Cell offsets within NEAR_RADIUS, nearest first (ties broken by angle so the order is fixed). */
const NEAR_OFFSETS: Array<[number, number]> = (() => {
  const out: Array<[number, number, number, number]> = [];
  for (let i = -NEAR_RADIUS; i <= NEAR_RADIUS; i++)
    for (let j = -NEAR_RADIUS; j <= NEAR_RADIUS; j++) if (i * i + j * j <= NEAR_RADIUS * NEAR_RADIUS) out.push([i, j, i * i + j * j, Math.atan2(j, i)]);
  out.sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  return out.map(([i, j]) => [i, j]);
})();

/** A footprint in lots (w along x, d along z), and how much of a single lot a kiosk fills. */
export interface Span {
  w: number;
  d: number;
  /** 0.62..1: share of the span the building fills (small processes are smaller kiosks). */
  fill: number;
}

/** Footprint from thread count: wider means more threads. Unknown (restricted) gets a small kiosk. */
export function spanFor(threads: number | null | undefined): Span {
  if (threads == null) return { w: 1, d: 1, fill: 0.62 };
  if (threads < 5) return { w: 1, d: 1, fill: 0.7 };
  if (threads < 12) return { w: 1, d: 1, fill: 0.85 };
  if (threads < 20) return { w: 1, d: 1, fill: 1 };
  if (threads < 35) return { w: 2, d: 1, fill: 1 };
  if (threads < 70) return { w: 2, d: 2, fill: 1 };
  if (threads < 140) return { w: 3, d: 2, fill: 1 };
  return { w: 3, d: 3, fill: 1 };
}

export interface Lot {
  district: District;
  /** Anchor cell (min corner) and the footprint actually given (may be rotated or shrunk). */
  i: number;
  j: number;
  w: number;
  d: number;
  fill: number;
  /** Centre of the footprint. */
  x: number;
  z: number;
}

export interface Placeable {
  pid: number;
  group_id: number;
  district: District;
  threads?: number | null;
  /** A fixed footprint in lots, instead of one from `threads` (compounds). */
  span?: { w: number; d: number };
}

export class CityLayout {
  readonly territory: Territory;
  readonly cityRadius: number;
  /** Buildable cells per district, in fill order. */
  private cells = new Map<District, Cell[]>();
  private indexOf = new Map<number, number>(); // cell key -> index in its district list
  private owner = new Map<number, District>(); // cell key -> district
  private firstFree = new Map<District, number>();
  private taken = new Set<number>();
  private lots = new Map<number, Lot>();
  private cellsOf = new Map<number, number[]>(); // pid -> cell keys it covers
  private anchors = new Map<number, { district: District; x: number; z: number; members: number }>();
  private groupOf = new Map<number, number>();
  private gridEdge = 0;
  private overflow = 0;

  constructor(counts: Counts = {}) {
    this.territory = territoryFor(counts);
    const t = this.territory;
    this.cityRadius = Math.hypot((t.east - t.west) / 2, t.halfD);
    // The grid reaches well past the expected city so districts have room to grow.
    const maxCells = Math.ceil(Math.max(this.cityRadius * 1.8 + 24, 110) / LOT);
    this.gridEdge = maxCells * LOT;
    const mids = new Map(t.regions.map((r) => [r.district, (r.z0 + r.z1) / 2]));
    for (let i = -maxCells; i <= maxCells; i++) {
      for (let j = -maxCells; j <= maxCells; j++) {
        if (isStreet(i, j)) continue;
        const x = i * LOT;
        const z = j * LOT;
        const d = districtAt(t, x, z, LOT * 0.5);
        if (!d) continue;
        // Downtown fills in rectangles around the processor; the sides fill outward from it,
        // mildly favouring the middle of their stretch.
        const sort =
          d === "system"
            ? Math.max(Math.abs(x) / t.regions[0].x1, Math.abs(z) / t.halfD) * t.halfD + Math.atan2(z, x) * 1e-3
            : Math.abs(x) + Math.abs(z - mids.get(d)!) * 0.35;
        const c: Cell = { i, j, x, z, sort };
        this.owner.set(key(i, j), d);
        let list = this.cells.get(d);
        if (!list) this.cells.set(d, (list = []));
        list.push(c);
      }
    }
    for (const [d, list] of this.cells) {
      list.sort((a, b) => a.sort - b.sort || a.i - b.i || a.j - b.j);
      list.forEach((c, n) => this.indexOf.set(key(c.i, c.j), n));
      this.firstFree.set(d, 0);
    }
  }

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
    const span: Span = p.span ? { ...p.span, fill: 1 } : spanFor(p.threads);
    const anchor = this.anchors.get(p.group_id);
    const near = anchor && anchor.district === p.district ? anchor : null;
    // Try the footprint both ways round (pid picks which first, so long buildings face both
    // directions), then fall back to a single lot, then to overflow.
    const flip = hashPid(p.pid) < 0.5;
    const tries: Array<[number, number]> = flip ? [[span.d, span.w], [span.w, span.d], [1, 1]] : [[span.w, span.d], [span.d, span.w], [1, 1]];
    let found: { cell: Cell; w: number; d: number } | null = null;
    for (const [w, d] of tries) {
      const cell = near ? this.nearestFit(p.district, near.x, near.z, w, d) : this.nextFit(p.district, w, d);
      if (cell) {
        found = { cell, w, d };
        break;
      }
    }
    const cell = found?.cell ?? this.overflowCell(p.district);
    const w = found?.w ?? 1;
    const d = found?.d ?? 1;
    const keys: number[] = [];
    for (let a = 0; a < w; a++) for (let b = 0; b < d; b++) keys.push(key(cell.i + a, cell.j + b));
    for (const k of keys) this.taken.add(k);
    this.cellsOf.set(p.pid, keys);
    const lot: Lot = {
      district: p.district,
      i: cell.i,
      j: cell.j,
      w,
      d,
      fill: w * d > 1 ? 1 : span.fill,
      x: cell.x + ((w - 1) * LOT) / 2,
      z: cell.z + ((d - 1) * LOT) / 2,
    };
    if (anchor) anchor.members++;
    else this.anchors.set(p.group_id, { district: p.district, x: lot.x, z: lot.z, members: 1 });
    this.lots.set(p.pid, lot);
    this.groupOf.set(p.pid, p.group_id);
    return lot;
  }

  /** Frees a process's lots. */
  remove(pid: number) {
    const lot = this.lots.get(pid);
    if (!lot) return;
    for (const k of this.cellsOf.get(pid) ?? []) {
      this.taken.delete(k);
      const idx = this.indexOf.get(k);
      if (idx !== undefined && idx < this.firstFree.get(lot.district)!) this.firstFree.set(lot.district, idx);
    }
    this.cellsOf.delete(pid);
    this.lots.delete(pid);
    const g = this.groupOf.get(pid);
    this.groupOf.delete(pid);
    if (g !== undefined) {
      const a = this.anchors.get(g);
      if (a && --a.members <= 0) this.anchors.delete(g);
    }
  }

  /** A district's rectangle right now: the planned one, stretched outward if it has spilled over. */
  regionOf(d: District): Region {
    const r = { ...this.territory.regions.find((q) => q.district === d)! };
    const half = BLOCK / 2;
    for (const l of this.lots.values()) {
      if (l.district !== d || l.i >= OVERFLOW_I) continue;
      if (l.x < r.x0) r.x0 = Math.floor((l.x - half) / BLOCK) * BLOCK;
      if (l.x > r.x1) r.x1 = Math.ceil((l.x + half) / BLOCK) * BLOCK;
      if (l.z < r.z0) r.z0 = Math.floor((l.z - half) / BLOCK) * BLOCK;
      if (l.z > r.z1) r.z1 = Math.ceil((l.z + half) / BLOCK) * BLOCK;
    }
    return r;
  }

  /**
   * A district outgrew the grid (it was tiny at startup and exploded). Rather than fail, line the
   * extra buildings up beyond the grid edge on the district's side. Never expected on a real Mac.
   */
  private overflowCell(d: District): Cell {
    const side = RIGHT.includes(d) ? 1 : -1;
    const n = this.overflow++;
    const r = this.gridEdge + LOT * (2 + n);
    // Off-grid ids, so they never clash with a real cell.
    return { i: OVERFLOW_I + n, j: OVERFLOW_I, x: side * r, z: 0, sort: 0 };
  }

  /** Can a w x d footprint with its min corner at (i, j) go here? (Streets aren't owned, so a
   * footprint never crosses one.) */
  private fits(dist: District, i: number, j: number, w: number, d: number): boolean {
    for (let a = 0; a < w; a++)
      for (let b = 0; b < d; b++) {
        const k = key(i + a, j + b);
        if (this.owner.get(k) !== dist || this.taken.has(k)) return false;
      }
    return true;
  }

  /** First place in fill order where the footprint fits. */
  private nextFit(dist: District, w: number, d: number): Cell | null {
    const list = this.cells.get(dist) ?? [];
    let first = true;
    for (let n = this.firstFree.get(dist) ?? 0; n < list.length; n++) {
      const c = list[n];
      if (this.taken.has(key(c.i, c.j))) continue;
      if (first) {
        this.firstFree.set(dist, n);
        first = false;
      }
      if (this.fits(dist, c.i, c.j, w, d)) return c;
    }
    return null;
  }

  /** Nearest place around (x, z) where the footprint fits; else the next place in fill order. */
  private nearestFit(dist: District, x: number, z: number, w: number, d: number): Cell | null {
    const i0 = Math.round(x / LOT);
    const j0 = Math.round(z / LOT);
    const list = this.cells.get(dist)!;
    for (const [di, dj] of NEAR_OFFSETS) {
      const i = i0 + di;
      const j = j0 + dj;
      const k = key(i, j);
      if (this.owner.get(k) === dist && this.fits(dist, i, j, w, d)) return list[this.indexOf.get(k)!];
    }
    return this.nextFit(dist, w, d); // the block's neighbourhood is full: start a new spot
  }
}

function hashPid(n: number): number {
  const x = Math.sin(n * 91.7 + 17.3) * 43758.5453;
  return x - Math.floor(x);
}

/** Order in which a snapshot's processes are placed: by start time, then pid; roots before their children. */
export function placementOrder<T extends Placeable & { started_at_unix_s: number | null }>(procs: T[]): T[] {
  // Unknown start (root daemons macOS won't describe) sorts first: they've been up since boot.
  const sorted = [...procs].sort((a, b) => (a.started_at_unix_s ?? 0) - (b.started_at_unix_s ?? 0) || a.pid - b.pid);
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

/** How many lots each district needs (bigger buildings need more), for sizing the territory. */
export function countsOf(procs: Iterable<{ district: District; threads?: number | null }>): Counts {
  const c: Counts = {};
  for (const p of procs) {
    const s = spanFor(p.threads);
    // Big footprints pack less tightly into 3x3 blocks: count them a little larger.
    c[p.district] = (c[p.district] ?? 0) + s.w * s.d * (s.w * s.d > 1 ? 1.25 : 1);
  }
  return c;
}
