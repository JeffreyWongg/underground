// Crashes (PLAN.md Part 2, "Crash"): when an app crashes, its building collapses into dust. The
// tower drops into itself with a shudder, chunks break off as the collapse passes them and land
// in a pile, and a cloud of dust rolls out and settles. The rubble stays on the lot (still warm:
// a few chunks glow and cool) and an Alarm ring marks the spot while it's fresh. After a few
// minutes the rubble sinks away and the lot is free again.

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CRASH_KEEP_S, type Crash, type CityStore } from "../app/cityStore";
import type { Selection } from "../app/selection";
import type { CityRenderer, CrashSite } from "./cityRenderer";
import { theme } from "./theme";

export const FALL_S = 1.5;
/** How long a chunk flies from where it broke off to where it lands. */
const FLY_S = 0.8;
const DUST_S = 5;
/** Glowing chunks cool over this long. */
const EMBER_S = 25;
/** The Alarm ring fades over this long. */
const RING_S = 40;
const SINK_S = 4;
const CHUNKS = 64;
/** The first few chunks are big slabs that make the heap. */
const SLABS = 14;
const DUST = 28;

const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeIn = (x: number) => x * x * x;

/** Where each crash's rubble lies, by event id (for the dev camera and, later, inspect). */
export const crashSites = new Map<string, CrashSite>();

/** 0..1 phases of a crash at time `t` (seconds, page clock). */
export function crashPhase(c: Crash, t: number) {
  const age = t - c.at;
  const fall = reduceMotion ? 1 : clamp01(age / FALL_S);
  const sink = clamp01((age - (CRASH_KEEP_S - SINK_S)) / SINK_S);
  return { age, fall, sink, gone: age >= CRASH_KEEP_S };
}

// Faces shaded by their normal (the scene has no lights), per-instance colour, fog.
const shadedVertex = /* glsl */ `
  attribute vec3 aColor;
  varying vec3 vColor;
  varying vec3 vNormal;
  #include <fog_pars_vertex>
  void main() {
    vColor = aColor;
    vNormal = normalize(mat3(modelMatrix * instanceMatrix) * normal);
    vec4 mvPosition = viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const shadedFragment = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  #include <fog_pars_fragment>
  void main() {
    vec3 n = normalize(vNormal);
    float shade = 0.62 + 0.38 * max(0.0, dot(n, normalize(vec3(0.35, 1.0, 0.55))));
    gl_FragColor = vec4(vColor * shade, 1.0);
    #include <fog_fragment>
  }
`;

// Dust: soft round puffs that grow and thin out.
const dustVertex = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  uniform float uScale;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = aAlpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const dustFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  #include <fog_pars_fragment>
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float a = (1.0 - smoothstep(0.2, 1.0, dot(p, p))) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <fog_fragment>
  }
