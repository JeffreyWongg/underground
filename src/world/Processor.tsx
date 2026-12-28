// The processor landmark at the centre of the city: the chip package with one tower per
// core. Performance cores are larger, efficiency cores smaller; each core's top glows with its
// load, in white (the processor belongs to every district), turning warm as the chip heats up.
//
// Live, each tower shows its own core's real load from `vitals.cpu_cores`, and the number of
// towers of each kind comes from there too. Fixtures carry no vitals, so there the cores share the
// city's total CPU with a slow drift per core (a stand-in, never shown as a number).

import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore } from "../app/cityStore";
import type { Climate } from "./climate";
import { theme } from "./theme";

export interface CoreLayout {
  performance: number;
  efficiency: number;
}

/** Until the first `vitals` arrives (and for fixtures): Jeffrey's Mac, an Apple M2. */
export const DEFAULT_CORES: CoreLayout = { performance: 4, efficiency: 4 };

/** Stand-in per-core loads (0..1) from the total CPU percent, until vitals carries real ones. */
export function standInCoreLoads(totalPercent: number, cores: CoreLayout, t: number): number[] {
  const n = cores.performance + cores.efficiency;
  const mean = Math.min(1, totalPercent / (100 * n));
  return Array.from({ length: n }, (_, k) => {
    const drift = 0.75 + 0.5 * (0.5 + 0.5 * Math.sin(t * (0.35 + k * 0.13) + k * 1.7));
    return Math.min(1, mean * drift);
  });
}

const TEXT = new THREE.Color(theme.text);
const HEAT = new THREE.Color(theme.heat);
const CONCRETE = new THREE.Color(theme.concrete);

/** Real per-core loads (0..1) in tower order (performance cores, then efficiency), or null. */
export function realCoreLoads(vitals: CityStore["vitals"]): { layout: CoreLayout; loads: number[] } | null {
  const cores = vitals?.cpu_cores;
  if (!cores || cores.length === 0) return null;
  const perf = cores.filter((c) => c.kind === "performance").map((c) => c.percent / 100);
  const eff = cores.filter((c) => c.kind === "efficiency").map((c) => c.percent / 100);
  return { layout: { performance: perf.length, efficiency: eff.length }, loads: [...perf, ...eff] };
}

