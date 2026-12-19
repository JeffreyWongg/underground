// Construction sites (PLAN.md Part 2, "Build running"): while a build runs, its building wears
// scaffolding and a tower crane works beside it. When the build finishes the scaffolding comes
// down and the crane lowers away; a build that failed (when macOS tells us, which is rare) leaves
// a small Alarm flag for a while. Short builds stay up long enough to be seen.

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Build, CityStore } from "../app/cityStore";
import type { CityRenderer } from "./cityRenderer";
import { theme } from "./theme";

/** A site stays up at least this long, so a 0.4 s `npm install` still reads. */
const MIN_SITE_S = 2.5;
const GROW_S = 0.8;
const TEARDOWN_S = 1.4;
const FLAG_S = 20;

const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Steel lattice: ledgers, standards and a diagonal brace per bay, drawn on a box's faces.
const latticeVertex = /* glsl */ `
  uniform vec3 uSize;
  varying vec3 vPos;
  varying vec3 vNormal;
  #include <fog_pars_vertex>
  void main() {
    vPos = position * uSize;
    vNormal = normal;
    vec4 mvPosition = modelViewMatrix * vec4(vPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const latticeFragment = /* glsl */ `
  uniform vec3 uSize;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uBay;
  uniform float uNet;
  varying vec3 vPos;
  varying vec3 vNormal;
  #include <fog_pars_fragment>
  float line(float v, float w) {
    float d = abs(v - floor(v + 0.5));
    float fw = fwidth(v);
    return 1.0 - smoothstep(w, w + fw * 1.5, d);
  }
  void main() {
    vec3 n = abs(vNormal);
    // a: across the face, b: up the face (or the other horizontal on top and bottom faces).
    float a = n.x > 0.5 ? vPos.z : vPos.x;
    float halfA = n.x > 0.5 ? uSize.z * 0.5 : uSize.x * 0.5;
    float b = n.y > 0.5 ? vPos.z : vPos.y;
    float halfB = n.y > 0.5 ? uSize.z * 0.5 : uSize.y * 0.5;
    float l = max(line(b / (uBay * 0.85), 0.06), line(a / uBay, 0.05));
    l = max(l, line((a + b) / (uBay * 2.0), 0.035) * 0.8);
    // Corner standards, always drawn, so thin masts read as lattice too.
    float edge = min(halfA - abs(a), n.y > 0.5 ? halfB - abs(b) : 1e3);
    l = max(l, 1.0 - smoothstep(0.012, 0.03, edge));
    float alpha = max(l, uNet) * uOpacity;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(uColor * (0.55 + 0.6 * l), alpha);
    #include <fog_fragment>
  }