`;

const chunkGeometry = new THREE.BoxGeometry(1, 1, 1);
const towerGeometry = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const ZERO = new THREE.Vector3(0, 0, 0);
const ringGeometry = new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2);

/** Deterministic 0..1 noise per crash and index. */
function rnd(seed: number, i: number) {
  const x = Math.sin(seed * 91.7 + i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

interface Chunk {
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** Seconds after the crash when the collapse reaches it and it breaks off. */
  breakAt: number;
  size: THREE.Vector3;
  spin: THREE.Vector3;
  rest: THREE.Euler;
  ember: number; // 0 = plain concrete, else how hot it glows
}

function makeChunks(site: CrashSite, seed: number): Chunk[] {
  const { w, d, height } = site;
  const spread = Math.max(w, d) * 0.55 + 0.2;
  const heap = Math.min(0.55, 0.12 + height * 0.05);
  const scale = Math.min(1, 0.45 + Math.sqrt(Math.min(w, d)) * 0.6);
  const out: Chunk[] = [];
  for (let i = 0; i < CHUNKS; i++) {
    const r = (k: number) => rnd(seed, i * 11 + k);
    const slab = i < SLABS;
    const h = r(0) * height;
    const ang = r(1) * Math.PI * 2;
    // Slabs pile in the middle; chunks scatter over the lot, a few roll into the street.
    const dist = slab ? Math.sqrt(r(2)) * spread * 0.45 : Math.pow(r(2), 0.6) * spread * (r(3) < 0.12 ? 1.5 : 1);
    const s = slab ? (0.35 + 0.3 * r(4)) * scale * Math.max(1, Math.min(w, d) * 0.6) : (0.07 + 0.17 * r(4)) * scale;
    const size = slab
      ? new THREE.Vector3(s * (0.8 + r(5) * 0.6), s * (0.25 + r(6) * 0.25), s * (0.8 + r(7) * 0.6))
      : new THREE.Vector3(s * (0.7 + r(5) * 0.8), s * (0.4 + r(6) * 0.5), s * (0.7 + r(7) * 0.8));
    // Higher toward the middle of the heap.
    const lift = Math.max(0, 1 - dist / spread) * heap;
    out.push({
      from: new THREE.Vector3(site.x + (r(8) - 0.5) * w * 0.8, h, site.z + (r(9) - 0.5) * d * 0.8),
      to: new THREE.Vector3(site.x + Math.cos(ang) * dist, size.y * 0.4 + lift * (slab ? 0.6 + 0.4 * r(10) : r(10)), site.z + Math.sin(ang) * dist),
      breakAt: reduceMotion ? 0 : FALL_S * (1 - h / Math.max(height, 0.01)) * 0.9,
      size,
      spin: new THREE.Vector3(r(11) * 9 - 4.5, r(12) * 9 - 4.5, r(13) * 9 - 4.5),
      rest: slab ? new THREE.Euler(r(14) * 0.5 - 0.25, r(15) * Math.PI, r(16) * 0.5 - 0.25) : new THREE.Euler(r(14) * 0.9 - 0.45, r(15) * Math.PI, r(16) * 0.9 - 0.45),
      ember: !slab && r(17) < 0.16 ? 0.4 + r(18) * 0.5 : 0,
    });
  }
  return out;
}

// The falling tower: concrete faces with rows of windows (world-sized, so they don't squash as it
// drops), lit Alarm at first and going dark as it comes down.
const towerVertex = /* glsl */ `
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
const towerFragment = /* glsl */ `
  uniform vec3 uConcrete;
  uniform vec3 uLit;
  uniform float uOn;
  uniform float uDrop;
  varying vec3 vWorld;
  varying vec3 vNormal;
  #include <fog_pars_fragment>
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
  void main() {
    vec3 n = normalize(vNormal);
    float shade = n.y > 0.5 ? 1.2 : (abs(n.x) > 0.5 ? 0.95 : 0.72);
    vec3 col = uConcrete * shade;
    if (n.y < 0.5) {
      // Floors slide down with the collapse, so the facade reads as falling, not shrinking.
      vec2 uv = vec2(abs(n.x) > 0.5 ? vWorld.z : vWorld.x, vWorld.y + uDrop);
      vec2 c = uv * vec2(5.0, 4.0);
      vec2 f = fract(c);
      float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.75);
      float lit = step(1.0 - uOn, hash(floor(c)));
      col = mix(col, uLit, win * lit);
      col *= 1.0 - 0.25 * win * (1.0 - lit);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }
`;

