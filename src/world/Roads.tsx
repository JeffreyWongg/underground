// Roads to the rest of the world (M3): a destination city on the horizon for every company the
// Mac talks to (placed by bearing from the home city), highways out of each district at right
// angles round the die, in that district's hue, and cars whose number follows the bytes per second.
// The cities themselves are Beam (DESIGN-RULES.md). Rebuilt only when a `connections` arrives (about once a second); cars move
// every frame from typed arrays.

import { useMemo, useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Text } from "@react-three/drei";
import * as THREE from "three";
import interUrl from "@fontsource/inter/files/inter-latin-600-normal.woff?url";
import type { CityStore } from "../app/cityStore";
import type { CityRenderer } from "./cityRenderer";
import type { FocusTarget } from "./camera";
import { DIE_H, DISTRICT_HUE, theme } from "./theme";
import type { District } from "../app/contracts";
import {
  carSpeed,
  carsFor,
  DEST_KEEP_S,
  onRim,
  resample,
  route,
  slotBearing,
  Slots,
  summarise,
  toAngle,
  type DestSummary,
  type P2,
  type Side,
} from "./roadPlan";

const MAX_DESTS = 40;
const TOWERS = 9; // per destination city
const MAX_CARS = 1400;
const ROAD_W = 0.34;
/** The world outside is one step down from the die. */
const LAND_Y = -DIE_H;
const ROAD_Y = LAND_Y + 0.035;
const SAMPLE = 0.25; // car lookup spacing along a road
const ORBIT_GAP = 5; // first orbital lane, outside the city edge
const LANE_W = 0.5;
const DEST_GAP = 34; // horizon cities, beyond the city edge

const WHITE = new THREE.Color("#ffffff");

interface Dest {
  key: string;
  summary: DestSummary;
  slot: number;
  index: number; // 0..MAX_DESTS-1, its block of tower instances
  scale: number; // eased size, 0 while rising from the ground / after sinking
  target: number;
  glow: number;
  lastSeen: number;
}

interface Road {
  key: string;
  district: string;
  dest: string;
  lane: number;
  pts: P2[];
  length: number;
  bytesPerS: number | null;
  glow: number;
}

/** A few towers per city, deterministic from its name: [dx, dz, width, height]. */
function skyline(key: string): [number, number, number, number][] {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  const r = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 4294967296);
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < TOWERS; i++) {
    const a = r() * Math.PI * 2;
    const d = i === 0 ? 0 : 0.9 + r() * 2.4;
    out.push([Math.cos(a) * d, Math.sin(a) * d, 0.8 + r() * 0.9, (i === 0 ? 7 : 2) + r() * (i === 0 ? 4 : 4.5)]);
  }
  return out;
}

