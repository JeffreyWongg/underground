// One architecture per district (PLAN.md Part 2, "The city grammar").
//
// A building is put together from parts so its details keep their real proportions:
// - body: sits on y = 0, 1 unit tall, 1x1 footprint; the only part that stretches with memory.
// - podium: tall buildings in tower districts stand on a wider, low base.
// - crown: a rooftop piece (spire, setbacks, water tank, mast, dome, billboard...) in real world
//   units that never stretches. Each district has three, picked per building, so neighbours differ.
// Crown pieces carry `aAccent` = 1 for beacons, screens and tips, which glow with the building.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { District } from "../../app/data/contracts";

export interface BuildingStyle {
  /** Short description, shown nowhere; keeps the intent next to the shape. */
  look: string;
  body: () => THREE.BufferGeometry;
  /** Footprint in lot units (x, z) for the block's main building; helpers are a bit smaller. */
  footprint: [number, number];
  /** Multiplies the memory height so districts keep their character (towers tall, workshops low). */
  heightScale: number;
  /** Tall buildings get a wider base and a slimmer shaft. */
  podium: boolean;
  /** Window pattern (buildingMaterial.ts): 0 grid, 1 curtain glass, 2 big panes, 3 tall slots, 4 bands. */
  pattern: number;
  crowns: Array<() => THREE.BufferGeometry>;
}

/** Position + normal only, non-indexed, flat normals: every piece can be merged. */
function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) if (name !== "position") out.deleteAttribute(name);
  out.computeVertexNormals();
  return out;
}

export function box(w: number, h: number, d: number, y0 = 0, x = 0, z = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y0 + h / 2, z);
  return clean(g);
}

export function prism(sides: number, rTop: number, rBottom: number, h: number, y0 = 0, x = 0, z = 0): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, sides, 1);
  g.rotateY(Math.PI / sides);
  g.translate(x, y0 + h / 2, z);
  return clean(g);
}

/** Extrudes a side profile (x across, y up) through z from -d/2 to d/2. */
function profile(points: Array<[number, number]>, d = 1): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  return clean(g);
}

/** A satellite dish: a shallow cone facing sideways, on a short post. */
function dish(r: number, y: number, x = 0, z = 0, turn = 0): THREE.BufferGeometry[] {
  const bowl = new THREE.CylinderGeometry(r, r * 0.35, r * 0.35, 10, 1, true);
  bowl.rotateZ(Math.PI / 2 - 0.5);
  bowl.rotateY(turn);
  bowl.translate(x, y, z);
  return [box(0.03, y, 0.03, 0, x, z), clean(bowl)];
}

/** Marks every vertex of a piece as accent (1) or not (0), so pieces can be merged. */
function tag(g: THREE.BufferGeometry, accent: number): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  g.setAttribute("aAccent", new THREE.Float32BufferAttribute(new Float32Array(n).fill(accent), 1));
  return g;
}

const merge = (...parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;
/** A crown: plain pieces plus accent pieces. */
export const crown = (plain: THREE.BufferGeometry[], accent: THREE.BufferGeometry[] = []) =>
  merge(...plain.map((g) => tag(g, 0)), ...accent.map((g) => tag(g, 1)));

const waterTank = (x: number, z: number, y0 = 0) => [
  ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(0.025, 0.16, 0.025, y0, x + a * 0.1, z + b * 0.1))),
  prism(10, 0.15, 0.15, 0.26, y0 + 0.16, x, z),
  prism(10, 0, 0.17, 0.1, y0 + 0.42, x, z),
];
const hvac = (x: number, z: number, w = 0.24, d = 0.18) => [box(w, 0.1, d, 0, x, z), prism(8, 0.05, 0.05, 0.03, 0.1, x, z)];