function Collapse({ crash, site, onDone }: { crash: Crash; site: CrashSite; onDone: () => void }) {
  const seed = (crash.pid ?? 1) * 0.618 + crash.at;
  const chunks = useMemo(() => makeChunks(site, seed), [site, seed]);
  const tower = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const root = useRef<THREE.Group>(null);

  const concrete = useMemo(() => new THREE.Color(theme.concrete).multiplyScalar(1.9), []);
  const heat = useMemo(() => new THREE.Color(theme.heat), []);
  const { mesh: chunkMesh, colors } = useMemo(() => {
    const colors = new THREE.InstancedBufferAttribute(new Float32Array(CHUNKS * 3), 3);
    const g = chunkGeometry.clone();
    g.setAttribute("aColor", colors);
    const mat = new THREE.ShaderMaterial({
      vertexShader: shadedVertex,
      fragmentShader: shadedFragment,
      uniforms: { ...THREE.UniformsLib.fog },
      fog: true,
    });
    const mesh = new THREE.InstancedMesh(g, mat, CHUNKS);
    mesh.frustumCulled = false;
    mesh.userData.crashEventId = crash.eventId;
    return { mesh, colors };
  }, [crash.eventId]);
  const towerMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: towerVertex,
        fragmentShader: towerFragment,
        uniforms: {
          ...THREE.UniformsLib.fog,
          uConcrete: { value: concrete.clone().multiplyScalar(0.75) },
          uLit: { value: new THREE.Color(theme.alarm).multiplyScalar(1.4) },
          uOn: { value: 0.5 },
          uDrop: { value: 0 },
        },
        fog: true,
      }),
    [concrete],
  );
  const ringMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.alarm).multiplyScalar(1.6), transparent: true, depthWrite: false, toneMapped: false }),
    [],
  );

  const dust = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(DUST * 3), 3));
    geo.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(DUST), 1));
    geo.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(DUST), 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: dustVertex,
      fragmentShader: dustFragment,
      uniforms: { ...THREE.UniformsLib.fog, uColor: { value: new THREE.Color(theme.fog).multiplyScalar(0.75) }, uScale: { value: 300 } },
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    return pts;
  }, []);

  useEffect(
    () => () => {
      chunkMesh.geometry.dispose();
      (chunkMesh.material as THREE.Material).dispose();
      dust.geometry.dispose();
      (dust.material as THREE.Material).dispose();
      towerMat.dispose();
      ringMat.dispose();
    },
    [chunkMesh, dust, towerMat, ringMat],
  );

  const m = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const e = useMemo(() => new THREE.Euler(), []);
  const p = useMemo(() => new THREE.Vector3(), []);
  const c = useMemo(() => new THREE.Color(), []);
  const done = useRef(false);

  useFrame((state) => {
    const t = performance.now() / 1000;
    const ph = crashPhase(crash, t);
    if (ph.gone) {
      if (!done.current) {
        done.current = true;
        onDone();
      }
      return;
    }
    const age = ph.age;
    if (root.current) root.current.position.y = -ph.sink * 0.8;

    // The tower drops into itself, shuddering and leaning a little.
    if (tower.current) {
      const left = 1 - easeIn(ph.fall);
      tower.current.visible = left > 0.01;
      const shake = (1 - ph.fall) * 0.04 * Math.min(1, site.w);
      tower.current.position.set(site.x + Math.sin(age * 53) * shake, 0, site.z + Math.cos(age * 47) * shake);
      tower.current.scale.set(site.w, Math.max(0.001, site.height * left), site.d);
      tower.current.rotation.set(Math.sin(seed) * 0.06 * ph.fall, 0, Math.cos(seed) * 0.06 * ph.fall);
      towerMat.uniforms.uDrop.value = site.height * (1 - left);
      // Windows flicker Alarm, then go out floor by floor.
      towerMat.uniforms.uOn.value = Math.max(0, 0.55 - ph.fall * 0.7) * (0.7 + 0.3 * Math.sin(age * 31));
    }

    // Chunks: hidden inside the tower until the collapse reaches them, then a short arc to the pile.
    const arr = chunkMesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < CHUNKS; i++) {
      const ch = chunks[i];
      const k = reduceMotion ? 1 : clamp01((age - ch.breakAt) / FLY_S);
      const visible = age >= ch.breakAt || reduceMotion;
      p.lerpVectors(ch.from, ch.to, k);
      p.y = THREE.MathUtils.lerp(ch.from.y, ch.to.y, k * k) + Math.sin(k * Math.PI) * 0.35;
      if (k < 1) e.set(ch.spin.x * k, ch.spin.y * k, ch.spin.z * k);
      else e.copy(ch.rest);
      q.setFromEuler(e);
      m.compose(p, q, visible ? ch.size : ZERO);
      m.toArray(arr, i * 16);
      // Embers glow Heat and cool to concrete; the first moments flash brighter.
      const heatLeft = ch.ember * Math.max(0, 1 - age / EMBER_S) * (0.75 + 0.25 * Math.sin(state.clock.elapsedTime * 2.3 + i));
      c.copy(concrete).multiplyScalar(i < SLABS ? 0.8 : 1).lerp(heat, Math.min(0.85, heatLeft)).multiplyScalar(1 + heatLeft * 1.4);
      colors.setXYZ(i, c.r, c.g, c.b);
    }
    chunkMesh.instanceMatrix.needsUpdate = true;
    colors.needsUpdate = true;

    // Dust: rolls out from the base, rises a little, thins out.
    const pos = dust.geometry.getAttribute("position") as THREE.BufferAttribute;
    const size = dust.geometry.getAttribute("aSize") as THREE.BufferAttribute;
    const alpha = dust.geometry.getAttribute("aAlpha") as THREE.BufferAttribute;
    const spread = Math.max(site.w, site.d) * 0.6 + 0.4;
    for (let i = 0; i < DUST; i++) {
      const start = rnd(seed, 500 + i) * FALL_S * 0.8;
      const life = clamp01((age - start) / DUST_S);
      const ang = rnd(seed, 600 + i) * Math.PI * 2;
      const out = spread * (0.3 + 1.6 * Math.sqrt(life)) * (0.6 + 0.6 * rnd(seed, 700 + i));
      const up = rnd(seed, 800 + i) * Math.min(site.height, 4) * (0.15 + 0.5 * life);
      pos.setXYZ(i, site.x + Math.cos(ang) * out, 0.15 + up, site.z + Math.sin(ang) * out);
      size.setX(i, (0.6 + 1.4 * life) * (0.8 + 0.6 * rnd(seed, 900 + i)) * (0.8 + spread * 0.4));
      alpha.setX(i, age < start ? 0 : 0.55 * (1 - life) * Math.min(1, (age - start) * 4));
    }
    pos.needsUpdate = true;
    size.needsUpdate = true;
    alpha.needsUpdate = true;
    (dust.material as THREE.ShaderMaterial).uniforms.uScale.value = state.size.height * state.viewport.dpr * 0.5;

    // Alarm ring around the lot, pulsing while fresh.
    if (ring.current) {
      const fresh = Math.max(0, 1 - age / RING_S);
      const r = Math.max(site.w, site.d) * 0.62 + 0.35;
      ring.current.scale.setScalar(r * (1 + 0.04 * Math.sin(age * 4)));
      ring.current.position.set(site.x, 0.02, site.z);
      ringMat.opacity = 0.15 + 0.75 * fresh * (0.6 + 0.4 * Math.sin(age * 4));
    }
  });

  return (
    <group ref={root}>
      <mesh ref={tower} geometry={towerGeometry} material={towerMat} />
      <primitive object={chunkMesh} />
      <primitive object={dust} />
      <mesh ref={ring} geometry={ringGeometry} material={ringMat} renderOrder={2} />
    </group>
  );
}

