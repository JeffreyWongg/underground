// Docker compounds (PLAN.md Part 2, "Docker container"): each running container is a walled
// compound in the dev district, next to Docker's own buildings. On a circuit board this is a
// shield can: a low perforated metal fence around a section of the board, its rim lit. Inside sit
// stacked shipping containers and a gate light that blinks while the container runs.
//
// On a Mac, Docker Desktop runs containers in a Linux virtual machine, so their processes aren't
// Mac processes and can't stand inside as buildings (src-tauri/src/collector/docker.rs). The
// compound stands for the container itself. Up: the fence rises and the containers are lowered
// in, with a ring through the board. Down: the gate light goes out and the compound sinks and
// fades, pulling a dim ring in.

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore, Container } from "../app/cityStore";
import type { Selection } from "../app/selection";
import type { CityRenderer } from "./cityRenderer";
import { LOT, type Lot } from "./layout";
import { RippleKind } from "./ripples";
import { DISTRICT_HUE, theme } from "./theme";

const RISE_S = 1.1;
const SINK_S = 1.4;
const WALL_H = 0.42;
const WALL_T = 0.06;
const GATE_W = 0.75;

const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** 0..1 how far the compound has risen and sunk at time `t`, and whether it's fully gone. */
export function compoundPhase(c: Container, t: number, quick = !!reduceMotion): { rise: number; sink: number; gone: boolean } {
  const rise = smooth((t - c.upAt) / (quick ? 0.25 : RISE_S));
  if (c.downAt == null) return { rise, sink: 0, gone: false };
  const sinkS = quick ? 0.3 : SINK_S;
  return { rise, sink: smooth((t - c.downAt) / sinkS), gone: t > c.downAt + sinkS };
}

/** Where the containers go inside a compound: `n` boxes in up to 2 rows of 3, two high, lower
 * level first, in a fixed order picked by the container id (so each compound looks its own). */
export function stackSlots(n: number, seed: number): Array<{ col: number; row: number; level: number }> {
  const ground: Array<{ col: number; row: number; level: number }> = [];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) ground.push({ col, row, level: 0 });
  // Deterministic shuffle.
  let s = Math.floor(seed * 2147483647) || 1;
  const rand = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = ground.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [ground[i], ground[j]] = [ground[j], ground[i]];
  }
  const firstLevel = ground.slice(0, Math.min(n, 4));
  const upper = firstLevel.slice(0, Math.max(0, n - firstLevel.length)).map((g) => ({ ...g, level: 1 }));
  return [...firstLevel, ...upper];
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

// Shield-can metal: dark tin with a grid of perforations, its rim lit Signal.
const tinVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying float vY;
  #include <fog_pars_vertex>
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vY = position.y;
    vec4 mvPosition = viewMatrix * w;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const tinFragment = /* glsl */ `
  uniform vec3 uTin;
  uniform vec3 uRim;
  uniform float uHeight;
  uniform float uFade;
  varying vec3 vWorld;
  varying vec3 vNormalW;
  varying float vY;
  #include <fog_pars_fragment>
  void main() {
    vec3 n = abs(vNormalW);
    vec2 uv = n.x > 0.5 ? vWorld.zy : n.z > 0.5 ? vWorld.xy : vWorld.xz;
    vec2 g = fract(uv / 0.07) - 0.5;
    float hole = 1.0 - smoothstep(0.18, 0.26, length(g));
    float y = vY * uHeight;
    // Solid bands at the foot and under the rim, perforated between.
    float band = step(0.08, y) * step(y, uHeight - 0.07);
    vec3 col = uTin * (1.0 - 0.55 * hole * band) * (n.y > 0.5 ? 1.25 : 1.0);
    float rim = smoothstep(uHeight - 0.035, uHeight - 0.005, y);
    col = mix(col, uRim, rim);
    gl_FragColor = vec4(col, uFade);
    #include <fog_fragment>
  }
`;