export const STYLES: Record<District, BuildingStyle> = {
  system: {
    look: "old downtown: stone blocks with art-deco tops, water tanks and clock towers",
    body: () => box(1, 1, 1),
    footprint: [0.86, 0.86],
    heightScale: 0.9,
    podium: true,
    pattern: 0,
    crowns: [
      // Ziggurat.
      () =>
        crown(
          [box(0.86, 0.2, 0.86), box(0.66, 0.2, 0.66, 0.2), box(0.46, 0.2, 0.46, 0.4), box(0.22, 0.32, 0.22, 0.6)],
          [box(0.06, 0.07, 0.06, 0.92)],
        ),
      // Water tank and a stair hut.
      () => crown([box(0.92, 0.05, 0.92), ...waterTank(0.16, 0.12, 0.05), box(0.26, 0.2, 0.22, 0.05, -0.22, -0.2)]),
      // Clock tower.
      () =>
        crown(
          [box(0.92, 0.05, 0.92), box(0.3, 0.55, 0.3, 0.05, 0.15, 0.15), prism(4, 0, 0.23, 0.32, 0.6, 0.15, 0.15)],
          [box(0.32, 0.09, 0.32, 0.4, 0.15, 0.15)],
        ),
    ],
  },
  browser: {
    look: "glass towers with spires and setbacks",
    body: () => box(1, 1, 1),
    footprint: [0.78, 0.78],
    heightScale: 1.35,
    podium: true,
    pattern: 1,
    crowns: [
      // Spire.
      () => crown([box(0.7, 0.1, 0.7), prism(4, 0.02, 0.34, 1.3, 0.1)], [box(0.025, 0.45, 0.025, 1.4)]),
      // Stepped setbacks with a mast.
      () =>
        crown(
          [box(0.8, 0.34, 0.8), box(0.56, 0.3, 0.56, 0.34), box(0.32, 0.24, 0.32, 0.64), box(0.035, 0.5, 0.035, 0.88)],
          [box(0.07, 0.06, 0.07, 1.38)],
        ),
      // Slanted glass top with a lit edge.
      () => crown([profile([[-0.5, 0], [0.5, 0], [0.5, 0.2], [-0.5, 0.8]], 0.96)], [box(0.05, 0.05, 0.96, 0.78, -0.48)]),
    ],
  },
  dev: {
    look: "workshops with sawtooth roofs, vent stacks and gantries",
    body: () => profile([[-0.5, 0], [0.5, 0], [0.5, 1], [0, 0.7], [0, 1], [-0.5, 0.7]]),
    footprint: [1.0, 0.9],
    heightScale: 0.6,
    podium: false,
    pattern: 2,
    crowns: [
      // Vent stacks.
      () => crown([prism(8, 0.06, 0.07, 0.55, 0, -0.3, 0.2), prism(8, 0.05, 0.06, 0.4, 0, -0.3, -0.15)], [box(0.13, 0.03, 0.13, 0.55, -0.3, 0.2)]),
      // Rooftop gantry with a hook light.
      () =>
        crown(
          [box(0.04, 0.5, 0.04, 0, -0.35, 0), box(0.04, 0.5, 0.04, 0, 0.35, 0), box(0.8, 0.05, 0.06, 0.5)],
          [box(0.06, 0.06, 0.06, 0.38, 0.1, 0)],
        ),
      // HVAC units.
      () => crown([...hvac(0.22, 0.2), ...hvac(-0.2, -0.18, 0.2, 0.2)]),
    ],
  },
  creative: {
    look: "studios with slanted roofs, skylights and rooftop sculpture",
    body: () => profile([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 0.68]]),
    footprint: [0.92, 0.82],
    heightScale: 0.8,
    podium: false,
    pattern: 2,
    crowns: [
      // Skylight.
      () => crown([], [profile([[-0.25, 0], [0.25, 0], [0.25, 0.18]], 0.5)]),
      // Tilted sculpture slab.
      () => {
        const slab = box(0.14, 0.7, 0.3);
        slab.rotateZ(0.35);
        return crown([slab, box(0.3, 0.04, 0.3)], [box(0.05, 0.05, 0.05, 0.66, -0.22, 0)]);
      },
      // Terrace pavilion.
      () => crown([box(0.5, 0.03, 0.5, 0.22), ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(0.03, 0.22, 0.03, 0, a * 0.22, b * 0.22)))], [box(0.4, 0.02, 0.4, 0.2)]),
    ],
  },
  communication: {
    look: "towers with radio masts and dish arrays",
    body: () => prism(8, 0.46, 0.5, 1),
    footprint: [0.86, 0.86],
    heightScale: 1.1,
    podium: true,
    pattern: 3,
    crowns: [
      // Lattice mast with a dish.
      () => crown([prism(3, 0.015, 0.15, 1.5), ...dish(0.14, 0.7, 0.05, 0, 0.6)], [box(0.05, 0.05, 0.05, 1.5)]),
      // Dish array.
      () => crown([box(0.7, 0.04, 0.7), ...dish(0.12, 0.25, -0.18, -0.12, 0.3), ...dish(0.12, 0.3, 0.18, 0.05, 2.0), ...dish(0.1, 0.22, -0.05, 0.22, 3.6)]),
      // Twin antennas.
      () => crown([box(0.03, 1.0, 0.03, 0, -0.12, 0), box(0.03, 0.75, 0.03, 0, 0.14, 0.05)], [box(0.06, 0.05, 0.06, 1.0, -0.12, 0), box(0.06, 0.05, 0.06, 0.75, 0.14, 0.05)]),
    ],
  },
  media: {
    look: "hexagonal halls with domes and glowing billboards",
    body: () => prism(6, 0.5, 0.5, 1),
    footprint: [0.98, 0.98],
    heightScale: 0.72,
    podium: false,
    pattern: 4,
    crowns: [
      // Dome.
      () => {
        const g = new THREE.SphereGeometry(0.4, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);
        return crown([clean(g)], [box(0.05, 0.08, 0.05, 0.4)]);
      },
      // Billboard on legs: the screen glows with the building.
      () => crown([box(0.04, 0.2, 0.04, 0, -0.35, 0), box(0.04, 0.2, 0.04, 0, 0.35, 0)], [box(0.9, 0.42, 0.04, 0.2)]),
      // Lantern ring.
      () => crown([prism(6, 0.3, 0.34, 0.08)], [prism(6, 0.26, 0.26, 0.12, 0.08)]),
    ],
  },
  other: {
    look: "plain blocks with rooftop clutter",
    body: () => box(1, 1, 1),
    footprint: [0.8, 0.8],
    heightScale: 1,
    podium: true,
    pattern: 0,
    crowns: [
      () => crown([box(0.9, 0.05, 0.9), ...hvac(0.2, 0.18), ...hvac(-0.2, -0.15)]),
      () => crown([box(0.9, 0.05, 0.9), ...waterTank(-0.15, 0.1, 0.05)]),
      () => crown([box(0.9, 0.08, 0.9), box(0.03, 0.6, 0.03, 0.08, 0.25, -0.25)], [box(0.06, 0.05, 0.06, 0.68, 0.25, -0.25)]),
    ],
  },
};

const MB = 1024 * 1024;

/** Memory (footprint, as Activity Monitor shows) to building height (world units), log scale. Unknown memory gets a low stub. */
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