/** One crash: takes the building's place, plays the collapse, then frees the lot. */
function CrashSiteView({ crash, renderer, onSelect }: { crash: Crash; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  // Read once, when the crash arrives: the building is hidden from then on.
  const [site] = useState(() => (crash.pid == null ? null : renderer.collapse(crash.pid)));
  useEffect(() => {
    if (!site) return;
    crashSites.set(crash.eventId, site);
    return () => {
      crashSites.delete(crash.eventId);
      if (crash.pid != null) renderer.releaseLot(crash.pid);
    };
  }, [crash, site, renderer]);
  if (!site) return null;
  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta <= 5) onSelect?.({ kind: "crash", eventId: crash.eventId });
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <Collapse crash={crash} site={site} onDone={() => crash.pid != null && renderer.releaseLot(crash.pid)} />
    </group>
  );
}

export function Crashes({ store, renderer, onSelect }: { store: CityStore; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  const [crashes, setCrashes] = useState<Crash[]>([]);
  // Re-render only when the set of crashes changes.
  const key = useRef("");
  useFrame(() => {
    const t = performance.now() / 1000;
    const live = [...store.crashes.values()].filter((c) => !crashPhase(c, t).gone);
    const k = live.map((c) => c.eventId).join(",");
    if (k !== key.current) {
      key.current = k;
      setCrashes(live);
    }
  });
  return (
    <>
      {crashes.map((c) => (
        <CrashSiteView key={c.eventId} crash={c} renderer={renderer} onSelect={onSelect} />
      ))}
    </>
  );
}
