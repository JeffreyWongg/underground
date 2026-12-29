// Deterministic, stable city layout.
//
// One rectangular board on one street grid, like a motherboard. The computer's parts stand in the
// core, the middle of the board (partPlan.ts). Apps live around it: macOS's own processes north of
// the core, the other six districts stacked in a column on each side. Sizes are worked out once,
// from the first snapshot. A district that outgrows its rectangle keeps going outward (the sides
// sideways, macOS north), so nothing is ever moved. Every 4th grid row and column is a street, so
// lots come in 3x3 blocks, and district borders always run down the middle of a street.
//
// Buildings come in different sizes: a process's footprint spans 1x1 up to 3x3 lots inside one
// city block (never across a street), from its thread count (wider = more threads; height stays
// memory). Tiny and restricted processes are small kiosks on a single lot.
//
// A new block root takes the first place its footprint fits in its district's fill order (from
// the core outward). A child takes the nearest place it fits around its block's anchor. A
// process keeps its lot until it exits. While looking back in time everyone's lot is remembered
// (`remember`), so the city comes back as it was.

import type { District } from "../../app/data/contracts";

export const LOT = 1.25; // world units between lot centres
export const STREET_EVERY = 4;
/** A city block with its street: the grid the districts are cut from. */
export const BLOCK = STREET_EVERY * LOT;
/** The core: where the computer's parts and the cables between them are. Its width is a minimum. */
export const CORE = { halfW: 5 * BLOCK, north: -3 * BLOCK, south: 3 * BLOCK };
const NEAR_RADIUS = 24; // cells searched around a block's anchor for its next building
const LOTS_PER_BLOCK = 9;
const HEADROOM = 1.15; // spare lots for growth before a district spills outward
/** The board runs this far past the outermost district border. */
export const BOARD_MARGIN = 2;

/** The side columns, top (north) to bottom. */
export const LEFT: District[] = ["browser", "communication", "media"];
export const RIGHT: District[] = ["dev", "creative", "other"];

/** A district's rectangle, in world units. */
export interface Region {
  district: District;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Territory {
  /** The planned city's borders (without the board's margin). The processor is always at 0, 0. */
  west: number;
  east: number;
  north: number;
  south: number;
  /** Half the core's width: the middle column. */
  coreW: number;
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

/** Plans the board for a city, once: the shape that wastes least while staying near 3:2. */
export function territoryFor(counts: Counts): Territory {
  const sys = blocksFor(counts.system ?? 0);
  const needs = [LEFT, RIGHT].map((side) => side.map((d) => blocksFor(counts[d] ?? 0)));
  const coreRows = (CORE.south - CORE.north) / BLOCK;
  let best: { score: number; rows: number; midW: number; cols: Array<{ w: number; split: number[] }> } | null = null;
  for (let midW = (2 * CORE.halfW) / BLOCK; midW <= 60; midW += 2) {
    const rows = coreRows + Math.ceil(sys / midW);
    const cols = needs.map((need) => {
      const split = splitRows(need, rows);
      return { split, w: Math.max(1, ...need.map((n, i) => Math.ceil(n / split[i]))) };
    });
    const width = midW + cols[0].w + cols[1].w;
    const used = midW * coreRows + sys + needs.flat().reduce((a, b) => a + b, 0);
    const score = (width * rows) / used + 1.5 * Math.abs(Math.log(width / rows / 1.5));
    if (!best || score < best.score) best = { score, rows, midW, cols };
  }
  const { rows, midW, cols } = best!;
  const south = CORE.south;
  const north = south - rows * BLOCK;
  const coreW = (midW / 2) * BLOCK;
  const west = -coreW - cols[0].w * BLOCK;
  const east = coreW + cols[1].w * BLOCK;
  const regions: Region[] = [{ district: "system", x0: -coreW, z0: north, x1: coreW, z1: CORE.north }];
  [LEFT, RIGHT].forEach((side, k) => {
    let z = north;
    side.forEach((district, i) => {
      const z1 = z + cols[k].split[i] * BLOCK;
      regions.push(k === 0 ? { district, x0: west, z0: z, x1: -coreW, z1 } : { district, x0: coreW, z0: z, x1: east, z1 });
      z = z1;
    });
  });
  return { west, east, north, south, coreW, regions };
}

/** Which district owns a ground point, or null for the core and land nobody owns. Districts carry
 * on past the board's edge (see the top). `margin` keeps buildings off the border. */
export function districtAt(t: Territory, x: number, z: number, margin = 0): District | null {
  for (const r of t.regions) {
    const x0 = r.district !== "system" && r.x0 === t.west ? -Infinity : r.x0;
    const x1 = r.district !== "system" && r.x1 === t.east ? Infinity : r.x1;
    const z0 = r.district === "system" ? -Infinity : r.z0;
    if (x >= x0 + margin && x <= x1 - margin && z >= z0 + margin && z <= r.z1 - margin) return r.district;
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
  /** While looking back: where each building belongs. */
  private homes: Map<number, { lot: Lot; keys: number[] }> | null = null;
  /** Bumps when a lot is taken or freed. */
  version = 0;
  private gridEdge = 0;
  private overflow = 0;

  constructor(counts: Counts = {}) {
    this.territory = territoryFor(counts);
    const t = this.territory;
    this.cityRadius = Math.hypot((t.east - t.west) / 2, (t.south - t.north) / 2);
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
        // Everyone fills outward from the core, mildly favouring the middle of their stretch.
        const sort = d === "system" ? CORE.north - z + Math.abs(x) * 0.2 : Math.abs(x) + Math.abs(z - mids.get(d)!) * 0.35;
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
    const home = this.homes?.get(p.pid);
    if (home && home.lot.district === p.district && !home.keys.some((k) => this.taken.has(k))) return this.settle(p, home.lot, home.keys);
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
    return this.settle(p, lot, keys);
  }

  private settle(p: Placeable, lot: Lot, keys: number[]): Lot {
    this.version++;
    for (const k of keys) this.taken.add(k);
    this.cellsOf.set(p.pid, keys);
    if (this.homes && !this.homes.has(p.pid)) this.homes.set(p.pid, { lot, keys });
    const anchor = this.anchors.get(p.group_id);
    if (anchor) anchor.members++;
    else this.anchors.set(p.group_id, { district: p.district, x: lot.x, z: lot.z, members: 1 });
    this.lots.set(p.pid, lot);
    this.groupOf.set(p.pid, p.group_id);
    return lot;
  }

  /** From now on every building's place is remembered, starting with the ones standing. */
  remember() {
    this.homes ??= new Map([...this.lots].map(([pid, lot]) => [pid, { lot, keys: this.cellsOf.get(pid)! }]));
  }

  forget() {
    this.homes = null;
  }

  hasHome(pid: number): boolean {
    return !!this.homes?.has(pid);
  }

  /** Standing somewhere else than its remembered place (someone else was on it). */
  awayFromHome(pid: number): boolean {
    const home = this.homes?.get(pid);
    const lot = this.lots.get(pid);
    return !!home && !!lot && (home.lot.x !== lot.x || home.lot.z !== lot.z);
  }

  /** Frees a process's lots. */
  remove(pid: number) {
    const lot = this.lots.get(pid);
    if (!lot) return;
    this.version++;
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
