// Street detail for the board look: empty lots inside each district hold electronic components
// (capacitors, resistors, small chips, coils) at street scale, so the city reads as built on the
// board and the gaps between buildings aren't bare. Purely decorative: no process behind them.
// Their accents glow with the district's total CPU, like the ground pulses.

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { DISTRICTS, type District } from "../app/contracts";
import type { CityStore } from "../app/cityStore";
import type { CityRenderer } from "./cityRenderer";
import { createBuildingMaterial } from "./buildingMaterial";
import { LOT } from "./layout";
import { box, crown, glowFor, prism } from "./styles";

const PER_KIND = 1500;

/** Each kind: geometry in world units, centred on its lot. */
const KINDS: Array<() => THREE.BufferGeometry> = [
  // Electrolytic capacitor: a can with a lit top ring.
  () => crown([prism(12, 0.17, 0.17, 0.42)], [prism(12, 0.12, 0.12, 0.025, 0.42)]),
  // Resistor on two leads, with colour bands.
  () =>
    crown(
      [box(0.03, 0.14, 0.03, 0, -0.26, 0), box(0.03, 0.14, 0.03, 0, 0.26, 0), box(0.4, 0.13, 0.13, 0.12)],
      [box(0.03, 0.135, 0.135, 0.118, -0.08, 0), box(0.03, 0.135, 0.135, 0.118, 0.06, 0)],
    ),
  // Small chip with pins down both sides.
  () =>
    crown(
      [box(0.56, 0.1, 0.38, 0.02)],
      [-0.2, -0.07, 0.07, 0.2].flatMap((x) => [box(0.05, 0.03, 0.08, 0, x, 0.22), box(0.05, 0.03, 0.08, 0, x, -0.22)]),
    ),
  // Coil: an octagonal ring standing on edge.
  () => {
    const ring = new THREE.TorusGeometry(0.17, 0.06, 5, 8);
    ring.translate(0, 0.23, 0);
    const g = ring.toNonIndexed();
    for (const n of Object.keys(g.attributes)) if (n !== "position") g.deleteAttribute(n);
    g.computeVertexNormals();
    return crown([box(0.3, 0.04, 0.16)], [g]);
  },
];

function hash(i: number, j: number, s: number) {
  const x = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453;
  return x - Math.floor(x);
}

export function Props({ store, renderer }: { store: CityStore; renderer: CityRenderer }) {
  const material = useMemo(() => createBuildingMaterial(0, true), []);
  const parts = useMemo(
    () =>
      KINDS.map((k) => {
        const geom = k();
        const glow = new Float32Array(PER_KIND);
        geom.setAttribute("aGlow", new THREE.InstancedBufferAttribute(glow, 1).setUsage(THREE.DynamicDrawUsage));
        geom.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(PER_KIND), 1));
        geom.setAttribute("aDim", new THREE.InstancedBufferAttribute(new Float32Array(PER_KIND), 1));
        const mesh = new THREE.InstancedMesh(geom, material, PER_KIND);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.raycast = () => {}; // decoration: never hovered
        return { mesh, glow, districtOf: new Int8Array(PER_KIND) };
      }),
    [material],
  );
  useEffect(
    () => () => {
      parts.forEach((p) => p.mesh.geometry.dispose());
      material.dispose();
    },
    [parts, material],
  );

  const seen = useRef({ size: -1, layout: null as unknown, at: 0 });
  const activity = useRef(new Float32Array(DISTRICTS.length));

  useFrame(({ clock }, dt) => {
    const layout = renderer.layout;
    const now = clock.elapsedTime;
    // Rebuild when buildings came or went (at most twice a second).
    if ((layout.size !== seen.current.size || layout !== seen.current.layout) && now - seen.current.at > 0.5 && renderer.ready) {
      seen.current = { size: layout.size, layout, at: now };
      const o = new THREE.Object3D();
      const counts = parts.map(() => 0);
      DISTRICTS.forEach((d: District, di) => {
        for (const c of layout.freeLots(d)) {
          // About half the empty lots get one to three components.
          const n = Math.floor(hash(c.i, c.j, 1) * 6) - 2;
          for (let q = 0; q < n; q++) {
            const kind = Math.floor(hash(c.i, c.j, 2 + q) * KINDS.length);
            const part = parts[kind];
            const idx = counts[kind];
            if (idx >= PER_KIND) continue;
            o.position.set(c.x + (hash(c.i, c.j, 5 + q) - 0.5) * LOT * 0.55, 0, c.z + (hash(c.i, c.j, 9 + q) - 0.5) * LOT * 0.55);
            o.rotation.set(0, Math.floor(hash(c.i, c.j, 13 + q) * 4) * (Math.PI / 2), 0);
            const sc = 0.8 + 0.5 * hash(c.i, c.j, 17 + q);
            o.scale.set(sc, sc, sc);
            o.updateMatrix();
            part.mesh.setMatrixAt(idx, o.matrix);
            part.districtOf[idx] = di;
            counts[kind] = idx + 1;
          }
        }
      });
      parts.forEach((p, k) => {
        p.mesh.count = counts[k];
        p.mesh.instanceMatrix.needsUpdate = true;
      });
    }

    // Accents follow each district's total CPU.
    const cpu = new Float32Array(DISTRICTS.length);
    for (const p of store.processes.values()) cpu[DISTRICTS.indexOf(p.district)] += p.cpu_percent ?? 0;
    const a = 1 - Math.exp(-dt / 0.4);
    DISTRICTS.forEach((_, k) => (activity.current[k] += (glowFor(cpu[k] / 6) * 0.6 - activity.current[k]) * a));
    for (const p of parts) {
      for (let i = 0; i < p.mesh.count; i++) p.glow[i] = activity.current[p.districtOf[i]];
      (p.mesh.geometry.getAttribute("aGlow") as THREE.InstancedBufferAttribute).needsUpdate = true;
    }
    material.uniforms.uTime.value = now;
  });

  return (
    <group>
      {parts.map((p, k) => (
        <primitive key={k} object={p.mesh} />
      ))}
    </group>
  );
}
