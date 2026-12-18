// Deterministic, stable city layout (PLAN.md Part 2, "Layout").
//
// One continuous city on one street grid. Downtown (system) is a disc around a central plaza,
// circled by a ring road. The other six districts are wedges around the ring, separated by
// avenues that run from the ring out to the horizon. Each wedge's angle is sized once, from the
// first snapshot, to how many processes the district has; districts grow outward along their
// wedge. Every 4th grid row and column is a street, so lots come in 3x3 blocks.
//
// A new block root takes the next free lot in its district's fill order (downtown: centre out;
// wedges: from the ring outward, favouring the middle of the wedge). A child takes the free lot
// nearest its block's anchor. A process keeps its lot until it exits. Nothing is ever moved.

import type { District } from "../app/contracts";

export const LOT = 1.25; // world units between lot centres
const STREET_EVERY = 4;
export const PLAZA_R = 3.6 * LOT; // room for the processor landmark in the board look
export const RING_W = 2.4 * LOT; // ring road width
export const AVENUE_W = 2.0 * LOT; // avenue width
const NEAR_RADIUS = 24; // cells searched around a block's anchor for its next building
const BUILDINGS_PER_AREA = 9 / 16 / (LOT * LOT); // streets take 7 of every 16 cells

/** Clockwise from north. Browser sits at the top. */
export const RING_ORDER: District[] = ["browser", "dev", "creative", "media", "other", "communication"];

export interface Sector {
  district: District;
  /** Start angle (radians, atan2(z, x) convention) and angular width. */
  start: number;
  width: number;
}

export interface Territory {
  rSys: number;
  ringOuter: number;
  sectors: Sector[];
}

export type Counts = Partial<Record<District, number>>;

/** Sizes downtown and the wedges for a city, once. 1.6x area headroom for growth. */
export function territoryFor(counts: Counts): Territory {
  const sysArea = ((counts.system ?? 0) / BUILDINGS_PER_AREA) * 1.6 + Math.PI * PLAZA_R * PLAZA_R;
  const rSys = Math.max(7 * LOT, Math.sqrt(sysArea / Math.PI));
  const ringOuter = rSys + RING_W;
  // Wedge angle grows with the square root of the district's size, with a floor so small ones still read.
  const weights = RING_ORDER.map((d) => Math.max(2.2, Math.sqrt(counts[d] ?? 0)));
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * Math.PI * 2);
  let a = -Math.PI / 2 - widths[0] / 2; // browser centred on north (-z)
  const sectors = RING_ORDER.map((district, k) => {
    const s = { district, start: a, width: widths[k] };
    a += widths[k];
    return s;
  });
  return { rSys, ringOuter, sectors };
}

const TAU = Math.PI * 2;
const wrap = (x: number) => ((x % TAU) + TAU) % TAU;

/** Which district owns a ground point, or null for the plaza and roads. `margin` keeps buildings off the kerb. */
export function districtAt(t: Territory, x: number, z: number, margin = 0): District | null {
  const r = Math.hypot(x, z);
  if (r < PLAZA_R + margin) return null;
  if (r < t.rSys - margin) return "system";
  if (r < t.ringOuter + margin) return null;
  const th = Math.atan2(z, x);
  for (const s of t.sectors) {
    const off = wrap(th - s.start);
    if (off < s.width) {
      const toEdge = Math.min(off, s.width - off) * r;
      return toEdge < AVENUE_W / 2 + margin ? null : s.district;
    }
  }
  return null;
}

