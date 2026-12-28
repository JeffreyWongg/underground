// Wires (PLAN.md Part 2): one per thread, from a process to the process that started it, or to the
// processor when macOS itself did. They run at right angles through the streets in stacked layers,
// like the metal on a chip. This is the pure part: where each wire goes.

import { BLOCK, PLAZA_R } from "./layout";

/** At most this many wires per process, so one huge process doesn't fill a street. */
export const MAX_WIRES = 12;
/** Side-by-side tracks in a street, and how far apart. */
export const TRACKS = 17;
export const PITCH = 0.058;
/** Stacked layers per direction. */
export const LAYERS = 4;
const layerY = (l: number, along: "x" | "z") => 0.1 + 0.26 * l + (along === "x" ? 0.13 : 0);

export interface End {
  x: number;
  z: number;
  w: number;
  d: number;
}
export type P3 = [number, number, number];

/** One wire per thread, up to MAX_WIRES; one when macOS won't say. */
export const wireCount = (threads: number | null | undefined) => Math.min(MAX_WIRES, Math.max(1, threads ?? 1));

/** The street line beside `v` on the side facing `toward`. */
function street(v: number, toward: number): number {
  const lo = Math.floor(v / BLOCK) * BLOCK;
  return toward >= v ? lo + BLOCK : lo;
}

const track = (t: number) => ((t % TRACKS) - (TRACKS - 1) / 2) * PITCH;

/** The corners of wire `k` of `n` from a building to another (or to the processor: null).
 * `seed` (0..1) picks its tracks, so a wire always takes the same path. */
export function wirePath(from: End, to: End | null, k: number, n: number, seed: number): P3[] {
  const base = Math.floor(seed * TRACKS * LAYERS);
  const t = base + k;
  const layer = Math.floor(t / TRACKS) % LAYERS;
  const a = track(t);
  const b = track(t * 7 + 3); // a different track after the corner, so bundles fan out
  const spread = n > 1 ? k / (n - 1) - 0.5 : 0; // -0.5..0.5 across a wall
  const target: End = to ?? { x: 0, z: 0, w: PLAZA_R * 1.3, d: PLAZA_R * 1.3 };
  // To the processor, come in on the side the building is on. Otherwise either way round.
  const xFirst = to ? seed < 0.5 : Math.abs(from.x) > Math.abs(from.z);
  // Wires to the processor use its whole side, not one point.
  const land = to ? spread * 0.7 : ((seed * 13.7 + k * 0.021) % 1) - 0.5;
  const yx = layerY(layer, "x");
  const yz = layerY(layer, "z");
  const edge = (c: number, size: number, toward: number) => c + (toward > c ? size / 2 : -size / 2);
  if (xFirst) {
    // Out to the row street, along it, down the target's column street, and in from the side.
    const x0 = from.x + spread * from.w * 0.7;
    const row = street(from.z, target.z) + a;
    const col = (to ? street(target.x, from.x) : Math.sign(from.x || 1) * BLOCK) + b;
    const z1 = target.z + land * target.d;
    return [
      [x0, yz, edge(from.z, from.d, row)],
      [x0, yz, row],
      [x0, yx, row],
      [col, yx, row],
      [col, yz, row],
      [col, yz, z1],
      [col, yx, z1],
      [edge(target.x, target.w, col), yx, z1],
    ];
  }
  const z0 = from.z + spread * from.d * 0.7;
  const col = street(from.x, target.x) + a;
  const row = (to ? street(target.z, from.z) : Math.sign(from.z || 1) * BLOCK) + b;
  const x1 = target.x + land * target.w;
  return [
    [edge(from.x, from.w, col), yx, z0],
    [col, yx, z0],
    [col, yz, z0],
    [col, yz, row],
    [col, yx, row],
    [x1, yx, row],
    [x1, yz, row],
    [x1, yz, edge(target.z, target.d, row)],
  ];
}
