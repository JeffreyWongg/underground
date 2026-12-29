// Weather: drives the climate from the store every frame (daylight turns the paper
// to blueprint), and draws water in the streets for memory pressure.

import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore } from "../../app/data/cityStore";
import type { CityRenderer } from "../board/cityRenderer";
import { Climate, climateFrom } from "./climate";
import { BOARD, INK_GLSL, PAPER, WATER, ink, setNight } from "../draw/ink";

/** Updates the climate from the store, and every colour from daylight. `onNight` fires when the
 * page should switch between paper and blueprint. */
export function ClimateDriver({ store, climate, quick, onNight }: { store: CityStore; climate: Climate; quick: boolean; onNight?: (night: boolean) => void }) {
  const { scene } = useThree();
  const last = useMemo(() => ({ night: null as boolean | null }), []);
  useFrame(({ clock }, dt) => {
    let busy = 0;
    for (const p of store.processes.values()) busy += (p.cpu_percent ?? 0) / 100;
    const cores = store.vitals?.cpu_cores?.length ?? 8;
    // Looking back, hours go by in a moment, so the weather keeps up.
    climate.update(climateFrom(store.vitals, store.memoryPressure, busy, cores), Math.min(dt, 0.1), quick || store.pastAt != null);
    ink.uTime.value = clock.elapsedTime;
    // Holds each side a little longer, so the muddy half-way passes quickly.
    const n = THREE.MathUtils.smoothstep(1 - climate.daylight, 0.35, 0.75);
    setNight(n);
    if (scene.background instanceof THREE.Color) scene.background.copy(PAPER.value);
    if (n > 0.5 !== last.night) {
      last.night = n > 0.5;
      onNight?.(last.night);
    }
  });
  return null;
}

/** Highest the water gets (world units) when memory is critical: over the kerbs, below the
 * shopfronts. Puddles (warn) lie flat on the board. */
const FLOOD_H = 0.32;

const waterVertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const waterFragment = /* glsl */ `
  uniform float uFlood;
  uniform float uTime;
  uniform vec4 uBoardAt;
  uniform vec3 uWater;
  uniform vec3 uBoard;
  varying vec3 vWorld;
  ${INK_GLSL}
  void main() {
    vec2 p = vWorld.xz;
    // Puddles first (patches that grow), then the whole city under water.
    float n = inoise(p * 0.18) * 0.6 + inoise(p * 0.55) * 0.4;
    float at = 1.02 - uFlood * 1.35;
    float soft = max(fwidth(n), 1e-5); // about a pixel, so the edge is a pen line at any distance
    float cover = max(smoothstep(at, at + soft * 1.5, n), smoothstep(0.55, 0.95, uFlood));
    vec2 e = min(p - uBoardAt.xy, uBoardAt.zw - p);
    cover *= step(0.0, min(e.x, e.y));
    if (cover < 0.01) discard;
    float px = max(length(fwidth(p)) * 0.7071, 1e-5);
    // Little hand-drawn waves in rows, drifting.
    float row = p.y + 0.16 * sin(p.x * 3.0 + uTime * 1.1 + floor(p.y / 1.1) * 2.1);
    float wave = strokes(row, 1.1, px, 1.2) * step(0.55, inoise(vec2(p.x * 0.7 + uTime * 0.12, floor(p.y / 1.1) * 3.7)));
    // The puddle's own edge.
    float rim = (1.0 - smoothstep(uDpr * 0.8, uDpr * 1.8, abs(n - at) / soft)) * (1.0 - smoothstep(0.55, 0.8, uFlood));
    vec3 col = mix(mix(uWater, uBoard, 0.45), uWater, max(wave, rim));
    gl_FragColor = vec4(col, cover * mix(0.72, 0.95, max(wave, rim)));
    #include <colorspace_fragment>
  }
`;

export function Water({ climate, renderer }: { climate: Climate; renderer: CityRenderer }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: waterVertex,
        fragmentShader: waterFragment,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: { ...ink, uFlood: { value: 0 }, uBoardAt: { value: new THREE.Vector4() }, uWater: WATER, uBoard: BOARD },
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  const mesh = useMemo(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material);
    m.renderOrder = 1;
    m.frustumCulled = false;
    return m;
  }, [material]);
  useFrame(() => {
    const f = climate.flood;
    mesh.visible = f > 0.01;
    const d = renderer.board;
    mesh.scale.set(d.x1 - d.x0, 1, d.z1 - d.z0);
    mesh.position.set((d.x0 + d.x1) / 2, 0, (d.z0 + d.z1) / 2);
    // Flat puddles up to warn, then the level rises.
    mesh.position.y = 0.015 + FLOOD_H * Math.max(0, (f - 0.5) / 0.5);
    material.uniforms.uFlood.value = f;
    material.uniforms.uBoardAt.value.set(d.x0, d.z0, d.x1, d.z1);
  });
  return <primitive object={mesh} />;
}