`;

function latticeMaterial(size: THREE.Vector3, color: string, bay: number, net: number) {
  return new THREE.ShaderMaterial({
    vertexShader: latticeVertex,
    fragmentShader: latticeFragment,
    uniforms: {
      ...THREE.UniformsLib.fog,
      uSize: { value: size },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 1 },
      uBay: { value: bay },
      uNet: { value: net },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

const failed = (b: Build) => b.exitStatus != null && b.exitStatus !== 0;

/** 0..1 how built the site is, and 0..1 how far it has been taken down, at time `t`. */
export function sitePhase(b: Build, t: number): { grow: number; down: number; gone: boolean } {
  const grow = smooth((t - b.startedAt) / (reduceMotion ? 0.2 : GROW_S));
  if (b.finishedAt == null) return { grow, down: 0, gone: false };
  const from = Math.max(b.finishedAt, b.startedAt + MIN_SITE_S);
  const down = smooth((t - from) / (reduceMotion ? 0.3 : TEARDOWN_S));
  // A failed build's flag outlives the site.
  const flagUntil = failed(b) ? b.finishedAt + FLAG_S : 0;
  return { grow, down, gone: t > from + (reduceMotion ? 0.3 : TEARDOWN_S) && t > flagUntil };
}

const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const solidBox = new THREE.BoxGeometry(1, 1, 1);

function Site({ build, renderer }: { build: Build; renderer: CityRenderer }) {
  const root = useRef<THREE.Group>(null);
  const crane = useRef<THREE.Group>(null);
  const jib = useRef<THREE.Group>(null);
  const hook = useRef<THREE.Group>(null);
  const cable = useRef<THREE.Mesh>(null);
  const light = useRef<THREE.MeshBasicMaterial>(null);
  const flag = useRef<THREE.Group>(null);
  const last = useRef<{ x: number; z: number; w: number; d: number; height: number } | null>(null);
  const seed = (build.pid * 0.618) % 1;

  const scaffSize = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const mastSize = useMemo(() => new THREE.Vector3(0.14, 1, 0.14), []);
  const jibSize = useMemo(() => new THREE.Vector3(2.1, 0.12, 0.12), []);
  const mats = useMemo(
    () => ({
      scaff: latticeMaterial(scaffSize, theme.heat, 0.3, 0.05),
      mast: latticeMaterial(mastSize, theme.heat, 0.16, 0),
      jib: latticeMaterial(jibSize, theme.heat, 0.16, 0),
      solid: new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.concrete).multiplyScalar(1.6), fog: true }),
      steel: new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.heat).multiplyScalar(0.7), fog: true }),
      alarm: new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.alarm).multiplyScalar(1.6), toneMapped: false, side: THREE.DoubleSide }),
    }),
    [scaffSize, mastSize, jibSize],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  useFrame((state) => {
    const t = performance.now() / 1000;
    const found = renderer.siteOf(build.pid);
    // Once the process has gone its building sinks away: keep the lot, at ground level.
    const site = found ?? (last.current && { ...last.current, height: 0 });
    if (!site || !root.current) return;
    if (found) last.current = found;
    const { grow, down } = sitePhase(build, t);
    root.current.position.set(site.x, 0, site.z);

    // Scaffolding: a little wider than the building and a touch taller; climbs up as the site
    // opens, drops and fades when it's taken down.
    const h = Math.max(0.35, site.height + 0.15);
    scaffSize.set(site.w + 0.14, h * grow * (1 - down), site.d + 0.14);
    mats.scaff.uniforms.uOpacity.value = 0.9 * (1 - down);

    // Crane: at the corner of the lot, taller than what it's building, lowered away at the end.
    const H = Math.max(2.2, site.height + 1.3);
    mastSize.y = H;
    if (crane.current) {
      crane.current.position.set(site.w / 2 + 0.22, -H * (1 - grow) - H * down * 1.05, -site.d / 2 - 0.22);
    }
    if (jib.current) {
      jib.current.position.y = H;
      if (!reduceMotion) jib.current.rotation.y = seed * 6.28 + Math.sin(state.clock.elapsedTime * 0.25 + seed * 9) * 1.1;
    }
    // Hook hangs off the trolley and lifts and lowers a load.
    const drop = 0.6 + (H - 0.9) * (0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 0.6 + seed * 5)) * 0.7;
    if (hook.current) hook.current.position.set(1.05, -drop, 0);
    if (cable.current) {
      cable.current.position.set(1.05, -drop / 2, 0);
      cable.current.scale.set(0.012, drop, 0.012);
    }
    // Warning light: a slow blink at the top of the mast.
    if (light.current) light.current.color.setRGB(1, 0.71, 0.28).multiplyScalar(Math.sin(state.clock.elapsedTime * 3 + seed * 7) > 0.2 ? 3 : 0.4);

    if (flag.current) {
      const age = build.finishedAt == null ? 0 : t - build.finishedAt;
      flag.current.visible = failed(build) && age < FLAG_S;
      flag.current.position.set(0, site.height + 0.05, 0);
      flag.current.rotation.y = state.clock.elapsedTime * 0.5;
    }
  });

  return (
    <group ref={root}>
      {/* The shader sizes these boxes, so their bounds are unknown to three: never cull them. */}
      <mesh geometry={unitBox} material={mats.scaff} renderOrder={2} frustumCulled={false} />
      <group ref={crane}>
        <mesh geometry={unitBox} material={mats.mast} renderOrder={2} frustumCulled={false} />
        <group ref={jib}>
          {/* jib out front, counter-jib behind, both one lattice beam */}
          <mesh geometry={solidBox} material={mats.jib} position={[0.6, 0.06, 0]} renderOrder={2} frustumCulled={false} />
          <mesh geometry={solidBox} material={mats.solid} position={[-0.32, -0.02, 0]} scale={[0.26, 0.2, 0.2]} />
          <mesh geometry={solidBox} material={mats.solid} position={[0.05, -0.08, 0.1]} scale={[0.14, 0.14, 0.12]} />
          <mesh geometry={solidBox} material={mats.steel} position={[0, 0.28, 0]} scale={[0.04, 0.45, 0.04]} />
          <mesh position={[0, 0.52, 0]}>
            <sphereGeometry args={[0.045, 10, 8]} />
            <meshBasicMaterial ref={light} toneMapped={false} />
          </mesh>
          <mesh ref={cable} geometry={solidBox} material={mats.steel} />
          <group ref={hook}>
            <mesh geometry={solidBox} material={mats.steel} scale={[0.07, 0.06, 0.07]} />
            <mesh geometry={solidBox} material={mats.solid} position={[0, -0.12, 0]} scale={[0.22, 0.12, 0.16]} />
          </group>
        </group>
      </group>
      <group ref={flag} visible={false}>
        <mesh geometry={solidBox} material={mats.steel} position={[0, 0.3, 0]} scale={[0.02, 0.6, 0.02]} />
        <mesh material={mats.alarm} position={[0.12, 0.5, 0]}>
          <planeGeometry args={[0.24, 0.15]} />
        </mesh>
      </group>
    </group>
  );
}

export function ConstructionSites({ store, renderer }: { store: CityStore; renderer: CityRenderer }) {
  const [builds, setBuilds] = useState<Build[]>([]);
  // Re-render only when the set of sites changes (a build starts, or a site is fully gone).
  const key = useRef("");
  useFrame(() => {
    const t = performance.now() / 1000;
    const live = [...store.builds.values()].filter((b) => !sitePhase(b, t).gone);
    const k = live.map((b) => `${b.pid}:${b.startedAt}`).join(",");
    if (k !== key.current) {
      key.current = k;
      setBuilds(live);
    }
  });
  return (
    <>
      {builds.map((b) => (
        <Site key={`${b.pid}:${b.startedAt}`} build={b} renderer={renderer} />
      ))}
    </>
  );
}
