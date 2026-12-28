// Weather (PLAN.md Part 2): drives the climate from the store every frame, and draws what isn't
// part of the sky or the ground: water in the streets for memory pressure, and a heat shimmer
// over the whole view for temperature. The night tint of the haze follows daylight.

import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BlendFunction, Effect } from "postprocessing";
import type { CityStore } from "../app/cityStore";
import type { CityRenderer } from "./cityRenderer";
import { Climate, climateFrom } from "./climate";
import { HAZE, theme } from "./theme";

/** Updates the climate from the store, and the haze and background colour from daylight. */
export function ClimateDriver({ store, climate, quick }: { store: CityStore; climate: Climate; quick: boolean }) {
  const { scene } = useThree();
  const day = useMemo(() => new THREE.Color(HAZE), []);
  const night = useMemo(() => new THREE.Color(theme.night).multiplyScalar(0.8), []);
  useFrame((_, dt) => {
    let busy = 0;
    for (const p of store.processes.values()) busy += (p.cpu_percent ?? 0) / 100;
    const cores = store.vitals?.cpu_cores?.length ?? 8;
    climate.update(climateFrom(store.vitals, store.memoryPressure, busy, cores), Math.min(dt, 0.1), quick);
    const c = night.clone().lerp(day, climate.daylight);
    if (scene.fog) scene.fog.color.copy(c);
    if (scene.background instanceof THREE.Color) scene.background.copy(c);
  });
  return null;
}

/** Highest the water gets (world units) when memory is critical: over the kerbs, below the
 * shopfronts. Puddles (warn) lie flat on the board. */
const FLOOD_H = 0.32;

const waterVertex = /* glsl */ `
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const waterFragment = /* glsl */ `
  uniform float uFlood;
  uniform float uTime;
  uniform vec4 uDie;
  uniform vec3 uDeep;
  uniform vec3 uSignal;
  uniform vec3 uSky;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), u.x), u.y);
  }
  void main() {
    vec2 p = vWorld.xz;
    // Puddles first (patches that grow), then the whole city under water.
    float n = noise(p * 0.18) * 0.6 + noise(p * 0.55) * 0.4;
    float cover = smoothstep(1.0 - uFlood * 1.35, 1.05 - uFlood * 1.35, n);
    cover = max(cover, smoothstep(0.55, 0.95, uFlood));
    vec2 e = min(p - uDie.xy, uDie.zw - p);
    cover *= smoothstep(0.0, 1.2, min(e.x, e.y));
    if (cover < 0.01) discard;
    // Surface: dark water picking up the sky's glow, with slow ripples catching light.
    float w = sin(p.x * 1.7 + uTime * 1.3 + sin(p.y * 1.1 + uTime * 0.7) * 1.5) * sin(p.y * 1.5 - uTime * 1.1);
    vec3 col = mix(uDeep, uSky, 0.18 + 0.1 * w);
    // Glints: the city's light on the ripples.
    float glint = smoothstep(0.9, 1.0, w) * (0.5 + 0.5 * noise(p * 2.0 + uTime * 0.3));
    col += uSignal * 0.22 * glint;
    gl_FragColor = vec4(col, (0.42 + 0.18 * uFlood) * cover);
    #include <fog_fragment>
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
        fog: true,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uFlood: { value: 0 },
            uTime: { value: 0 },
            uDie: { value: new THREE.Vector4() },
            uDeep: { value: new THREE.Color(theme.night).lerp(new THREE.Color(theme.signal), 0.05) },
            uSignal: { value: new THREE.Color(theme.signal) },
            uSky: { value: new THREE.Color(theme.concrete) },
          },
        ]),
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
  useFrame(({ clock }) => {
    const f = climate.flood;
    mesh.visible = f > 0.01;
    const d = renderer.die;
    mesh.scale.set(d.x1 - d.x0, 1, d.z1 - d.z0);
    mesh.position.set((d.x0 + d.x1) / 2, 0, (d.z0 + d.z1) / 2);
    // Flat puddles up to warn, then the level rises.
    mesh.position.y = 0.015 + FLOOD_H * Math.max(0, (f - 0.5) / 0.5);
    material.uniforms.uFlood.value = f;
    material.uniforms.uDie.value.set(d.x0, d.z0, d.x1, d.z1);
    material.uniforms.uTime.value = clock.elapsedTime;
  });
  return <primitive object={mesh} />;
}

// Heat shimmer: the picture wavers a little, more low in the view where the city is, and warms.
const shimmerFragment = /* glsl */ `
  uniform float uHeat;
  uniform float uMove;
  uniform vec3 uWarm;
  void mainUv(inout vec2 uv) {
    float k = uHeat * uMove * smoothstep(0.85, 0.25, uv.y);
    uv.x += sin(uv.y * 95.0 + time * 6.0 + sin(uv.x * 23.0 + time * 1.7) * 2.0) * 0.0016 * k;
    uv.y += sin(uv.x * 70.0 - time * 4.5) * 0.0011 * k;
  }
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    // Warmth only low in the view, where the city is; the sky keeps its colour.
    vec3 c = inputColor.rgb;
    float low = smoothstep(0.9, 0.35, uv.y);
    c = mix(c, c * vec3(1.06, 1.0, 0.92) + uWarm * 0.012, uHeat * 0.45 * low);
    outputColor = vec4(c, inputColor.a);
  }
`;

export class HeatShimmer extends Effect {
  constructor() {
    super("HeatShimmer", shimmerFragment, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ["uHeat", new THREE.Uniform(0)],
        ["uMove", new THREE.Uniform(1)],
        ["uWarm", new THREE.Uniform(new THREE.Color(theme.heat))],
      ]),
    });
  }
}

/** The shimmer as an effect pass; put it inside the EffectComposer. */
export function HeatEffect({ climate, reduceMotion }: { climate: Climate; reduceMotion: boolean }) {
  const effect = useMemo(() => new HeatShimmer(), []);
  useEffect(() => () => effect.dispose(), [effect]);
  useFrame(() => {
    effect.uniforms.get("uHeat")!.value = climate.heat;
    // Reduce Motion: the warmth stays, the wavering goes.
    effect.uniforms.get("uMove")!.value = reduceMotion ? 0 : 1;
  });
  return <primitive object={effect} dispose={null} />;
}
