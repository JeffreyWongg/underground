// Roads to the rest of the world (M3), the pure part: where destination cities stand on the
// horizon, how highways are routed out of the city, and how many cars a road carries.
//
// Scene convention: north is -z, east is +x, so a bearing b (degrees clockwise from north) points
// along (sin b, -cos b), which is the layout's atan2(z, x) angle b - 90°.

import type { Connections } from "../app/contracts";

/** Horizon slots: destination cities stand at least this far apart (degrees). */
export const SLOT_DEG = 9;
export const SLOTS = 360 / SLOT_DEG;
/** A destination nobody talks to any more stays this long before its city sinks. */
export const DEST_KEEP_S = 12;

export const toAngle = (bearingDeg: number) => ((bearingDeg - 90) * Math.PI) / 180;
export const slotBearing = (slot: number) => slot * SLOT_DEG;

/** One horizon city per organisation: Google's several ASNs are one city. Falls back to the id. */
export function destKey(d: { destination_id: string; org: string | null }): string {
  if (!d.org) return d.destination_id;
  return d.org
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .replace(/\b(inc|llc|ltd|gmbh|corp|corporation|co|company|pbc|limited|plc|sa|ag|bv)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Keeps each destination in the same horizon slot for as long as it's around; a new one takes the
 * free slot nearest its bearing, so cities sharing a country fan out side by side. */
export class Slots {
  private bySlot: (string | null)[] = new Array(SLOTS).fill(null);
  private byKey = new Map<string, number>();

  slotOf(key: string): number | undefined {
    return this.byKey.get(key);
  }

  assign(key: string, bearingDeg: number): number {
    const have = this.byKey.get(key);
    if (have !== undefined) return have;
    const want = Math.round((((bearingDeg % 360) + 360) % 360) / SLOT_DEG) % SLOTS;
    for (let step = 0; step <= SLOTS / 2; step++) {
      // Alternate sides, starting clockwise, so ties are deterministic.
      for (const s of step === 0 ? [want] : [want + step, want - step]) {
        const k = ((s % SLOTS) + SLOTS) % SLOTS;
        if (this.bySlot[k] === null) {
          this.bySlot[k] = key;
          this.byKey.set(key, k);
          return k;
        }
      }
    }
    // Every slot taken (40 destinations at once): share the wanted one.
    this.byKey.set(key, want);
    return want;
  }

  release(key: string) {
    const k = this.byKey.get(key);
    if (k === undefined) return;
    if (this.bySlot[k] === key) this.bySlot[k] = null;
    this.byKey.delete(key);
  }
}

/** Cars on a road: none for an idle socket, more with traffic (log scale), a steady few when the
 * traffic isn't known. */
export function carsFor(bytesPerS: number | null): number {
  if (bytesPerS === null) return 3;
  if (bytesPerS < 100) return 0;
  return Math.min(36, Math.round(2 + 6 * Math.log10(bytesPerS / 1000 + 1)));
}

/** Speed along the road in world units per second. */
export function carSpeed(bytesPerS: number | null): number {
  return 5 + 1.5 * Math.log10((bytesPerS ?? 0) / 1000 + 1);
}

export interface DestSummary {
  key: string;
  /** Every destination_id folded into this city (one organisation can have several ASNs). */
  ids: string[];
  /** For the label. */
  org: string | null;
  countryCode: string | null;
  bearingDeg: number;
  connections: number;
  /** null when no connection to it has traffic data. */
  bytesPerS: number | null;
}

export interface RoadSummary {
  /** `${district}|${destKey}` */
  key: string;
  district: string;
  dest: string;
  bytesPerS: number | null;
}

/** Folds one `connections` into horizon cities and highways (one per district and destination).
 * Local and unknown destinations, and ones without a bearing, have no place on the horizon. */
export function summarise(c: Connections, districtOf: (pid: number) => string | undefined) {
  const info = new Map(c.destinations.map((d) => [d.destination_id, d]));
  const dests = new Map<string, DestSummary>();
  const roads = new Map<string, RoadSummary>();
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  for (const conn of c.connections) {
    const d = info.get(conn.destination_id);
    if (!d || d.bearing_deg === null || d.destination_id === "local" || d.destination_id === "unknown") continue;
    const key = destKey(d);
    const s = dests.get(key) ?? { key, ids: [] as string[], org: d.org, countryCode: d.country_code, bearingDeg: d.bearing_deg, connections: 0, bytesPerS: null };
    if (!s.ids.includes(d.destination_id)) s.ids.push(d.destination_id);
    s.connections++;
    s.bytesPerS = add(s.bytesPerS, conn.bytes_per_s);
    dests.set(key, s);
    const district = districtOf(conn.pid) ?? "other";
    const rk = `${district}|${key}`;
    const r = roads.get(rk) ?? { key: rk, district, dest: key, bytesPerS: null };
    r.bytesPerS = add(r.bytesPerS, conn.bytes_per_s);
    roads.set(rk, r);
  }
  return { dests, roads };
}

export type P2 = [number, number];
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
export type Side = "n" | "e" | "s" | "w";
const CLOCKWISE: Side[] = ["n", "e", "s", "w"];

/** Where a bearing leaves a rectangle `gap` outside the die: the point, and which side it's on. */
export function onRim(die: Rect, gap: number, angle: number): { at: P2; side: Side } {
  const cx = (die.x0 + die.x1) / 2;
  const cz = (die.z0 + die.z1) / 2;
  const hw = (die.x1 - die.x0) / 2 + gap;
  const hd = (die.z1 - die.z0) / 2 + gap;
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const t = Math.min(hw / Math.max(Math.abs(dx), 1e-9), hd / Math.max(Math.abs(dz), 1e-9));
  const side: Side = Math.abs(dx) * hd > Math.abs(dz) * hw ? (dx > 0 ? "e" : "w") : dz > 0 ? "s" : "n";
  return { at: [cx + dx * t, cz + dz * t], side };
}

/** A highway: straight out of the die at `from`, round it on a rectangular orbit `gap` outside,
 * and straight out to the destination on its side. Only right angles. */
export function route(from: P2, side: Side, to: P2, toSide: Side, die: Rect, gap: number): P2[] {
  const o = { x0: die.x0 - gap, z0: die.z0 - gap, x1: die.x1 + gap, z1: die.z1 + gap };
  const onOrbit = (p: P2, s: Side): P2 => (s === "n" ? [p[0], o.z0] : s === "s" ? [p[0], o.z1] : s === "e" ? [o.x1, p[1]] : [o.x0, p[1]]);
  // corners[k]: where side k meets the next one clockwise.
  const corners: P2[] = [[o.x1, o.z0], [o.x1, o.z1], [o.x0, o.z1], [o.x0, o.z0]];
  const a = CLOCKWISE.indexOf(side);
  const b = CLOCKWISE.indexOf(toSide);
  const cw: P2[] = [];
  for (let k = a; k !== b; k = (k + 1) % 4) cw.push(corners[k]);
  const ccw: P2[] = [];
  for (let k = a; k !== b; k = (k + 3) % 4) ccw.push(corners[(k + 3) % 4]);
  const make = (mid: P2[]) => [from, onOrbit(from, side), ...mid, onOrbit(to, toSide), to];
  const len = (p: P2[]) => p.slice(1).reduce((t, q, i) => t + Math.abs(q[0] - p[i][0]) + Math.abs(q[1] - p[i][1]), 0);
  const [p, q] = [make(cw), make(ccw)];
  return len(p) <= len(q) ? p : q;
}

/** Evenly spaced points along a polyline (for cars to look up by distance), plus its length. */
export function resample(pts: P2[], step: number): { pts: P2[]; length: number } {
  const out: P2[] = [pts[0]];
  let carry = 0;
  let length = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const seg = Math.hypot(bx - ax, bz - az);
    length += seg;
    let t = step - carry;
    while (t <= seg) {
      out.push([ax + ((bx - ax) * t) / seg, az + ((bz - az) * t) / seg]);
      t += step;
    }
    carry = seg - (t - step);
  }
  return { pts: out, length };
}