export function Processor({ store, climate, size }: { store: CityStore; climate: Climate; size: number }) {
  const [cores, setCores] = useState<CoreLayout>(DEFAULT_CORES);
  const light = useMemo(() => new THREE.Color(), []);
  const loads = useRef<number[]>([]);
  const caps = useRef<Array<THREE.MeshBasicMaterial | null>>([]);
  const bodyMats = useMemo(() => Array.from({ length: cores.performance + cores.efficiency }, coreMaterial), [cores.performance, cores.efficiency]);

  // Package: substrate, heat-spreader frame, then the die with cores in two clusters.
  const s = size;
  const die = s * 0.62;
  const towers = useMemo(() => {
    const out: Array<{ x: number; z: number; w: number; h: number }> = [];
    const gap = die * 0.05;
    // Performance cluster on the left half, efficiency on the right, each a near-square grid.
    // A near-square grid of `count` towers, centred in the strip x0..x1 and across the die.
    const place = (count: number, x0: number, x1: number, h: number) => {
      const cols = Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / cols);
      const w = Math.min((x1 - x0 - gap * (cols + 1)) / cols, (die - gap * (rows + 1)) / rows);
      const cx = (x0 + x1) / 2;
      for (let i = 0; i < count; i++) {
        const c = i % cols;
        const r = Math.floor(i / cols);
        out.push({
          x: cx + (c - (cols - 1) / 2) * (w + gap),
          z: (r - (rows - 1) / 2) * (w + gap),
          w,
          h,
        });
      }
    };
    // Tall enough to read as downtown's landmark from across the city.
    place(cores.performance, -die / 2, die * 0.08, s * 0.95);
    place(cores.efficiency, die * 0.08, die / 2, s * 0.62);
    return out;
  }, [cores.performance, cores.efficiency, die, s]);

  useFrame((state, dt) => {
    let total = 0;
    for (const p of store.processes.values()) total += p.cpu_percent ?? 0;
    const real = realCoreLoads(store.vitals);
    if (real && (real.layout.performance !== cores.performance || real.layout.efficiency !== cores.efficiency)) setCores(real.layout);
    const target = real ? real.loads : standInCoreLoads(total, cores, state.clock.elapsedTime);
    const a = 1 - Math.exp(-dt / 0.25);
    // White when cool, turning to Heat as the chip gets hot.
    light.copy(TEXT).lerp(HEAT, climate.heat);
    towers.forEach((_, k) => {
      const l = (loads.current[k] = (loads.current[k] ?? 0) + ((target[k] ?? 0) - (loads.current[k] ?? 0)) * a);
      const cap = caps.current[k];
      if (cap) {
        // Bright enough to bloom when busy; a dim ember when idle.
        cap.color.copy(light).multiplyScalar(0.12 + 0.95 * l);
      }
      const body = bodyMats[k];
      if (body) {
        body.uniforms.uLoad.value = l;
        (body.uniforms.uLight.value as THREE.Color).copy(light);
      }
    });
  });

  const substrate = useMemo(() => new THREE.Color(theme.night).lerp(CONCRETE, 0.6), []);
  const spreader = useMemo(() => CONCRETE.clone().multiplyScalar(0.8), []);

  return (
    <group>
      {/* Substrate with a ring of pads around the edge. */}
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[s, 0.16, s]} />
        <meshBasicMaterial color={substrate} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <boxGeometry args={[s * 0.84, 0.1, s * 0.84]} />
        <meshBasicMaterial color={spreader} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.27, 0]}>
        <boxGeometry args={[die * 1.04, 0.05, die * 1.04]} />
        <meshBasicMaterial color={CONCRETE.clone().multiplyScalar(0.5)} toneMapped={false} />
      </mesh>
      {/* Gold pins along the package edge, so it reads as a chip from above. */}
      <Pins size={s} />
      {towers.map((tw, k) => (
        <group key={k} position={[tw.x, 0.3, tw.z]}>
          <mesh position={[0, tw.h / 2, 0]}>
            <boxGeometry args={[tw.w, tw.h, tw.w]} />
            <primitive object={bodyMats[k]} attach="material" />
          </mesh>
          <mesh position={[0, tw.h + 0.03, 0]}>
            <boxGeometry args={[tw.w * 0.86, 0.06, tw.w * 0.86]} />
            <meshBasicMaterial
              ref={(m: THREE.MeshBasicMaterial | null) => {
                caps.current[k] = m;
              }}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Pins({ size }: { size: number }) {
  const mesh = useMemo(() => {
    const perSide = 14;
    const geo = new THREE.BoxGeometry(size * 0.022, 0.05, size * 0.07);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.fog).multiplyScalar(0.3), toneMapped: false });
    const m = new THREE.InstancedMesh(geo, mat, perSide * 4);
    const o = new THREE.Object3D();
    let i = 0;
    for (let side = 0; side < 4; side++) {
      for (let k = 0; k < perSide; k++) {
        const along = ((k + 0.5) / perSide - 0.5) * size * 0.86;
        const out = size / 2 + size * 0.03;
        o.position.set(0, 0.03, 0);
        o.rotation.set(0, (side * Math.PI) / 2, 0);
        o.position.x = side % 2 === 0 ? along : (side === 1 ? out : -out);
        o.position.z = side % 2 === 0 ? (side === 0 ? out : -out) : along;
        o.updateMatrix();
        m.setMatrixAt(i++, o.matrix);
      }
    }
    return m;
  }, [size]);
  return <primitive object={mesh} />;
}

// A core tower: shaded faces (no scene lights, so shade by normal), and rows of circuit cells on
// the sides that light up with load, like a die photo.
const coreVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const coreFragment = /* glsl */ `
  uniform float uLoad;
  uniform vec3 uConcrete;
  uniform vec3 uLight;
  varying vec3 vWorld;
  varying vec3 vNormal;
  #include <fog_pars_fragment>
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  void main() {
    vec3 n = normalize(vNormal);
    float shade = n.y > 0.5 ? 1.25 : (abs(n.x) > 0.5 ? 0.95 : 0.75);
    vec3 col = uConcrete * 0.8 * shade;
    if (n.y < 0.5) {
      // Rows of cells: fine across, coarser up the tower.
      vec2 uv = vec2(abs(n.x) > 0.5 ? vWorld.z : vWorld.x, vWorld.y);
      vec2 c = uv * vec2(11.0, 7.0);
      vec2 ci = floor(c);
      vec2 f = fract(c);
      float cell = step(0.12, f.x) * step(f.x, 0.88) * step(0.25, f.y) * step(f.y, 0.75);
      float lit = step(hash(ci), 0.15 + 0.85 * uLoad);
      vec3 glow = uLight;
      col = mix(col, glow * (0.3 + 0.85 * uLoad), cell * lit);
      col = mix(col, uConcrete * 0.6, cell * (1.0 - lit));
    }
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function coreMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: coreVertex,
    fragmentShader: coreFragment,
    fog: true,
    toneMapped: false,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uLoad: { value: 0 },
        uConcrete: { value: new THREE.Color(theme.concrete) },
        uLight: { value: new THREE.Color(theme.text) },
      },
    ]),
  });
}
