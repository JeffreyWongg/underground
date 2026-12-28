// Draws the wires (wirePlan.ts): thousands of thin instanced bars in one draw call. Where they run is
// rebuilt only when processes come or go; how brightly each process's wires glow is one texel per
// process, written every frame from the building's own eased CPU.

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore } from "../app/cityStore";
import type { CityRenderer } from "./cityRenderer";
import { DISTRICT_HUE, theme } from "./theme";
import { wireCount, wirePath } from "./wirePlan";

const MAX_BARS = 60_000;
const NETS = 4096;
/** Rebuild at most this often while processes come and go. */
const REBUILD_S = 0.4;

const vertex = /* glsl */ `
  attribute vec3 iA;
  attribute vec3 iB;
  attribute vec2 iNet; // its process's texel, distance along the wire at iA
  attribute vec3 iHue;
  uniform sampler2D uNets;
  varying vec3 vHue;
  varying vec2 vState;
  varying float vAlong;
  varying float vShade;
  varying float vNet;
  #include <fog_pars_vertex>
  void main() {
    vec3 mid = (iA + iB) * 0.5;
    vec3 span = abs(iB - iA);
    // Never thinner than about a pixel, so far wires don't shimmer.
    float w = max(0.026, distance(cameraPosition, mid) * 0.00052);
    vec3 wp = mid + position * (span + w);
    vState = texelFetch(uNets, ivec2(int(iNet.x), 0), 0).rg;
    wp.y *= vState.g; // rises and sinks with its building
    vHue = iHue;
    vNet = iNet.x;
    vAlong = iNet.y + dot(abs(wp - iA), step(vec3(1e-4), span));
    vShade = normal.y > 0.5 ? 1.0 : abs(normal.x) > 0.5 ? 0.72 : 0.55;
    vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const fragment = /* glsl */ `
  uniform vec3 uSlate;
  uniform float uTime;
  uniform float uMove;
  varying vec3 vHue;
  varying vec2 vState;
  varying float vAlong;
  varying float vShade;
  varying float vNet;
  #include <fog_pars_fragment>
  void main() {
    if (vState.g < 0.02) discard;
    float g = vState.r;
    // Idle: slate with a little of its district's hue. Working: the hue, and near white at the top.
    vec3 idle = uSlate * 0.75 + vHue * 0.10;
    vec3 lit = mix(vHue, vec3(1.0), 0.45 * smoothstep(0.75, 1.0, g));
    vec3 col = mix(idle, lit, smoothstep(0.02, 0.75, g) * 0.9);
    // Pulses run along busy wires, faster with load.
    float x = fract(vAlong / 9.0 - uTime * uMove * (0.12 + 0.35 * g) + vNet * 0.37);
    float pulse = smoothstep(0.86, 0.98, x) * (1.0 - smoothstep(0.98, 1.0, x));
    col += lit * pulse * smoothstep(0.08, 0.5, g) * 1.3;
    gl_FragColor = vec4(col * vShade, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

const hash = (n: number) => {
  const x = Math.sin(n * 53.7 + 9.1) * 43758.5453;
  return x - Math.floor(x);
};

export function Wires({ store, renderer, reduceMotion }: { store: CityStore; renderer: CityRenderer; reduceMotion: boolean }) {
  const s = useMemo(() => {
    const geom = new THREE.InstancedBufferGeometry();
    const box = new THREE.BoxGeometry(1, 1, 1);
    geom.index = box.index;
    geom.setAttribute("position", box.getAttribute("position"));
    geom.setAttribute("normal", box.getAttribute("normal"));
    const attr = (name: string, size: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * size), size).setUsage(THREE.DynamicDrawUsage);
      geom.setAttribute(name, a);
      return a;
    };
    const a = attr("iA", 3);
    const b = attr("iB", 3);
    const net = attr("iNet", 2);
    const hue = attr("iHue", 3);
    geom.instanceCount = 0;
    const nets = new Float32Array(NETS * 4);
    const tex = new THREE.DataTexture(nets, NETS, 1, THREE.RGBAFormat, THREE.FloatType);
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      fog: true,
      toneMapped: false,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uSlate: { value: new THREE.Color(theme.concrete) }, uTime: { value: 0 }, uMove: { value: reduceMotion ? 0 : 1 }, uNets: { value: null } },
      ]),
    });
    material.uniforms.uNets.value = tex;
    const mesh = new THREE.Mesh(geom, material);
    mesh.frustumCulled = false;
    mesh.raycast = () => {}; // buildings are what you click
    const hues = Object.fromEntries(Object.entries(DISTRICT_HUE).map(([d, h]) => [d, new THREE.Color(h).toArray()])) as Record<string, number[]>;
    return { geom, attrs: { a, b, net, hue }, nets, tex, material, mesh, hues, pids: [] as number[], seen: -1, layout: null as unknown, at: -1 };
  }, [reduceMotion]);
  useEffect(
    () => () => {
      s.geom.dispose();
      s.material.dispose();
      s.tex.dispose();
    },
    [s],
  );

  function rebuild() {
    const { a, b, net, hue } = s.attrs;
    s.pids = [];
    let n = 0;
    for (const p of store.processes.values()) {
      const from = renderer.siteOf(p.pid);
      if (!from || s.pids.length >= NETS) continue;
      // Who started it. launchd (pid 1) starting something means macOS did: wire it to the processor.
      const to = p.ppid > 1 ? renderer.siteOf(p.ppid) : null;
      const index = s.pids.push(p.pid) - 1;
      const count = wireCount(p.threads);
      const c = s.hues[p.district];
      for (let k = 0; k < count; k++) {
        const path = wirePath(from, to, k, count, hash(p.pid));
        let along = 0;
        for (let i = 1; i < path.length; i++) {
          const [p0, p1] = [path[i - 1], path[i]];
          const len = Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1]) + Math.abs(p1[2] - p0[2]);
          if (len < 1e-3 || n >= MAX_BARS) continue;
          a.setXYZ(n, p0[0], p0[1], p0[2]);
          b.setXYZ(n, p1[0], p1[1], p1[2]);
          net.setXY(n, index, along);
          hue.setXYZ(n, c[0], c[1], c[2]);
          along += len;
          n++;
        }
      }
    }
    s.geom.instanceCount = n;
    for (const at of [a, b, net, hue]) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, n * at.itemSize);
      at.needsUpdate = true;
    }
  }

  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    if (!renderer.ready) return;
    if ((renderer.placed !== s.seen || renderer.layout !== s.layout) && now - s.at > REBUILD_S) {
      s.seen = renderer.placed;
      s.layout = renderer.layout;
      s.at = now;
      rebuild();
    }
    s.pids.forEach((pid, i) => {
      const l = renderer.lightOf(pid);
      s.nets[i * 4] = l ? l.glow : 0;
      s.nets[i * 4 + 1] = l ? l.appear : 0;
    });
    s.tex.needsUpdate = true;
    s.material.uniforms.uTime.value = now;
  });

  return <primitive object={s.mesh} />;
}