// Shipping container: corrugated steel, a lit strip along the doors' end.
const boxVertex = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vNormalL;
  #include <fog_pars_vertex>
  void main() {
    vLocal = position;
    vNormalL = normal;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const boxFragment = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uStrip;
  uniform float uLit;
  uniform float uFade;
  varying vec3 vLocal;
  varying vec3 vNormalL;
  #include <fog_pars_fragment>
  void main() {
    vec3 n = abs(vNormalL);
    // Ribs run up the long sides (local x is the container's length, -0.5..0.5).
    float rib = n.z > 0.5 ? 0.5 + 0.5 * sin(vLocal.x * 120.0) : 0.5;
    vec3 col = uBody * (0.8 + 0.35 * rib) * (n.y > 0.5 ? 1.3 : 1.0);
    // Door ends: a frame, and a lit strip near the top.
    if (n.x > 0.5) {
      float frame = step(0.42, max(abs(vLocal.y), abs(vLocal.z)));
      col *= 1.0 - 0.3 * frame;
      float strip = step(0.28, vLocal.y) * step(vLocal.y, 0.4) * step(abs(vLocal.z), 0.38);
      col = mix(col, uStrip, strip * uLit);
    }
    // A faint lit seam along the top of the long sides, so stacks read from far away.
    if (n.z > 0.5) col = mix(col, uStrip * 0.5, step(0.44, vLocal.y) * uLit);
    gl_FragColor = vec4(col, uFade);
    #include <fog_fragment>
  }
`;

const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const centredBox = new THREE.BoxGeometry(1, 1, 1);

function Compound({ container, renderer, onSelect }: { container: Container; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  const [lot, setLot] = useState<Lot | null>(null);
  const root = useRef<THREE.Group>(null);
  const fence = useRef<THREE.Group>(null);
  const boxes = useRef<THREE.Group>(null);
  const lamp = useRef<THREE.MeshBasicMaterial>(null);
  const rang = useRef({ up: false, down: false });
  const seed = useMemo(() => hashId(container.id), [container.id]);
  const slots = useMemo(() => stackSlots(2 + Math.floor(seed * 4), seed), [seed]);

  const mats = useMemo(() => {
    const tin = new THREE.ShaderMaterial({
      vertexShader: tinVertex,
      fragmentShader: tinFragment,
      uniforms: {
        ...THREE.UniformsLib.fog,
        uTin: { value: new THREE.Color(theme.fog).multiplyScalar(0.24) },
        uRim: { value: new THREE.Color(DISTRICT_HUE.dev).multiplyScalar(0.85) },
        uHeight: { value: WALL_H },
        uFade: { value: 1 },
      },
      transparent: true,
      fog: true,
    });
    const box = new THREE.ShaderMaterial({
      vertexShader: boxVertex,
      fragmentShader: boxFragment,
      uniforms: {
        ...THREE.UniformsLib.fog,
        uBody: { value: new THREE.Color(theme.concrete).lerp(new THREE.Color(theme.fog), 0.12 + seed * 0.1) },
        uStrip: { value: new THREE.Color(DISTRICT_HUE.dev) },
        uLit: { value: 1 },
        uFade: { value: 1 },
      },
      transparent: true,
      fog: true,
    });
    const pad = new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.concrete).multiplyScalar(0.7), transparent: true });
    return { tin, box, pad };
  }, [seed]);
  useEffect(() => () => {
    mats.tin.dispose();
    mats.box.dispose();
    mats.pad.dispose();
  }, [mats]);
  // Give the lots back when the compound unmounts (gone, or the city was reset).
  useEffect(() => () => renderer.releaseCompound(container.id), [renderer, container.id]);

  useFrame((state) => {
    if (!lot) {
      const placed = renderer.placeCompound(container.id);
      if (placed) setLot(placed);
      return;
    }
    const t = performance.now() / 1000;
    const { rise, sink } = compoundPhase(container, t);
    if (!rang.current.up && t - container.upAt < 2) renderer.ripple(lot.x, lot.z, RippleKind.Birth);
    rang.current.up = true;
    if (container.downAt != null && !rang.current.down) {
      rang.current.down = true;
      renderer.ripple(lot.x, lot.z, RippleKind.Death);
    }
    const fade = 1 - sink;
    mats.tin.uniforms.uFade.value = fade;
    mats.box.uniforms.uFade.value = fade;
    mats.pad.opacity = fade;
    if (root.current) root.current.position.y = -sink * 0.7;
    if (fence.current) fence.current.scale.y = Math.max(0.001, smooth(rise * 1.6));
    if (boxes.current)
      boxes.current.children.forEach((b, i) => {
        // Lowered in one after another, after the fence is up.
        const k = smooth(rise * 2.2 - 0.9 - i * 0.12);
        b.visible = k > 0;
        b.position.y = (b.userData.y as number) + (1 - k) * 1.4;
      });
    // Gate light: a slow breath while running, out once it's stopping.
    const on = container.downAt == null ? (reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(state.clock.elapsedTime * 2.4 + seed * 6)) : 0;
    if (lamp.current) lamp.current.color.set(DISTRICT_HUE.dev).multiplyScalar(0.25 + 1.1 * on * rise);
    mats.box.uniforms.uLit.value = container.downAt == null ? 0.75 : 0.15;
  });

  if (!lot) return null;
  const W = lot.w * LOT * 0.94;
  const D = lot.d * LOT * 0.94;
  const along = W >= D; // containers lie along the long side
  const long = along ? W : D;
  const short = along ? D : W;
  // Gate on a long side, facing +z (or +x when the compound is turned).
  const gateSide = (W - GATE_W) / 2;
  const L = 0.95;
  const H = 0.34;
  const Wd = 0.4;
  const colStep = Math.min(long - 0.35, 3 * (L + 0.12)) / 3;
  const rowStep = Math.min(short - 0.5, 2 * (Wd + 0.18)) / 2;

  return (
    <group
      ref={root}
      position={[lot.x, 0, lot.z]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta <= 5) onSelect?.({ kind: "compound", id: container.id });
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <mesh geometry={unitBox} material={mats.pad} scale={[W, 0.035, D]} />
      <group ref={fence}>
        {/* back and sides */}
        <mesh geometry={unitBox} material={mats.tin} position={[0, 0, -D / 2]} scale={[W, WALL_H, WALL_T]} />
        <mesh geometry={unitBox} material={mats.tin} position={[-W / 2, 0, 0]} scale={[WALL_T, WALL_H, D]} />
        <mesh geometry={unitBox} material={mats.tin} position={[W / 2, 0, 0]} scale={[WALL_T, WALL_H, D]} />
        {/* front, with the gate gap in the middle */}
        <mesh geometry={unitBox} material={mats.tin} position={[-(GATE_W + gateSide) / 2, 0, D / 2]} scale={[gateSide, WALL_H, WALL_T]} />
        <mesh geometry={unitBox} material={mats.tin} position={[(GATE_W + gateSide) / 2, 0, D / 2]} scale={[gateSide, WALL_H, WALL_T]} />
        {/* gate posts and the lamp */}
        <mesh geometry={unitBox} material={mats.tin} position={[-GATE_W / 2, 0, D / 2]} scale={[0.09, WALL_H + 0.16, 0.09]} />
        <mesh geometry={unitBox} material={mats.tin} position={[GATE_W / 2, 0, D / 2]} scale={[0.09, WALL_H + 0.16, 0.09]} />
        <mesh position={[GATE_W / 2, WALL_H + 0.2, D / 2]}>
          <sphereGeometry args={[0.055, 10, 8]} />
          <meshBasicMaterial ref={lamp} toneMapped={false} />
        </mesh>
      </group>
      <group ref={boxes} rotation={[0, along ? 0 : Math.PI / 2, 0]} position={[0, 0, along ? -0.12 : 0]}>
        {slots.map((s, i) => {
          const y = 0.035 + s.level * (H + 0.02) + H / 2;
          return (
            <mesh
              key={i}
              geometry={centredBox}
              material={mats.box}
              userData={{ y }}
              position={[(s.col - 1) * colStep, y, (s.row - 0.5) * rowStep]}
              scale={[L, H, Wd]}
              visible={false}
            />
          );
        })}
      </group>
    </group>
  );
}

export function Compounds({ store, renderer, onSelect }: { store: CityStore; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  const [list, setList] = useState<Container[]>([]);
  // Re-render only when the set of compounds changes (one comes up, or one is fully gone).
  const key = useRef("");
  useFrame(() => {
    const t = performance.now() / 1000;
    const live = [...store.containers.values()].filter((c) => !compoundPhase(c, t).gone);
    const k = live.map((c) => `${c.id}:${c.upAt}`).join(",");
    if (k !== key.current) {
      key.current = k;
      setList(live);
    }
  });
  return (
    <>
      {list.map((c) => (
        <Compound key={`${c.id}:${c.upAt}`} container={c} renderer={renderer} onSelect={onSelect} />
      ))}
    </>
  );
}
