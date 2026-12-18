// The ground: one shader draws the whole city plan from the layout's territory.
// Central plaza, downtown, the ring road, avenues between the districts (with streetlights,
// running out past the city into the dark), each district's blocks and streets up to its edge,
// and a soft pool of light that brightens with each district's total CPU.

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Text } from "@react-three/drei";
import * as THREE from "three";
import interUrl from "@fontsource/inter/files/inter-latin-600-normal.woff?url";
import { DISTRICTS, type District } from "../app/contracts";
import type { CityStore } from "../app/cityStore";
import { AVENUE_W, LOT, PLAZA_R, RING_ORDER } from "./layout";
import type { CityRenderer } from "./cityRenderer";
import { glowFor } from "./styles";
import { HAZE, theme } from "./theme";

export const DISTRICT_LABEL: Record<District, string> = {
  system: "SYSTEM",
  browser: "BROWSERS",
  dev: "DEVELOPER",
  creative: "CREATIVE",
  communication: "COMMUNICATION",
  media: "MEDIA",
  other: "EVERYTHING ELSE",
};

const S = RING_ORDER.length;

const vertex = /* glsl */ `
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

const fragment = /* glsl */ `
  #define TAU 6.28318530718
  uniform float uLot;
  uniform float uPlazaR;
  uniform float uRSys;
  uniform float uRingOuter;
  uniform float uAveW;
  uniform float uCityR;
  uniform float uSecStart[${S}];
  uniform float uSecWidth[${S}];
  uniform float uSecOuter[${S}];
  uniform float uSecAct[${S}];
  uniform float uSysAct;
  uniform vec3 uNight;
  uniform vec3 uConcrete;
  uniform vec3 uFogTone;
  uniform vec3 uSignal;
  varying vec3 vWorld;
  #include <fog_pars_fragment>

  // A row of streetlights along a road edge: dist = distance from the edge line, along = position along it.
  float lights(float dist, float along, float spacing) {
    float a = (fract(along / spacing) - 0.5) * spacing;
    return smoothstep(0.17, 0.0, length(vec2(dist, a)));
  }

  vec3 blocks(vec2 p, vec3 lotCol) {
    vec2 cell = p / uLot;
    vec2 ci = floor(cell + 0.5);
    vec2 m = mod(ci, 4.0);
    float sx = step(m.x, 0.5);
    float sz = step(m.y, 0.5);
    float street = max(sx, sz);
    vec3 col = mix(lotCol, uNight * 0.95, street);
    vec2 f = cell + 0.5 - ci;
    float dashX = sx * (1.0 - sz) * step(abs(f.x - 0.5), 0.03) * step(0.5, fract(cell.y * 1.5));
    float dashZ = sz * (1.0 - sx) * step(abs(f.y - 0.5), 0.03) * step(0.5, fract(cell.x * 1.5));
    return col + uFogTone * (dashX + dashZ) * 0.09;
  }

  void main() {
    vec2 p = vWorld.xz;
    float r = length(p);
    float th = atan(p.y, p.x);
    vec3 lotCol = uConcrete * 0.7;
    vec3 asphalt = uNight * 0.72;
    vec3 lamp = uFogTone * 2.6;

    // The dark beyond the city: a faint survey grid that fades out.
    vec2 g = abs(fract(p / (uLot * 8.0)) - 0.5);
    float grid = smoothstep(0.49, 0.5, max(g.x, g.y)) * (1.0 - smoothstep(uCityR, uCityR + 90.0, r));
    vec3 col = uNight * 1.05 + uFogTone * grid * 0.035;

    if (r < uPlazaR) {
      // Central plaza: paving with two rings.
      col = uConcrete * 0.9;
      col += uFogTone * 0.08 * smoothstep(0.08, 0.0, abs(r - uPlazaR * 0.55));
      col += uFogTone * 0.12 * smoothstep(0.1, 0.0, abs(r - uPlazaR + 0.15));
      col += uSignal * uSysAct * 0.01;
    } else if (r < uRSys) {
      col = blocks(p, lotCol) + uSignal * uSysAct * 0.01;
    } else if (r < uRingOuter) {
      // Ring road: two lanes, kerbs and lamps on both sides.
      col = asphalt;
      float mid = (uRSys + uRingOuter) * 0.5;
      col += uFogTone * 0.10 * step(abs(r - mid), 0.04) * step(0.5, fract(th * r / 1.2));
      float along = th * r;
      col += lamp * (lights(r - uRSys - 0.35, along, 2.6) + lights(r - uRingOuter + 0.35, along + 1.3, 2.6));
    } else {
      for (int k = 0; k < ${S}; k++) {
        float off = mod(th - uSecStart[k], TAU);
        if (off >= uSecWidth[k]) continue;
        float toEdge = min(off, uSecWidth[k] - off) * r;
        float outer = max(uSecOuter[k], uRingOuter);
        float fill = 1.0 - smoothstep(outer + uLot * 1.0, outer + uLot * 3.0, r);
        if (uSecOuter[k] <= 0.0) fill = 0.0;
        if (toEdge < uAveW * 0.5) {
          // Avenue between two districts, running out past the city into the dark.
          float fade = 1.0 - smoothstep(uCityR + 10.0, uCityR + 110.0, r);
          vec3 road = asphalt + uFogTone * 0.10 * step(toEdge, 0.04) * step(0.5, fract(r / 1.2));
          road += lamp * lights(toEdge - uAveW * 0.5 + 0.35, r, 3.2) * fade;
          col = mix(col, road, max(fade, fill));
        } else {
          vec3 district = blocks(p, lotCol) + uSignal * uSecAct[k] * 0.01;
          col = mix(col, district, fill);
          // Soft kerb where the district ends.
          col += uFogTone * 0.05 * fill * (1.0 - fill) * 4.0;
        }
        break;
      }
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export function Ground({ store, renderer }: { store: CityStore; renderer: CityRenderer }) {
  const outer = useRef(new Float32Array(DISTRICTS.length));
  const activity = useRef(new Float32Array(DISTRICTS.length));
  const cityR = useRef(0);
  const labels = useRef<Array<THREE.Object3D | null>>([]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        fog: true,
        toneMapped: false,
        uniforms: THREE.UniformsUtils.merge([
          THREE.UniformsLib.fog,
          {
            uLot: { value: LOT },
            uPlazaR: { value: PLAZA_R },
            uRSys: { value: 10 },
            uRingOuter: { value: 13 },
            uAveW: { value: AVENUE_W },
            uCityR: { value: 40 },
            uSecStart: { value: new Array(S).fill(0) },
            uSecWidth: { value: new Array(S).fill(0) },
            uSecOuter: { value: new Array(S).fill(0) },
            uSecAct: { value: new Array(S).fill(0) },
            uSysAct: { value: 0 },
            uNight: { value: new THREE.Color(theme.night) },
            uConcrete: { value: new THREE.Color(theme.concrete) },
            uFogTone: { value: new THREE.Color(theme.fog) },
            uSignal: { value: new THREE.Color(theme.signal) },
          },
        ]),
      }),
    [],
  );

  useFrame(({ camera }, dt) => {
    const a = 1 - Math.exp(-dt / 0.3);
    const layout = renderer.layout;
    const t = layout.territory;
    const u = material.uniforms;
    u.uRSys.value = t.rSys;
    u.uRingOuter.value = t.ringOuter;

    const cpu = new Float32Array(DISTRICTS.length);
    for (const p of store.processes.values()) cpu[DISTRICTS.indexOf(p.district)] += p.cpu_percent ?? 0;

    let maxR = t.ringOuter;
    DISTRICTS.forEach((d, k) => {
      outer.current[k] += (layout.outerRadius(d) - outer.current[k]) * a;
      activity.current[k] += (glowFor(cpu[k] / 4) - activity.current[k]) * a;
      maxR = Math.max(maxR, outer.current[k]);
    });
    cityR.current += (maxR - cityR.current) * a;
    u.uCityR.value = cityR.current;
    u.uSysAct.value = activity.current[DISTRICTS.indexOf("system")];
    t.sectors.forEach((s, k) => {
      const di = DISTRICTS.indexOf(s.district);
      u.uSecStart.value[k] = s.start;
      u.uSecWidth.value[k] = s.width;
      u.uSecOuter.value[k] = outer.current[di];
      u.uSecAct.value[k] = activity.current[di];
    });

    // Labels are small signs floating just above each district's tallest building, facing the camera.
    DISTRICTS.forEach((d, k) => {
      const label = labels.current[k];
      if (!label) return;
      let x: number;
      let z: number;
      if (d === "system") {
        x = 0;
        z = 0;
      } else {
        const s = t.sectors.find((q) => q.district === d)!;
        const mid = s.start + s.width / 2;
        const rr = (t.ringOuter + Math.max(outer.current[k], t.ringOuter)) / 2 + LOT;
        x = Math.cos(mid) * rr;
        z = Math.sin(mid) * rr;
      }
      const y = renderer.maxHeight(d) + 2.2;
      label.position.y += (y - label.position.y) * a;
      label.position.x = x;
      label.position.z = z;
      label.quaternion.copy(camera.quaternion);
      // Same size on screen wherever the camera is.
      label.scale.setScalar(Math.min(1.6, Math.max(0.25, label.position.distanceTo(camera.position) / 85)));
      label.visible = outer.current[k] > 1;
    });
  });

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} material={material}>
        <planeGeometry args={[3000, 3000, 1, 1]} />
      </mesh>
      {DISTRICTS.map((d, k) => (
        <Text
          key={d}
          ref={(o: THREE.Object3D | null) => {
            labels.current[k] = o;
          }}
          font={interUrl}
          fontSize={1.05}
          letterSpacing={0.22}
          anchorX="center"
          anchorY="middle"
          color={theme.fog}
          fillOpacity={0.85}
          outlineWidth={0.06}
          outlineColor={theme.night}
          outlineOpacity={0.6}
        >
          {DISTRICT_LABEL[d]}
        </Text>
      ))}
    </group>
  );
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const skyFragment = /* glsl */ `
  uniform vec3 uNight;
  uniform vec3 uHorizon;
  varying vec3 vDir;
  void main() {
    float h = clamp(vDir.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uNight, pow(h, 0.45));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

/** A dark sky with a faint glow at the horizon, like city light on low cloud. */
export function Sky() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uNight: { value: new THREE.Color(theme.night) },
          uHorizon: { value: new THREE.Color(HAZE) },
        },
      }),
    [],
  );
  return (
    <mesh material={material} renderOrder={-1}>
      <sphereGeometry args={[600, 32, 16]} />
    </mesh>
  );
}