/** Rough outer radius the city will reach, for framing the camera. */
export function cityRadiusFor(t: Territory, counts: Counts): number {
  let r = t.ringOuter;
  for (const s of t.sectors) {
    const area = ((counts[s.district] ?? 0) / BUILDINGS_PER_AREA) * 1.4;
    r = Math.max(r, Math.sqrt(t.ringOuter * t.ringOuter + (2 * area) / s.width));
  }
  return r;
}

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
  readonly territory: Territory;
  readonly cityRadius: number;
  /** Buildable cells per district, in fill order. */
  private cells = new Map<District, Cell[]>();
  private indexOf = new Map<number, number>(); // cell key -> index in its district list
  private owner = new Map<number, District>(); // cell key -> district
  private firstFree = new Map<District, number>();
  private taken = new Set<number>();
  private lots = new Map<number, Lot>();
  private anchors = new Map<number, { district: District; x: number; z: number; members: number }>();
  private groupOf = new Map<number, number>();
  private outer = new Map<District, number>();
  private gridEdge = 0;
  private overflow = 0;

  constructor(counts: Counts = {}) {
    this.territory = territoryFor(counts);
    this.cityRadius = cityRadiusFor(this.territory, counts);
    const t = this.territory;
    const mids = new Map(t.sectors.map((s) => [s.district, s.start + s.width / 2]));
    // The grid reaches well past the expected city so districts have room to grow.
    const maxCells = Math.ceil(Math.max(this.cityRadius * 1.8 + 24, 110) / LOT);
    this.gridEdge = maxCells * LOT;
    for (let i = -maxCells; i <= maxCells; i++) {
      for (let j = -maxCells; j <= maxCells; j++) {
        if (isStreet(i, j)) continue;
        const x = i * LOT;
        const z = j * LOT;
        const d = districtAt(t, x, z, LOT * 0.5);
        if (!d) continue;
        const r = Math.hypot(x, z);
        const th = Math.atan2(z, x);
        let sort: number;
        if (d === "system") sort = r + th * 1e-3;
        else {
          // From the ring outward, mildly favouring the middle of the wedge.
          const dth = th - mids.get(d)!;
          sort = r + Math.abs(Math.atan2(Math.sin(dth), Math.cos(dth))) * r * 0.35;
        }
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
    const anchor = this.anchors.get(p.group_id);
    const cell =
      (anchor && anchor.district === p.district ? this.nearestFree(p.district, anchor.x, anchor.z) : this.nextFree(p.district)) ??
      this.overflowCell(p.district);
    if (anchor) anchor.members++;
    else this.anchors.set(p.group_id, { district: p.district, x: cell.x, z: cell.z, members: 1 });
    this.taken.add(key(cell.i, cell.j));
    const lot: Lot = { district: p.district, i: cell.i, j: cell.j, x: cell.x, z: cell.z };
    this.lots.set(p.pid, lot);
    this.groupOf.set(p.pid, p.group_id);
    this.outer.set(p.district, Math.max(this.outer.get(p.district) ?? 0, Math.hypot(cell.x, cell.z)));
    return lot;
  }

  /** Frees a process's lot. */
  remove(pid: number) {
    const lot = this.lots.get(pid);
    if (!lot) return;
    const k = key(lot.i, lot.j);
    this.taken.delete(k);
    const idx = this.indexOf.get(k);
    if (idx !== undefined && idx < this.firstFree.get(lot.district)!) this.firstFree.set(lot.district, idx);
    this.lots.delete(pid);
    const g = this.groupOf.get(pid);
    this.groupOf.delete(pid);
    if (g !== undefined) {
      const a = this.anchors.get(g);
      if (a && --a.members <= 0) this.anchors.delete(g);
    }
    // Shrink the district's outer edge if this was the farthest lot.
    if (Math.abs(Math.hypot(lot.x, lot.z) - (this.outer.get(lot.district) ?? 0)) < 1e-6) {
      let r = 0;
      for (const l of this.lots.values()) if (l.district === lot.district) r = Math.max(r, Math.hypot(l.x, l.z));
      this.outer.set(lot.district, r);
    }
  }

  /** Empty lots inside a district's built-up area (out to its farthest building), for street detail. */
  freeLots(d: District): Array<{ i: number; j: number; x: number; z: number }> {
    const r = (this.outer.get(d) ?? 0) + LOT * 0.5;
    const out = [];
    for (const c of this.cells.get(d) ?? []) {
      if (c.sort > r * 1.5) break; // sorted roughly by distance: nothing further can be inside
      if (Math.hypot(c.x, c.z) <= r && !this.taken.has(key(c.i, c.j))) out.push({ i: c.i, j: c.j, x: c.x, z: c.z });
    }
    return out;
  }

  /** Distance from the city centre to a district's farthest lot (0 when empty). */
  outerRadius(d: District): number {
    return this.outer.get(d) ?? 0;
  }

  /**
   * A district outgrew the grid (it was tiny at startup and exploded). Rather than fail, line the
   * extra buildings up beyond the grid edge on the district's centre line. Never expected on a real Mac.
   */
  private overflowCell(d: District): Cell {
    const s = this.territory.sectors.find((q) => q.district === d);
    const ang = s ? s.start + s.width / 2 : 0;
    const n = this.overflow++;
    const r = this.gridEdge + LOT * (2 + n);
    // Off-grid ids, so they never clash with a real cell.
    return { i: 3000 + n, j: 3000, x: Math.cos(ang) * r, z: Math.sin(ang) * r, sort: 0 };
  }

  private nextFree(d: District): Cell | null {
    const list = this.cells.get(d) ?? [];
    for (let n = this.firstFree.get(d) ?? 0; n < list.length; n++) {
      if (!this.taken.has(key(list[n].i, list[n].j))) {
        this.firstFree.set(d, n);
        return list[n];
      }
    }
    return null;
  }

  private nearestFree(d: District, x: number, z: number): Cell | null {
    const i0 = Math.round(x / LOT);
    const j0 = Math.round(z / LOT);
    const list = this.cells.get(d)!;
    for (const [di, dj] of NEAR_OFFSETS) {
      const k = key(i0 + di, j0 + dj);
      if (this.owner.get(k) === d && !this.taken.has(k)) return list[this.indexOf.get(k)!];
    }
    return this.nextFree(d); // the block's neighbourhood is full: start a new spot
  }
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

export function countsOf(procs: Iterable<{ district: District }>): Counts {
  const c: Counts = {};
  for (const p of procs) c[p.district] = (c[p.district] ?? 0) + 1;
  return c;
}