export function Roads({
  store,
  renderer,
  reduceMotion,
  onFly,
}: {
  store: CityStore;
  renderer: CityRenderer;
  reduceMotion: boolean;
  /** A destination city was clicked: fly the camera there. */
  onFly?: (t: FocusTarget) => void;
}) {
  const state = useMemo(
    () => ({
      version: -1,
      die: null as CityRenderer["die"] | null,
      slots: new Slots(),
      dests: new Map<string, Dest>(),
      freeIndex: Array.from({ length: MAX_DESTS }, (_, i) => MAX_DESTS - 1 - i),
      roads: new Map<string, Road>(),
      roadList: [] as Road[],
      geometryDirty: true,
      // Cars: road index into roadList, distance along it, direction, speed.
      carRoad: new Int16Array(MAX_CARS).fill(-1),
      carS: new Float32Array(MAX_CARS),
      carDir: new Int8Array(MAX_CARS),
      carSpeed: new Float32Array(MAX_CARS),
      hidden: false,
    }),
    [],
  );

  const towers = useRef<THREE.InstancedMesh>(null);
  const pads = useRef<THREE.InstancedMesh>(null);
  const cars = useRef<THREE.InstancedMesh>(null);
  const roadMesh = useRef<THREE.Mesh>(null);
  const label = useRef<THREE.Object3D>(null);
  const [hover, setHover] = useState<{ index: number; text: string } | null>(null);

  const towerGeo = useMemo(() => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), []);
  const padGeo = useMemo(() => new THREE.RingGeometry(3.6, 4.0, 48).rotateX(-Math.PI / 2), []);
  const carGeo = useMemo(() => new THREE.BoxGeometry(0.34, 0.08, 0.09), []);

  const towerMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uBody: { value: new THREE.Color(theme.concrete) },
          uBeam: { value: new THREE.Color(theme.beam) },
          fogColor: { value: new THREE.Color() },
          fogNear: { value: 1 },
          fogFar: { value: 1000 },
        },
        fog: true,
        vertexShader: /* glsl */ `
          attribute float aGlow;
          varying float vGlow;
          varying vec3 vLocal;
          varying vec3 vNormal2;
          #include <fog_pars_vertex>
          void main() {
            vGlow = aGlow;
            vLocal = position;
            vNormal2 = normal;
            vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uBody;
          uniform vec3 uBeam;
          varying float vGlow;
          varying vec3 vLocal;
          varying vec3 vNormal2;
          #include <fog_pars_fragment>
          void main() {
            // Floors of lit windows; brighter with traffic. Roofs stay dark.
            float side = 1.0 - step(0.5, abs(vNormal2.y));
            float floors = step(0.55, fract(vLocal.y * 9.0));
            float cols = step(0.35, fract((vLocal.x + vLocal.z) * 3.0));
            float lit = side * floors * cols;
            vec3 col = uBody * 0.9 + uBeam * lit * (0.35 + 1.1 * vGlow);
            gl_FragColor = vec4(col, 1.0);
            #include <fog_fragment>
          }`,
      }),
    [],
  );

  const roadMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uMove: { value: reduceMotion ? 0 : 1 },
          fogColor: { value: new THREE.Color() },
          fogNear: { value: 1 },
          fogFar: { value: 1000 },
        },
        fog: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
          attribute vec3 aHue;
          varying vec3 vHue;
          attribute float aAlong;
          attribute float aAcross;
          attribute float aGlow;
          varying float vAlong;
          varying float vAcross;
          varying float vGlow;
          #include <fog_pars_vertex>
          void main() {
            vHue = aHue; vAlong = aAlong; vAcross = aAcross; vGlow = aGlow;
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vHue;
          uniform float uTime;
          uniform float uMove;
          varying float vAlong;
          varying float vAcross;
          varying float vGlow;
          #include <fog_pars_fragment>
          void main() {
            // Two rails in the district's hue, with dashes drifting outward with traffic.
            float edge = smoothstep(0.72, 0.8, abs(vAcross));
            float dash = step(0.7, fract(vAlong * 0.35 - uTime * 0.6 * uMove)) * (1.0 - step(0.25, abs(vAcross)));
            float a = 0.06 + 0.6 * edge + dash * 0.5 * vGlow;
            gl_FragColor = vec4(vHue * (0.35 + 0.75 * vGlow), a);
            #include <colorspace_fragment>
            #include <fog_fragment>
          }`,
      }),
    [reduceMotion],
  );

  const carMat = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);
  const padMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.beam).multiplyScalar(0.7), transparent: true, opacity: 0.5, depthWrite: false }),
    [],
  );

  const towerGlow = useMemo(() => new THREE.InstancedBufferAttribute(new Float32Array(MAX_DESTS * TOWERS), 1), []);
  useMemo(() => towerGeo.setAttribute("aGlow", towerGlow), [towerGeo, towerGlow]);
  const skylines = useMemo(() => new Map<string, ReturnType<typeof skyline>>(), []);

  const carHue = useMemo(() => new THREE.Color(), []);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const sc = useMemo(() => new THREE.Vector3(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);

  /** Where a destination city stands: out past the die's edge, on its bearing. */
  const placeOf = (d: Dest) => onRim(renderer.die, DEST_GAP, toAngle(slotBearing(d.slot)));

  /** Re-reads `connections`: cities come and go, roads are re-routed if the set changed. */
  function update(now: number) {
    const c = store.connections;
    const { dests: seen, roads: wanted } = c
      ? summarise(c, (pid) => store.processes.get(pid)?.district)
      : { dests: new Map<string, DestSummary>(), roads: new Map() };

    for (const [key, s] of seen) {
      let d = state.dests.get(key);
      if (!d) {
        const index = state.freeIndex.pop();
        if (index === undefined) continue; // 40 cities already
        d = { key, summary: s, slot: state.slots.assign(key, s.bearingDeg), index, scale: 0, target: 0, glow: 0, lastSeen: now };
        state.dests.set(key, d);
      }
      d.summary = s;
      d.lastSeen = now;
      d.target = Math.min(2.0, 0.65 + 0.35 * Math.log10(1 + s.connections) + 0.18 * Math.log10(1 + (s.bytesPerS ?? 0) / 1000));
    }
    for (const d of state.dests.values()) if (now - d.lastSeen > DEST_KEEP_S) d.target = 0;

    // Roads: one per district and destination that's still placed.
    const die = renderer.die;
    let changed = die !== state.die;
    state.die = die;
    const keep = new Set<string>();
    for (const [key, w] of wanted) {
      const d = state.dests.get(w.dest);
      if (!d) continue;
      keep.add(key);
      const r = state.roads.get(key);
      if (r) {
        r.bytesPerS = w.bytesPerS;
        continue;
      }
      const used = new Set([...state.roads.values()].map((x) => x.lane));
      let lane = 0;
      while (used.has(lane)) lane++;
      state.roads.set(key, { key, district: w.district, dest: w.dest, lane, pts: [], length: 0, bytesPerS: w.bytesPerS, glow: 0 });
      changed = true;
    }
    for (const key of [...state.roads.keys()]) {
      if (!keep.has(key)) {
        state.roads.delete(key);
        changed = true;
      }
    }
    if (changed) {
      state.roadList = [...state.roads.values()];
      for (const r of state.roadList) {
        const reg = renderer.regions.find((q) => q.district === r.district)!;
        const dest = placeOf(state.dests.get(r.dest)!);
        // Side districts leave by their own edge; downtown by the top or bottom, whichever is nearer.
        const side: Side = r.district === "system" ? (dest.at[1] > 0 ? "s" : "n") : reg.x0 < 0 ? "w" : "e";
        const off = ((r.lane % 9) - 4) * LANE_W;
        const from: P2 =
          side === "n" ? [off, die.z0] : side === "s" ? [off, die.z1] : [side === "w" ? die.x0 : die.x1, (reg.z0 + reg.z1) / 2 + off];
        const to: P2 = [dest.at[0], dest.at[1]];
        const res = resample(route(from, side, to, dest.side, die, ORBIT_GAP + r.lane * LANE_W), SAMPLE);
        r.pts = res.pts;
        r.length = res.length;
      }
      state.geometryDirty = true;
      // Cars on roads that went away (or were renumbered) start over.
      state.carRoad.fill(-1);
    }
  }

  function rebuildRoadGeometry() {
    const mesh = roadMesh.current;
    if (!mesh) return;
    const pos: number[] = [];
    const along: number[] = [];
    const across: number[] = [];
    const glow: number[] = [];
    const hue: number[] = [];
    const index: number[] = [];
    let base = 0;
    for (const r of state.roadList) {
      const p = r.pts;
      const h = new THREE.Color(DISTRICT_HUE[r.district as District]).toArray();
      for (let i = 0; i < p.length; i++) {
        const [x0, z0] = p[Math.max(0, i - 1)];
        const [x1, z1] = p[Math.min(p.length - 1, i + 1)];
        let tx = x1 - x0;
        let tz = z1 - z0;
        const l = Math.hypot(tx, tz) || 1;
        tx /= l;
        tz /= l;
        const nx = -tz * ROAD_W * 0.5;
        const nz = tx * ROAD_W * 0.5;
        const [x, z] = p[i];
        pos.push(x + nx, ROAD_Y, z + nz, x - nx, ROAD_Y, z - nz);
        along.push(i * SAMPLE, i * SAMPLE);
        across.push(1, -1);
        glow.push(0, 0);
        hue.push(...h, ...h);
        if (i < p.length - 1) index.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2);
      }
      base += p.length * 2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aAlong", new THREE.Float32BufferAttribute(along, 1));
    g.setAttribute("aAcross", new THREE.Float32BufferAttribute(across, 1));
    g.setAttribute("aGlow", new THREE.Float32BufferAttribute(glow, 1));
    g.setAttribute("aHue", new THREE.Float32BufferAttribute(hue, 3));
    g.setIndex(index);
    mesh.geometry.dispose();
    mesh.geometry = g;
    state.geometryDirty = false;
  }

  useFrame((frame, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const now = frame.clock.elapsedTime;
    if (!renderer.ready) return;
    if (!state.hidden && towers.current && pads.current && cars.current) {
      // Instances start as identity matrices: hide them all until they're placed.
      const zero = m4.makeScale(0, 0, 0);
      for (let i = 0; i < MAX_DESTS * TOWERS; i++) towers.current.setMatrixAt(i, zero);
      for (let i = 0; i < MAX_DESTS; i++) pads.current.setMatrixAt(i, zero);
      for (let i = 0; i < MAX_CARS; i++) cars.current.setMatrixAt(i, zero);
      // Raycasting uses a bounding sphere computed once; instances move, so make it cover everything.
      towers.current.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
      state.hidden = true;
    }
    if (store.connectionsVersion !== state.version || renderer.die !== state.die) {
      state.version = store.connectionsVersion;
      update(now);
    }
    if (state.geometryDirty) rebuildRoadGeometry();
    roadMat.uniforms.uTime.value = now;

    // Road glow eases toward its traffic.
    const g = roadMesh.current?.geometry.getAttribute("aGlow") as THREE.BufferAttribute | undefined;
    let base = 0;
    for (const r of state.roadList) {
      const target = r.bytesPerS === null ? 0.3 : Math.min(1, Math.log10(1 + r.bytesPerS / 1000) / 3.5);
      r.glow += (target - r.glow) * (1 - Math.exp(-dt / 0.6));
      if (g) for (let i = 0; i < r.pts.length * 2; i++) g.setX(base + i, r.glow);
      base += r.pts.length * 2;
    }
    if (g) g.needsUpdate = true;

    // Destination cities: rise from the ground, sink when nobody talks to them any more.
    const tw = towers.current;
    const pd = pads.current;
    if (tw && pd) {
      for (const d of [...state.dests.values()]) {
        d.scale += (d.target - d.scale) * (1 - Math.exp(-dt / (reduceMotion ? 0.2 : 0.8)));
        const traffic = Math.min(1, Math.log10(1 + (d.summary.bytesPerS ?? 0) / 1000) / 3.5);
        d.glow += (traffic - d.glow) * (1 - Math.exp(-dt / 0.6));
        if (d.target === 0 && d.scale < 0.02) {
          for (let k = 0; k < TOWERS; k++) tw.setMatrixAt(d.index * TOWERS + k, m4.makeScale(0, 0, 0));
          pd.setMatrixAt(d.index, m4.makeScale(0, 0, 0));
          for (const id of d.summary.ids) renderer.destinationSites.delete(id);
          state.dests.delete(d.key);
          state.slots.release(d.key);
          state.freeIndex.push(d.index);
          skylines.delete(d.key);
          continue;
        }
        const [cx, cz] = placeOf(d).at;
        let sk = skylines.get(d.key);
        if (!sk) skylines.set(d.key, (sk = skyline(d.key)));
        for (let k = 0; k < TOWERS; k++) {
          const [dx, dz, w, h] = sk[k];
          const s = d.scale;
          m4.compose(v.set(cx + dx * s, LAND_Y, cz + dz * s), q.identity(), sc.set(w * s, h * s, w * s));
          tw.setMatrixAt(d.index * TOWERS + k, m4);
          towerGlow.setX(d.index * TOWERS + k, d.glow);
        }
        for (const id of d.summary.ids) renderer.destinationSites.set(id, { x: cx, z: cz, height: 9 * d.scale, size: 5 * Math.max(d.scale, 0.6) });
        const ps = d.scale;
        pd.setMatrixAt(d.index, m4.compose(v.set(cx, LAND_Y + 0.03, cz), q.identity(), sc.set(ps, 1, ps)));
      }
      tw.instanceMatrix.needsUpdate = true;
      towerGlow.needsUpdate = true;
      pd.instanceMatrix.needsUpdate = true;
      if (hover && label.current) {
        const d = [...state.dests.values()].find((x) => x.index === hover.index);
        if (d) {
          // Just in front of the city (toward the centre), so it stays on screen below the skyline.
          const [x, z] = placeOf(d).at;
          const k = 1 - (5.5 * Math.max(d.scale, 0.7)) / Math.hypot(x, z);
          label.current.position.set(x * k, 0.4, z * k);
          label.current.quaternion.copy(frame.camera.quaternion);
          label.current.scale.setScalar(Math.max(0.8, label.current.position.distanceTo(frame.camera.position) / 70));
        }
      }
    }

    // Cars: keep each road at its target count; move them along; both directions.
    const cm = cars.current;
    if (!cm) return;
    const want = state.roadList.map((r) => carsFor(r.bytesPerS));
    const have = new Array(state.roadList.length).fill(0);
    for (let i = 0; i < MAX_CARS; i++) if (state.carRoad[i] >= 0) have[state.carRoad[i]]++;
    for (let i = 0; i < MAX_CARS; i++) {
      const ri = state.carRoad[i];
      if (ri >= 0 && have[ri] > want[ri]) {
        state.carRoad[i] = -1;
        have[ri]--;
      }
    }
    let free = 0;
    for (let ri = 0; ri < state.roadList.length; ri++) {
      const r = state.roadList[ri];
      while (have[ri] < want[ri]) {
        while (free < MAX_CARS && state.carRoad[free] >= 0) free++;
        if (free >= MAX_CARS) break;
        state.carRoad[free] = ri;
        state.carS[free] = Math.random() * r.length; // spread out, not a convoy
        state.carDir[free] = Math.random() < 0.5 ? 1 : -1;
        state.carSpeed[free] = carSpeed(r.bytesPerS) * (0.85 + Math.random() * 0.3);
        have[ri]++;
      }
    }
    const slow = reduceMotion ? 0.3 : 1;
    for (let i = 0; i < MAX_CARS; i++) {
      const ri = state.carRoad[i];
      if (ri < 0) {
        cm.setMatrixAt(i, m4.makeScale(0, 0, 0));
        continue;
      }
      const r = state.roadList[ri];
      let s = state.carS[i] + state.carDir[i] * state.carSpeed[i] * dt * slow;
      if (s > r.length) s -= r.length;
      if (s < 0) s += r.length;
      state.carS[i] = s;
      const n = r.pts.length;
      const k = Math.min(n - 2, Math.floor(s / SAMPLE));
      const [x0, z0] = r.pts[k];
      const [x1, z1] = r.pts[k + 1];
      const f = Math.min(1, s / SAMPLE - k);
      const tx = x1 - x0;
      const tz = z1 - z0;
      const l = Math.hypot(tx, tz) || 1;
      // Keep right: outbound on one side of the trace, inbound on the other.
      const off = 0.08 * state.carDir[i];
      const x = x0 + tx * f - (tz / l) * off;
      const z = z0 + tz * f + (tx / l) * off;
      q.setFromAxisAngle(up, Math.atan2(-tz, tx));
      m4.compose(v.set(x, ROAD_Y + 0.06, z), q, sc.set(1, 1, 1));
      cm.setMatrixAt(i, m4);
      cm.setColorAt(i, carHue.set(DISTRICT_HUE[r.district as District]).lerp(WHITE, 0.55));
    }
    cm.instanceMatrix.needsUpdate = true;
    if (cm.instanceColor) cm.instanceColor.needsUpdate = true;
  });

  const onOver = (e: ThreeEvent<PointerEvent>) => {
    if (e.instanceId === undefined) return;
    e.stopPropagation();
    const index = Math.floor(e.instanceId / TOWERS);
    const d = [...state.dests.values()].find((x) => x.index === index);
    if (!d) return;
    const s = d.summary;
    const name = s.org ?? s.key;
    const n = `${s.connections} connection${s.connections === 1 ? "" : "s"}`;
    setHover({ index, text: `${name}${s.countryCode ? ` (${s.countryCode})` : ""}\n${n}` });
  };

  return (
    <group>
      <mesh ref={roadMesh} material={roadMat} frustumCulled={false} renderOrder={1}>
        <bufferGeometry />
      </mesh>
      <instancedMesh
        ref={towers}
        args={[towerGeo, towerMat, MAX_DESTS * TOWERS]}
        frustumCulled={false}
        onPointerOver={onOver}
        onPointerOut={() => setHover(null)}
        onClick={(e) => {
          if (e.instanceId === undefined || e.delta > 5) return;
          e.stopPropagation();
          const d = [...state.dests.values()].find((x) => x.index === Math.floor(e.instanceId! / TOWERS));
          if (d) onFly?.({ target: "destination", id: d.summary.ids[0] });
        }}
      />
      <instancedMesh ref={pads} args={[padGeo, padMat, MAX_DESTS]} frustumCulled={false} />
      <instancedMesh ref={cars} args={[carGeo, carMat, MAX_CARS]} frustumCulled={false} />
      {hover && (
        <Text
          ref={label}
          font={interUrl}
          fontSize={1.1}
          lineHeight={1.3}
          anchorX="center"
          anchorY="bottom"
          textAlign="center"
          color={theme.fog}
          outlineWidth={0.06}
          outlineColor={theme.night}
          outlineOpacity={0.6}
        >
          {hover.text}
        </Text>
      )}
    </group>
  );
}
