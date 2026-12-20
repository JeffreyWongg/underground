// Spikes (PLAN.md city grammar: "Building pulses and its rooftop light turns Alarm"): above each
// spiking building a shaft of light beats up from its roof, Alarm for the spike that matters most
// (the newest, unless a crash's Alarm is up) and Heat for the others. The roof and windows beat
// with it (buildingMaterial). Additive, so it reads from across the city without hiding anything.

import { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityRenderer } from "./cityRenderer";
import { theme } from "./theme";

const MAX = 32;
const BEAM_H = 7;

const vertex = /* glsl */ `
  attribute float aLevel;
  varying float vLevel;
  varying float vY;
  varying float vFace;
  void main() {
    vLevel = aLevel;
    vY = position.y; // 0 at the roof, 1 at the top
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    // How squarely this part of the shaft faces the camera: its edges fade, so it reads as light.
    vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
    vFace = abs(dot(n, normalize(cameraPosition - wp.xyz)));
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const fragment = /* glsl */ `
  uniform vec3 uAlarm;
  uniform vec3 uHeat;
  uniform float uTime;
  uniform float uMotion;
  varying float vLevel;
  varying float vY;
  varying float vFace;
  void main() {
    float beat = mix(0.7, pow(0.5 + 0.5 * sin(uTime * 5.0), 2.0), uMotion);
    vec3 c = vLevel > 0.75 ? uAlarm : uHeat;
    // Bright at the roof, fading up; a pulse of light climbs the shaft on each beat.
    float climb = exp(-pow((vY - fract(uTime * 5.0 / 6.28318)) * 6.0, 2.0)) * uMotion;
    float a = pow(1.0 - vY, 2.2) * (0.35 + 0.9 * beat) + climb * 0.5 * (1.0 - vY);
    a *= pow(vFace, 2.0);
    gl_FragColor = vec4(c * a * (vLevel > 0.75 ? 1.6 : 0.9), 1.0);
  }
`;

export function SpikeBeacons({ renderer, reduceMotion }: { renderer: CityRenderer; reduceMotion: boolean }) {
  const { mesh, level } = useMemo(() => {
    // An open, tapering shaft standing on the roof.
    const geom = new THREE.CylinderGeometry(0.03, 0.2, 1, 20, 1, true).translate(0, 0.5, 0);
    const level = new Float32Array(MAX);
    geom.setAttribute("aLevel", new THREE.InstancedBufferAttribute(level, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uAlarm: { value: new THREE.Color(theme.alarm) },
        uHeat: { value: new THREE.Color(theme.heat) },
        uTime: { value: 0 },
        uMotion: { value: reduceMotion ? 0 : 1 },
      },
    });
    const mesh = new THREE.InstancedMesh(geom, mat, MAX);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.raycast = () => {}; // never steals the hover from the building
    return { mesh, level };
  }, [reduceMotion]);

  const m = useMemo(() => new THREE.Matrix4(), []);
  useFrame(({ clock }) => {
    (mesh.material as THREE.ShaderMaterial).uniforms.uTime.value = clock.elapsedTime;
    let n = 0;
    for (const [pid, lvl] of renderer.spikeLevels()) {
      if (n >= MAX) break;
      const site = renderer.siteOf(pid);
      if (!site) continue;
      const w = Math.max(0.6, Math.min(site.w, site.d));
      m.makeScale(w, BEAM_H, w).setPosition(site.x, site.height + renderer.crownHeight(pid), site.z);
      mesh.setMatrixAt(n, m);
      level[n] = lvl;
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    (mesh.geometry.getAttribute("aLevel") as THREE.InstancedBufferAttribute).needsUpdate = true;
  });
  return <primitive object={mesh} />;
}
