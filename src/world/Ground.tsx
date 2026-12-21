// The ground: one shader draws the whole city plan, as a circuit board, from the layout's
// territory. The processor's footprint at the centre, downtown, the ring road as a copper bus,
// avenues between the districts as trace bundles running out past the city, each district's
// blocks with copper traces down the streets; pulses of light along them follow each district's CPU.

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
import { BOARD_MASK, HAZE, theme } from "./theme";
import { RIPPLES, RIPPLE_LIFE_S, RIPPLE_SPEED, type Ripples } from "./ripples";
import type { Climate } from "./climate";

/** A number as a GLSL float literal. */
const glf = (n: number) => n.toFixed(3);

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

// The city plan drawn as a circuit board. Solder mask instead of asphalt,
// copper traces instead of streets (vias where they cross), the ring road as a circular bus and
// the avenues as trace bundles, with pulses of light running along them as the city works.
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
  uniform float uTime;
  uniform vec3 uNight;
  uniform vec3 uConcrete;
  uniform vec3 uFogTone;
  uniform vec3 uSignal;
  uniform vec3 uCopper;
  uniform vec3 uMask;
  uniform vec4 uRip[${RIPPLES}];
  uniform float uRipKind[${RIPPLES}];
  uniform float uCrack;
  uniform float uDay;
  varying vec3 vWorld;
  // How much copper is under this pixel (traces, vias, bus rings), so ripples light the metal.
  float gTrace = 0.0;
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

  // A pulse travelling along a trace: s = position along it, speed, spacing between pulses.
  float pulse(float s, float speed, float spacing, float seed) {
    float x = fract((s - uTime * speed) / spacing + seed);
    return smoothstep(0.0, 0.04, x) * (1.0 - smoothstep(0.04, 0.16, x));
  }

  // Lots are component pads; every 4th row/column a copper trace runs down the street, with a via
  // where two cross. act brightens the pulses.
  vec3 board(vec2 p, float act) {
    vec2 cell = p / uLot;
    vec2 ci = floor(cell + 0.5);
    vec2 m = mod(ci, 4.0);
    float sx = step(m.x, 0.5);
    float sz = step(m.y, 0.5);
    vec2 f = cell + 0.5 - ci;
    vec3 col = uMask;
    // Pad: a faintly lighter square under each lot, so buildings sit on something.
    float pad = (1.0 - max(sx, sz)) * line(max(abs(f.x - 0.5), abs(f.y - 0.5)), 0.36);
    col = mix(col, uMask * 1.6 + uFogTone * 0.015, pad * 0.6);
    // Traces down the middle of the streets.
    float tx = sx * line(f.x - 0.5, 0.06);
    float tz = sz * line(f.y - 0.5, 0.06);
    float trace = max(tx, tz);
    col = mix(col, uCopper * 0.2, trace);
    // Vias at crossings: a copper ring with a dark hole.
    float dv = length(f - 0.5);
    float via = sx * sz * line(dv - 0.17, 0.06);
    col = mix(col, uCopper * 0.3, via);
    gTrace = max(trace, via);
    // Pulses: each street trace has its own phase.
    float pz = tx * pulse(cell.y, 2.2, 9.0, hash(vec2(ci.x, 1.0)));
    float px = tz * pulse(cell.x, 2.2, 9.0, hash(vec2(1.0, ci.y)));
    col += uSignal * (px + pz) * (0.25 + 2.0 * act);
    return col;
  }

  void main() {
    vec2 p = vWorld.xz;
    float r = length(p);
    float th = atan(p.y, p.x);

    // Beyond the city: bare board with a sparse field of vias, fading into the dark.
    float far = 1.0 - smoothstep(uCityR, uCityR + 120.0, r);
    vec2 gc = p / (uLot * 2.0);
    vec2 gi = floor(gc);
    float h = hash(gi);
    float dot_ = step(0.94, h) * line(length(fract(gc) - 0.5) - 0.12, 0.05);
    vec3 col = mix(uNight, uMask * 0.8, far) + uCopper * 0.12 * dot_ * far * far;

    if (r < uPlazaR) {
      // Under the processor: silkscreen outline and a grid of solder balls.
      col = uMask * 1.2;
      vec2 b = abs(fract(p / (uLot * 0.35)) - 0.5);
      col += uCopper * 0.25 * line(length(b), 0.12) * step(max(abs(p.x), abs(p.y)), uPlazaR * 0.72);
      col += uFogTone * 0.25 * line(max(abs(p.x), abs(p.y)) - uPlazaR * 0.78, 0.04);
    } else if (r < uRSys) {
      col = board(p, uSysAct);
    } else if (r < uRingOuter) {
      // The bus: parallel copper rings with pulses running round.
      col = uMask;
      float w = uRingOuter - uRSys;
      float k = (r - uRSys) / w * 6.0;
      float lane = floor(k);
      float onRing = line(fract(k) - 0.5, 0.12) * step(0.5, lane) * step(lane, 4.5);
      col = mix(col, uCopper * 0.26, onRing);
      gTrace = onRing;
      float along = th * r;
      col += uSignal * onRing * pulse(along, 3.0 * (mod(lane, 2.0) * 2.0 - 1.0), 14.0, lane * 0.37) * (0.3 + 2.0 * uSysAct);
      col += uFogTone * 0.12 * (line(r - uRSys, 0.03) + line(r - uRingOuter, 0.03));
    } else {
      for (int k = 0; k < ${S}; k++) {
        float off = mod(th - uSecStart[k], TAU);
        if (off >= uSecWidth[k]) continue;
        float toEdge = min(off, uSecWidth[k] - off) * r;
        float outer = max(uSecOuter[k], uRingOuter);
        float fill = 1.0 - smoothstep(outer + uLot * 1.0, outer + uLot * 3.0, r);
        if (uSecOuter[k] <= 0.0) fill = 0.0;
        if (toEdge < uAveW * 0.5) {
          // A bundle of traces from the bus out to the edge of the board, pulses heading outward.
          float fade = 1.0 - smoothstep(uCityR + 10.0, uCityR + 140.0, r);
          float q = toEdge / (uAveW * 0.5) * 3.0;
          float tr = line(fract(q) - 0.5, 0.14);
          vec3 bundle = mix(uMask, uCopper * 0.24, tr);
          bundle += uSignal * tr * pulse(r, 4.0, 18.0, floor(q) * 0.31 + float(k) * 0.17) * (0.3 + 2.0 * uSecAct[k]);
          col = mix(col, bundle, max(fade, fill));
          gTrace = tr * max(fade, fill);
        } else {
          vec3 district = board(p, uSecAct[k]);
          col = mix(col, district, fill);
          // Silkscreen outline where the district's area ends.
          col += uFogTone * 0.1 * fill * (1.0 - fill) * 4.0;
        }
        break;
      }
    }

    // Night (battery nearly empty): the board darkens; the pulses and ripples added below don't.
    col *= mix(0.55, 1.0, uDay);

    // Disk nearly full: cracks spread out from the middle of the city as free space runs out.
    // Dark fissures with a faint copper glow deep inside.
    if (uCrack > 0.001) {
      float reach = uCrack * (uCityR + 25.0);
      float mask = 1.0 - smoothstep(reach * 0.7, reach, r);
      float wobble = 0.5 + 0.5 * sin(th * 7.0 + r * 0.15);
      float c = max(crackLines(p / 4.5 + 3.1), crackLines(p / 11.0 - 5.7) * wobble) * mask;
      col = mix(col, uNight * 0.35, c * 0.9);
      col += uCopper * 0.18 * c * c;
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
      vec3 c = kind == 1 ? uCopper : kind == 3 ? uFogTone : uSignal;
      float k = kind == 3 ? 0.45 : kind == 2 ? 1.3 : 1.0;
      col += c * band * fade * rp.w * k * (0.3 + 2.6 * gTrace);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;


export function Ground({ store, renderer, ripples, climate }: { store: CityStore; renderer: CityRenderer; ripples: Ripples; climate: Climate }) {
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
            uCopper: { value: new THREE.Color(theme.heat) },
            uMask: { value: new THREE.Color(BOARD_MASK) },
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

  useFrame(({ camera, clock }, dt) => {
    const a = 1 - Math.exp(-dt / 0.3);
    const layout = renderer.layout;
    const t = layout.territory;
    const u = material.uniforms;
    u.uRSys.value = t.rSys;
    u.uTime.value = clock.elapsedTime;
    u.uCrack.value = climate.crack;
    u.uDay.value = climate.daylight;
    u.uRingOuter.value = t.ringOuter;
    ripples.update(clock.elapsedTime, dt, store.processes.values(), (pid) => renderer.siteOf(pid));
    for (let i = 0; i < RIPPLES; i++) {
      (u.uRip.value[i] as THREE.Vector4).fromArray(ripples.data, i * 4);
      u.uRipKind.value[i] = ripples.kind[i];
    }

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
        // The processor sits at the centre, so the sign stands on downtown's south side.
        x = 0;
        z = (PLAZA_R + t.rSys) / 2;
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
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  uniform float uDay;
  uniform float uTime;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    // Day (full charge): the usual city-glow horizon. Night: the glow fades and the sky deepens.
    vec3 horizon = mix(uNight * 0.9, uHorizon, uDay);
    vec3 top = uNight * mix(0.55, 1.0, uDay);
    vec3 col = mix(horizon, top, pow(h, 0.45));
    // The sun, low in the west: a pale glow by day, a warm sunset as the battery drains, gone at night.
    float sunset = clamp(1.0 - abs(uDay - 0.45) / 0.45, 0.0, 1.0);
    float near = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
    float band = exp(-h * mix(14.0, 7.0, sunset));
    float glow = pow(near, mix(6.0, 3.0, sunset)) * band;
    col += uSun * glow * (0.05 * uDay + 0.45 * sunset) * smoothstep(0.0, 0.15, uDay);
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
