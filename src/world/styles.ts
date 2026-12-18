// One architecture per district (PLAN.md Part 2, "The city grammar").
// Every geometry sits on y = 0, is 1 unit tall and fits a 1x1 footprint; the instance matrix scales it.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { District } from "../app/contracts";

export interface BuildingStyle {
  /** Short description, shown nowhere; keeps the intent next to the shape. */
  look: string;
  geometry: () => THREE.BufferGeometry;
  /** Footprint in lot units (x, z) for the block's main building; helpers are a bit smaller. */
  footprint: [number, number];
  /** Multiplies the memory height so districts keep their character (towers tall, workshops low). */
  heightScale: number;
}

/** Position + normal only, non-indexed, flat normals: every piece can be merged. */
function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== "position") out.deleteAttribute(name);
  out.computeVertexNormals();
  return out;
}

function box(w: number, h: number, d: number, y0 = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, y0 + h / 2, 0);
  return clean(g);
}

function prism(sides: number, rTop: number, rBottom: number, h: number, y0 = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, sides, 1);
  g.rotateY(Math.PI / sides);
  g.translate(0, y0 + h / 2, 0);
  return clean(g);
}

/** Extrudes a side profile (x across, y up) through z from -0.5 to 0.5. */
function profile(points: Array<[number, number]>): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  return clean(g);
}

const merge = (...parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;

export const STYLES: Record<District, BuildingStyle> = {
  system: {
    look: "old downtown: stocky stepped blocks",
    geometry: () => merge(box(1, 0.78, 1), box(0.72, 0.16, 0.72, 0.78), box(0.4, 0.06, 0.4, 0.94)),
    footprint: [0.86, 0.86],
    heightScale: 0.9,
  },
  browser: {
    look: "glass towers with a crown",
    geometry: () => merge(box(1, 0.9, 1), box(0.62, 0.07, 0.62, 0.9), box(0.08, 0.03, 0.08, 0.97)),
    footprint: [0.74, 0.74],
    heightScale: 1.35,
  },
  dev: {
    look: "workshops with sawtooth roofs",
    geometry: () => profile([[-0.5, 0], [0.5, 0], [0.5, 1], [0, 0.7], [0, 1], [-0.5, 0.7]]),
    footprint: [1.0, 0.9],
    heightScale: 0.6,
  },
  creative: {
    look: "studios with slanted roofs",
    geometry: () => profile([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 0.68]]),
    footprint: [0.92, 0.82],
    heightScale: 0.8,
  },
  communication: {
    look: "octagonal towers with masts",
    geometry: () => merge(prism(8, 0.46, 0.5, 0.86), box(0.05, 0.14, 0.05, 0.86)),
    footprint: [0.86, 0.86],
    heightScale: 1.1,
  },
  media: {
    look: "hexagonal halls",
    geometry: () => merge(prism(6, 0.5, 0.5, 0.85), prism(6, 0.3, 0.42, 0.15, 0.85)),
    footprint: [0.98, 0.98],
    heightScale: 0.72,
  },
  other: {
    look: "plain blocks",
    geometry: () => box(1, 1, 1),
    footprint: [0.8, 0.8],
    heightScale: 1,
  },
};

const MB = 1024 * 1024;

/** Resident memory to building height (world units), log scale. Unknown memory gets a low stub. */
export function heightFor(memoryBytes: number | null): number {
  if (memoryBytes == null) return 0.35;
  const mb = Math.max(0, memoryBytes / MB);
  return 0.3 + 3.0 * Math.log10(1 + mb / 8);
}

/** CPU % (of one core) to glow 0..1, log-ish so 1% shows and 100% is near full. */
export function glowFor(cpuPercent: number | null): number {
  if (cpuPercent == null || cpuPercent <= 0) return 0;
  return Math.min(1, Math.log(1 + cpuPercent) / Math.log(1 + 150));
}
