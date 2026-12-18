// The ground: one plane whose shader draws each district's plate, its streets with dashed
// centre lines, and a soft pool of light that brightens with the district's total CPU.
// Plates grow with the district (eased), labels sit on the ground at each plate's south edge.

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Text } from "@react-three/drei";
import * as THREE from "three";
import interUrl from "@fontsource/inter/files/inter-latin-600-normal.woff?url";
import { DISTRICTS, type District } from "../app/contracts";
import type { CityStore } from "../app/cityStore";
import { LOT } from "./layout";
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

const N = DISTRICTS.length;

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
  uniform vec2 uCenter[${N}];
  uniform float uExtent[${N}];
  uniform float uActivity[${N}];
  uniform vec3 uNight;
  uniform vec3 uConcrete;
  uniform vec3 uFogTone;
  uniform vec3 uSignal;
  uniform float uLot;
  varying vec3 vWorld;
  #include <fog_pars_fragment>

  void main() {
    vec2 p = vWorld.xz;
    vec3 col = uNight * 1.15;
    for (int k = 0; k < ${N}; k++) {
      vec2 d = p - uCenter[k];
      float ext = uExtent[k];
      float box = max(abs(d.x), abs(d.y)) - ext;
      // Soft light pool under busy districts.
      float pool = exp(-dot(d, d) / (ext * ext * 1.6 + 1.0));
      col += uSignal * pool * uActivity[k] * 0.10;
      if (box < 0.0) {
        // Plate with streets every 4th lot.
        vec2 cell = d / uLot + 2.0;
        vec2 ci = floor(cell + 0.5);
        vec2 m = mod(ci, 4.0);
        float streetX = step(m.x, 0.5);
        float streetZ = step(m.y, 0.5);
        float street = max(streetX, streetZ);
        vec3 plate = uConcrete * 0.62;
        vec3 road = uNight * 0.9;
        col = mix(plate, road, street) + uSignal * pool * uActivity[k] * 0.10;
        // Dashed centre lines.
        vec2 f = cell + 0.5 - ci; // 0..1 within the cell
        float dashX = streetX * (1.0 - streetZ) * step(abs(f.x - 0.5), 0.03) * step(0.5, fract(cell.y * 1.5));
        float dashZ = streetZ * (1.0 - streetX) * step(abs(f.y - 0.5), 0.03) * step(0.5, fract(cell.x * 1.5));
        col += uFogTone * (dashX + dashZ) * 0.10;
      }
      // Faint plate border.
      col += uFogTone * smoothstep(0.18, 0.0, abs(box)) * 0.10;
    }
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export function Ground({ store, renderer }: { store: CityStore; renderer: CityRenderer }) {
  const extents = useRef(new Float32Array(N));
  const activity = useRef(new Float32Array(N));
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
            uCenter: { value: DISTRICTS.map(() => new THREE.Vector2()) },
            uExtent: { value: new Array(N).fill(0) },
            uActivity: { value: new Array(N).fill(0) },
            uNight: { value: new THREE.Color(theme.night) },
            uConcrete: { value: new THREE.Color(theme.concrete) },
            uFogTone: { value: new THREE.Color(theme.fog) },
            uSignal: { value: new THREE.Color(theme.signal) },
            uLot: { value: LOT },
          },
        ]),
      }),
    [],
  );

  useFrame(({ camera }, dt) => {
    const a = 1 - Math.exp(-dt / 0.3);
    const cpu = new Float32Array(N);
    for (const p of store.processes.values()) cpu[DISTRICTS.indexOf(p.district)] += p.cpu_percent ?? 0;
    const centers = renderer.layout.centers;
    DISTRICTS.forEach((d, k) => {
      material.uniforms.uCenter.value[k].set(centers[d].x, centers[d].z);
      const target = renderer.layout.extent(d) + LOT * 1.1;
      extents.current[k] += (target - extents.current[k]) * a;
      activity.current[k] += (glowFor(cpu[k] / 4) - activity.current[k]) * a;
      material.uniforms.uExtent.value[k] = extents.current[k];
      material.uniforms.uActivity.value[k] = activity.current[k];
      const label = labels.current[k];
      if (label) {
        // Lie on the plate edge nearest the camera and always read upright from where you are.
        const dx = centers[d].x - camera.position.x;
        const dz = centers[d].z - camera.position.z;
        const len = Math.hypot(dx, dz) || 1;
        const off = extents.current[k] + 1.6;
        label.position.set(centers[d].x - (dx / len) * off, 0.03, centers[d].z - (dz / len) * off);
        label.rotation.set(-Math.PI / 2, 0, Math.atan2(-dx, -dz));
        label.visible = extents.current[k] > LOT * 2;
      }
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
          fontSize={2.1}
          letterSpacing={0.25}
          anchorX="center"
          anchorY="top"
          color={theme.fog}
          fillOpacity={0.7}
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
