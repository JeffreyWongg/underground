// The ground: one dark slab (the die) floating in the void, finely ruled like the rows of cells on
// a chip, with a tint of each district's hue where it works. Cracks, ripples and night are drawn
// here too. District outlines float just above the wires.

import { useMemo, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { DISTRICTS } from "../app/contracts";
import type { CityStore } from "../app/cityStore";
import { BLOCK, PLAZA_R } from "./layout";
import type { CityRenderer } from "./cityRenderer";
import { glowFor } from "./styles";
import { DIE, DIE_H, DISTRICT_HUE, HAZE, theme } from "./theme";
import { RIPPLES, RIPPLE_LIFE_S, RIPPLE_SPEED, type Ripples } from "./ripples";
import type { Climate } from "./climate";

/** A number as a GLSL float literal. */
const glf = (n: number) => n.toFixed(3);
const D = DISTRICTS.length;

const vertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vN;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vN = normal;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fragment = /* glsl */ `
  uniform vec4 uReg[${D}]; // x0, z0, x1, z1
  uniform vec3 uHue[${D}];
  uniform float uAct[${D}];
  uniform vec4 uDie;
  uniform float uTime;
  uniform vec3 uNight;
  uniform vec3 uDieCol;
  uniform vec3 uSlate;
  uniform vec3 uFogTone;
  uniform vec3 uHeat;
  uniform vec4 uRip[${RIPPLES}];
  uniform float uRipKind[${RIPPLES}];
  uniform float uCrack;
  uniform float uDay;
  varying vec3 vWorld;
  varying vec3 vN;
  #include <fog_pars_fragment>

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 19.19)); }

  // Cracks in the board: the edges of a jittered cell pattern (distance to the second-nearest
  // point minus the nearest), kept on about half the cells so they read as fractures, not a grid.
  float crackLines(vec2 p) {
    vec2 g = floor(p);
    vec2 f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    vec2 id1 = vec2(0.0);
    for (int y = -1; y <= 1; y++)
      for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(float(x), float(y));
        vec2 q = o + hash2(g + o) * 0.9 - f;
        float d = dot(q, q);
        if (d < d1) { d2 = d1; d1 = d; id1 = g + o; }
        else if (d < d2) { d2 = d; }
      }
    float e = sqrt(d2) - sqrt(d1);
    float w = 0.035 + 0.03 * hash(id1 + 7.0);
    float aa = fwidth(e) * 1.2;
    return (1.0 - smoothstep(w - aa, w + aa, e)) * step(0.45, hash(id1 + 3.0));
  }

  // A thin line: distance d from its centre, half-width w, anti-aliased.
  float line(float d, float w) {
    float aa = fwidth(d) * 1.2;
    return 1.0 - smoothstep(w - aa, w + aa, abs(d));
  }


  // Repeating hairlines every s units, fading out before they'd shimmer.
  float rule(float v, float s, float w) {
    float k = v / s;
    float d = abs(fract(k + 0.5) - 0.5) * s;
    float aa = fwidth(v);
    return (1.0 - smoothstep(w, w + aa * 1.3, d)) * (1.0 - smoothstep(s * 0.25, s * 0.6, aa));
  }

  void main() {
    vec2 p = vWorld.xz;
    vec3 col = uDieCol;
    float gLine = 0.0;
    vec3 hue = uFogTone;
    if (vN.y < 0.5) {
      // The slab's cut side: layers, with a lit top edge.
      float up = -vWorld.y / ${glf(DIE_H)};
      col = uSlate * (0.5 - 0.3 * up) + uSlate * 0.5 * (1.0 - smoothstep(0.0, 0.06, up));
      col += uSlate * 0.25 * rule(vWorld.y, 0.22, 0.01);
    } else {
      float act = 0.0;
      for (int i = 0; i < ${D}; i++) {
        vec4 q = uReg[i];
        if (p.x >= q.x && p.x <= q.z && p.y >= q.y && p.y <= q.w) { hue = uHue[i]; act = uAct[i]; }
      }
      // Rows of cells inside the blocks; the streets between them are bare routing channel.
      vec2 b = abs(fract(p / ${glf(BLOCK)}) - 0.5) * ${glf(BLOCK)}; // 2.5 at a street's centre line
      float block = 1.0 - step(1.98, max(b.x, b.y));
      float cells = rule(p.y, 0.2083, 0.005);
      gLine = cells * block;
      col = mix(uDieCol * 0.8, uDieCol * 1.15 + hue * 0.004, block);
      col += (uSlate * 0.35 + hue * (0.02 + 0.07 * act)) * gLine;
      // Under the processor.
      if (max(abs(p.x), abs(p.y)) < ${glf(PLAZA_R)}) {
        gLine = max(rule(p.x, 0.25, 0.012), rule(p.y, 0.25, 0.012));
        col = uDieCol + uSlate * 0.5 * gLine;
      }
      // The die's rim.
      vec2 e = min(p - uDie.xy, uDie.zw - p);
      float rim = min(e.x, e.y);
      col = mix(col, uSlate * 0.9, 1.0 - smoothstep(0.1, 0.1 + fwidth(rim) * 1.5, abs(rim - 0.5) ));
    }

    // Night (battery nearly empty): the slab darkens; ripples added below don't.
    col *= mix(0.55, 1.0, uDay);

    // Disk nearly full: cracks spread out from the middle of the city as free space runs out.
    // Dark fissures with a faint copper glow deep inside.
    if (uCrack > 0.001) {
      float reach = uCrack * (length(uDie.zw - uDie.xy) * 0.5 + 20.0);
      float mask = 1.0 - smoothstep(reach * 0.7, reach, length(p));
      float wobble = 0.5 + 0.5 * sin(atan(p.y, p.x) * 7.0 + length(p) * 0.15);
      float c = max(crackLines(p / 4.5 + 3.1), crackLines(p / 11.0 - 5.7) * wobble) * mask;
      col = mix(col, uNight * 0.35, c * 0.9);
      col += uHeat * 0.05 * c * c;
    }

    // Ripples (ripples.ts): disk reads (Signal) and writes (Heat) spread outward from a building;
    // a birth sends one bright ring out; a death pulls a dim one in.
    for (int i = 0; i < ${RIPPLES}; i++) {
      vec4 rp = uRip[i];
      if (rp.w <= 0.0) continue;
      int kind = int(uRipKind[i] + 0.5);
      float life = kind == 2 ? ${glf(RIPPLE_LIFE_S[2])} : kind == 3 ? ${glf(RIPPLE_LIFE_S[3])} : ${glf(RIPPLE_LIFE_S[0])};
      float speed = kind == 0 ? ${glf(RIPPLE_SPEED[0])} : kind == 1 ? ${glf(RIPPLE_SPEED[1])} : kind == 2 ? ${glf(RIPPLE_SPEED[2])} : ${glf(RIPPLE_SPEED[3])};
      float age = uTime - rp.z;
      if (age < 0.0 || age > life) continue;
      float d = length(p - rp.xy);
      float rad = kind == 3 ? max(0.0, 3.0 - age * speed) : age * speed;
      float w = 0.3 + 0.35 * age;
      float band = exp(-((d - rad) * (d - rad)) / (w * w));
      float fade = (1.0 - age / life) * (1.0 - age / life);
      vec3 c = kind == 1 ? uHeat : kind == 3 ? uFogTone : hue;
      float k = kind == 3 ? 0.45 : kind == 2 ? 1.3 : 1.0;
      col += c * band * fade * rp.w * k * (0.12 + 1.1 * gLine);
    }


    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** District outlines float this high: over the wires, at the feet of the buildings. */
const OUTLINE_Y = 1.25;

export function Ground({
  store,
  renderer,
  ripples,
  climate,
  labelEls,
}: {
  store: CityStore;
  renderer: CityRenderer;
  ripples: Ripples;
  climate: Climate;
  /** The labels, in DISTRICTS order: plain page elements, kept over their district (crisp at any zoom). */
  labelEls: RefObject<Array<HTMLElement | null>>;
}) {
  const activity = useRef(new Float32Array(D));
  const rects = useRef(DISTRICTS.map(() => new THREE.Vector4()));
  const die = useRef(new THREE.Vector4());
  const settled = useRef<unknown>(null);
  const slab = useRef<THREE.Mesh>(null);
  const at = useMemo(() => new THREE.Vector3(), []);
  const m4 = useMemo(() => new THREE.Matrix4(), []);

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
            uReg: { value: DISTRICTS.map(() => new THREE.Vector4()) },
            uHue: { value: DISTRICTS.map((d) => new THREE.Color(DISTRICT_HUE[d])) },
            uAct: { value: new Array(D).fill(0) },
            uDie: { value: new THREE.Vector4() },
            uNight: { value: new THREE.Color(theme.night) },
            uDieCol: { value: new THREE.Color(DIE) },
            uSlate: { value: new THREE.Color(theme.concrete) },
            uFogTone: { value: new THREE.Color(theme.fog) },
            uHeat: { value: new THREE.Color(theme.heat) },
            uTime: { value: 0 },
            uRip: { value: Array.from({ length: RIPPLES }, () => new THREE.Vector4()) },
            uRipKind: { value: new Array(RIPPLES).fill(0) },
            uCrack: { value: 0 },
            uDay: { value: 1 },
          },
        ]),
      }),
    [],
  );
  const outlines = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), D * 4);
    m.frustumCulled = false;
    m.raycast = () => {};
    DISTRICTS.forEach((d, k) => {
      for (let i = 0; i < 4; i++) m.setColorAt(k * 4 + i, new THREE.Color(DISTRICT_HUE[d]).multiplyScalar(0.55));
    });
    return m;
  }, []);

  useFrame(({ camera, clock, size }, dt) => {
    if (!renderer.regions.length) return;
    // A new city snaps into place; one that grows eases.
    const a = settled.current === renderer.layout ? 1 - Math.exp(-dt / 0.3) : 1;
    settled.current = renderer.layout;
    const u = material.uniforms;
    u.uTime.value = clock.elapsedTime;
    u.uCrack.value = climate.crack;
    u.uDay.value = climate.daylight;
    ripples.update(clock.elapsedTime, dt, store.processes.values(), (pid) => renderer.siteOf(pid));
    for (let i = 0; i < RIPPLES; i++) {
      (u.uRip.value[i] as THREE.Vector4).fromArray(ripples.data, i * 4);
      u.uRipKind.value[i] = ripples.kind[i];
    }

    const cpu = new Float32Array(D);
    for (const p of store.processes.values()) cpu[DISTRICTS.indexOf(p.district)] += p.cpu_percent ?? 0;
    const q = renderer.die;
    die.current.lerp(new THREE.Vector4(q.x0, q.z0, q.x1, q.z1), a);
    (u.uDie.value as THREE.Vector4).copy(die.current);
    const { x: x0, y: z0, z: x1, w: z1 } = die.current;
    slab.current?.scale.set(x1 - x0, 1, z1 - z0);
    slab.current?.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);

    const thin = Math.max(0.035, camera.position.length() * 0.0009);
    DISTRICTS.forEach((_, k) => {
      activity.current[k] += (glowFor(cpu[k] / 4) - activity.current[k]) * (1 - Math.exp(-dt / 0.3));
      u.uAct.value[k] = activity.current[k];
      const r = renderer.regions[k];
      const v = rects.current[k].lerp(new THREE.Vector4(r.x0, r.z0, r.x1, r.z1), a);
      (u.uReg.value[k] as THREE.Vector4).copy(v);
      // Pulled in a little, so neighbours' outlines run side by side.
      const [l, t, rr, bb] = [v.x + 0.18, v.y + 0.18, v.z - 0.18, v.w - 0.18];
      const bar = (i: number, x: number, z: number, w: number, d: number) => {
        m4.makeScale(w, thin, d).setPosition(x, OUTLINE_Y, z);
        outlines.setMatrixAt(k * 4 + i, m4);
      };
      bar(0, (l + rr) / 2, t, rr - l, thin);
      bar(1, (l + rr) / 2, bb, rr - l, thin);
      bar(2, l, (t + bb) / 2, thin, bb - t);
      bar(3, rr, (t + bb) / 2, thin, bb - t);
      // The label stands on the district's near edge, in front of its buildings.
      const el = labelEls.current[k];
      if (el) {
        at.set((l + rr) / 2, OUTLINE_Y, bb).project(camera);
        el.style.visibility = at.z < 1 && Math.abs(at.x) < 1.05 && Math.abs(at.y) < 1.05 ? "visible" : "hidden";
        el.style.transform = `translate(${((at.x + 1) / 2) * size.width}px, ${((1 - at.y) / 2) * size.height}px) translate(-50%, -100%)`;
      }
    });
    outlines.instanceMatrix.needsUpdate = true;
  });

  return (
    <group>
      <mesh ref={slab} material={material}>
        <primitive object={useMemo(() => new THREE.BoxGeometry(1, DIE_H, 1).translate(0, -DIE_H / 2, 0), [])} attach="geometry" />
      </mesh>
      <primitive object={outlines} />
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
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  uniform float uDay;
  uniform float uTime;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    // Day (full charge): the plain void. Night: it deepens.
    vec3 horizon = mix(uNight * 0.9, uHorizon, uDay);
    vec3 top = uNight * mix(0.55, 1.0, uDay);
    vec3 col = mix(horizon, top, pow(h, 0.45));
    // The sun, low in the west: unseen by day, a warm sunset as the battery drains, gone at night.
    float sunset = clamp(1.0 - abs(uDay - 0.45) / 0.45, 0.0, 1.0);
    float near = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
    // A band on the horizon itself, so looking down on the city keeps the void behind it.
    float band = exp(-abs(d.y) * mix(14.0, 7.0, sunset));
    float glow = pow(near, mix(6.0, 3.0, sunset)) * band;
    col += uSun * glow * 0.4 * sunset * smoothstep(0.0, 0.15, uDay);
    // Stars come out as night falls.
    vec3 cell = floor(d * 220.0);
    float star = step(0.9965, hash(cell)) * smoothstep(0.08, 0.4, h);
    float tw = 0.6 + 0.4 * sin(uTime * (1.0 + hash(cell + 1.0) * 2.0) + hash(cell) * 30.0);
    col += vec3(0.75, 0.8, 0.9) * star * tw * (1.0 - smoothstep(0.0, 0.45, uDay)) * 0.8;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

/** The sky: by day (full charge, or on the charger) the dark sky with city glow on the horizon;
 * as the battery drains the sun sets in the west and the stars come out. */
export function Sky({ climate }: { climate: Climate }) {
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
          uSun: { value: new THREE.Color(theme.heat) },
          uSunDir: { value: new THREE.Vector3(-0.8, 0, -0.6) },
          uDay: { value: 1 },
          uTime: { value: 0 },
        },
      }),
    [],
  );
  useFrame(({ clock }) => {
    material.uniforms.uDay.value = climate.daylight;
    material.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <mesh material={material} renderOrder={-1}>
      <sphereGeometry args={[600, 32, 16]} />
    </mesh>
  );
}
