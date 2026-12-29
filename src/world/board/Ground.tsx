// The desk and the board on it. The desk is dotted notebook paper; the board is a lighter sheet
// with a pencilled, tinted patch for every neighbourhood and part. Cracks and ripples are drawn
// here too, in ink.

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { DISTRICTS } from "../../app/data/contracts";
import type { CityStore } from "../../app/data/cityStore";
import type { CityRenderer } from "./cityRenderer";
import type { Climate } from "../weather/climate";
import { BOARD, DOTS, HEAT, INK, INK_GLSL, PAPER, REAL, ink, inkMaterial, tone } from "../draw/ink";
import { PARTS, PART_LIST } from "../plan/partPlan";
import { RIPPLES, RIPPLE_LIFE_S, RIPPLE_SPEED, type Ripples } from "../events/ripples";
import { BOARD_H, DISTRICT_HUE, PART_HUE } from "../draw/theme";

/** A number as a GLSL float literal. */
const glf = (n: number) => n.toFixed(3);
const D = DISTRICTS.length;
const N = D + PART_LIST.length;

const vertex = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const deskFragment = /* glsl */ `
  uniform vec3 uPaper;
  uniform vec3 uDots;
  uniform vec3 uInk;
  uniform vec4 uBoardAt;
  varying vec3 vWorld;
  ${INK_GLSL}
  void main() {
    vec2 p = vWorld.xz;
    float px = max(length(fwidth(p)), 1e-5);
    float sp = 1.6 * exp2(max(0.0, ceil(log2(px * 16.0 / 1.6))));
    float d = length((fract(p / sp) - 0.5) * sp);
    float dotty = 1.0 - smoothstep(0.7 * uDpr * px * 0.7, 1.5 * uDpr * px * 0.7, d);
    vec3 col = mix(uPaper, uDots, dotty * smoothstep(0.5, 0.1, px));
    // The board's shadow: a strip of hatching to its east and south.
    vec2 q = p - vec2(1.5, 1.1);
    vec2 e = min(q - uBoardAt.xy, uBoardAt.zw - q);
    col = mix(col, uInk, hatch(vec2(p.x, -p.y), 0.35) * 0.4 * step(0.0, min(e.x, e.y)));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const boardFragment = /* glsl */ `
  uniform vec4 uPatch[${N}]; // x0, z0, x1, z1
  uniform vec3 uHue[${N}];
  uniform vec4 uBoardAt;
  uniform vec3 uBoard;
  uniform vec3 uInk;
  uniform vec3 uHeat;
  uniform float uTime;
  uniform vec4 uRip[${RIPPLES}];
  uniform float uRipKind[${RIPPLES}];
  uniform float uCrack;
  uniform vec3 uGreen;
  uniform vec3 uTrace;
  uniform vec3 uPrint;
  uniform vec3 uGold;
  varying vec3 vWorld;
  ${INK_GLSL}
  vec2 ihash2(vec2 p) { return vec2(ihash(p), ihash(p + 19.19)); }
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
        vec2 q = o + ihash2(g + o) * 0.9 - f;
        float d = dot(q, q);
        if (d < d1) { d2 = d1; d1 = d; id1 = g + o; }
        else if (d < d2) { d2 = d; }
      }
    float e = sqrt(d2) - sqrt(d1);
    float aa = fwidth(e) * 1.2;
    // A pen line: never wider than a few pixels, however close the camera is.
    float w = min(0.035 + 0.03 * ihash(id1 + 7.0), aa * 1.6 * uDpr);
    return (1.0 - smoothstep(w - aa, w + aa, e)) * step(0.45, ihash(id1 + 3.0));
  }


  // The ordinary board of the opening: green, with fine traces under the lacquer, solder points,
  // and white print round every place the drawing will have.
  vec3 realBoard(vec2 p, float px) {
    vec2 g = floor(p / 5.0);
    float way = ihash(g + 0.5);
    vec2 f = p - g * 5.0;
    float s = way < 0.4 ? p.x : way < 0.8 ? p.y : (p.x + p.y) * 0.7071;
    float some = step(0.35, ihash(vec2(floor(s / 0.625), g.x * 3.0 + g.y)));
    vec3 c = uGreen * (0.94 + 0.12 * inoise(p * 0.12));
    c = mix(c, uTrace, strokes(s, 0.625, px, 1.3) * some * 0.85);
    vec2 v = (fract(p / 1.25) - 0.5) * 1.25;
    float via = 1.0 - smoothstep(0.1, 0.1 + px * 1.5, length(v));
    c = mix(c, uGold, via * step(0.9, ihash(floor(p / 1.25) + 9.0)));
    for (int i = 0; i < ${N}; i++) {
      vec4 q = uPatch[i];
      if (q.z <= q.x) continue;
      vec2 a = min(p - q.xy, q.zw - p) - 0.35;
      c = mix(c, uPrint, (1.0 - smoothstep(0.7 * uDpr * px, 1.4 * uDpr * px, abs(min(a.x, a.y)))) * 0.8);
    }
    vec2 m = min(p - uBoardAt.xy, uBoardAt.zw - p);
    c = mix(c, uGold, 1.0 - smoothstep(0.5, 0.5 + px, abs(length(m - 1.0) - 0.0)));
    return mix(c, uGreen * 0.35, 1.0 - smoothstep(0.28, 0.28 + px, length(m - 1.0)));
  }

  void main() {
    vec2 p = vWorld.xz;
    float px = max(length(fwidth(p)) * 0.7071, 1e-5);
    float pen = uDpr * px;
    vec3 col = uBoard;
    vec2 wob = vec2(inoise(p * 0.55), inoise(p * 0.55 + 31.0)) - 0.5;
    for (int i = 0; i < ${N}; i++) {
      vec4 q = uPatch[i];
      if (q.z <= q.x) continue;
      // Pulled in from the border, so neighbours' outlines run side by side.
      vec2 a = min(p + wob * 0.16 - q.xy, q.zw - p - wob * 0.16) - 0.35;
      float e = min(a.x, a.y);
      vec2 b = min(p - wob.yx * 0.22 - q.xy, q.zw - p + wob.yx * 0.22) - 0.35;
      float e2 = min(b.x, b.y);
      float inside = smoothstep(-pen, pen, e);
      vec3 wash = mix(uBoard, uHue[i], 0.085 + 0.03 * inoise(p * 0.35));
      col = mix(col, wash, inside);
      float outline = 1.0 - smoothstep(0.8 * pen, 1.6 * pen, abs(e));
      outline = max(outline, 0.55 * (1.0 - smoothstep(0.5 * pen, 1.2 * pen, abs(e2))));
      col = mix(col, uHue[i], outline * 0.9);
    }
    // A mounting hole in each corner, like the real thing.
    vec2 c = min(p - uBoardAt.xy, uBoardAt.zw - p);
    float hole = abs(length(c - 1.0) - 0.42);
    col = mix(col, uInk, 1.0 - smoothstep(0.7 * pen, 1.5 * pen, hole));

    // Disk nearly full: cracks spread from the middle.
    if (uCrack > 0.001) {
      vec2 mid = (uBoardAt.xy + uBoardAt.zw) * 0.5;
      float r = length(p - mid);
      float reach = uCrack * (length(uBoardAt.zw - uBoardAt.xy) * 0.5 + 10.0);
      float k = max(crackLines(p / 4.5 + 3.1), 0.7 * crackLines(p / 7.0 - 5.7)) * (1.0 - smoothstep(reach * 0.7, reach, r));
      col = mix(col, uInk, k * 0.6);
    }

    // Ripples: a pen ring spreading from a building. Disk reads and writes in its own way, a
    // birth's ring going out, a death's closing in.
    for (int i = 0; i < ${RIPPLES}; i++) {
      vec4 rp = uRip[i];
      if (rp.w <= 0.0) continue;
      int kind = int(uRipKind[i] + 0.5);
      float life = kind == 2 ? ${glf(RIPPLE_LIFE_S[2])} : kind == 3 ? ${glf(RIPPLE_LIFE_S[3])} : ${glf(RIPPLE_LIFE_S[0])};
      float speed = kind == 0 ? ${glf(RIPPLE_SPEED[0])} : kind == 1 ? ${glf(RIPPLE_SPEED[1])} : kind == 2 ? ${glf(RIPPLE_SPEED[2])} : ${glf(RIPPLE_SPEED[3])};
      float age = uTime - rp.z;
      if (age < 0.0 || age > life) continue;
      float d = length(p - rp.xy) + wob.x * 0.25;
      float rad = kind == 3 ? max(0.0, 3.0 - age * speed) : age * speed;
      float fade = 1.0 - age / life;
      float ring = 1.0 - smoothstep(0.8 * pen, 1.7 * pen, abs(d - rad));
      col = mix(col, kind == 1 ? uHeat : uInk, ring * fade * rp.w * 0.8);
    }
    float d = drawn();
    if (d < 1.0) col = mix(realBoard(p, px), col, d);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export function Ground({ store, renderer, ripples, climate }: { store: CityStore; renderer: CityRenderer; ripples: Ripples; climate: Climate }) {
  const settled = useRef<unknown>(null);
  const top = useRef<THREE.Mesh>(null);
  const slab = useRef<THREE.Mesh>(null);
  const m = useMemo(() => {
    const at = { value: new THREE.Vector4() };
    const basic = { vertexShader: vertex, toneMapped: false };
    return {
      at,
      desk: new THREE.ShaderMaterial({ ...basic, fragmentShader: deskFragment, uniforms: { uPaper: PAPER, uDots: DOTS, uInk: INK, ...ink, uBoardAt: at } }),
      board: new THREE.ShaderMaterial({
        ...basic,
        fragmentShader: boardFragment,
        uniforms: {
          ...ink,
          uBoard: BOARD,
          uInk: INK,
          uHeat: HEAT,
          uBoardAt: at,
          uPatch: { value: Array.from({ length: N }, () => new THREE.Vector4()) },
          uHue: { value: [...DISTRICTS.map((d) => tone(DISTRICT_HUE[d]).value), ...PART_LIST.map((k) => tone(PART_HUE[k]).value)] },
          uRip: { value: Array.from({ length: RIPPLES }, () => new THREE.Vector4()) },
          uRipKind: { value: new Array(RIPPLES).fill(0) },
          uCrack: { value: 0 },
          uGreen: { value: new THREE.Color(REAL.board) },
          uTrace: { value: new THREE.Color(REAL.trace) },
          uPrint: { value: new THREE.Color(REAL.print) },
          uGold: { value: new THREE.Color(REAL.gold) },
        },
      }),
      side: inkMaterial(INK, { wash: 0.5, real: REAL.board }),
    };
  }, []);

  useFrame(({ clock }, dt) => {
    if (!renderer.regions.length) return;
    // A new city snaps into place; one that grows eases.
    const a = settled.current === renderer.layout ? 1 - Math.exp(-dt / 0.3) : 1;
    settled.current = renderer.layout;
    const u = m.board.uniforms;
    u.uCrack.value = climate.crack;
    ripples.update(clock.elapsedTime, dt, store.processes.values(), (pid) => renderer.siteOf(pid));
    for (let i = 0; i < RIPPLES; i++) {
      (u.uRip.value[i] as THREE.Vector4).fromArray(ripples.data, i * 4);
      u.uRipKind.value[i] = ripples.kind[i];
    }
    const q = renderer.board;
    const at = m.at.value.lerp(new THREE.Vector4(q.x0, q.z0, q.x1, q.z1), a);
    for (const mesh of [top.current, slab.current]) {
      mesh?.scale.set(at.z - at.x, 1, at.w - at.y);
      mesh?.position.set((at.x + at.z) / 2, 0, (at.y + at.w) / 2);
    }
    renderer.regions.forEach((r, k) => (u.uPatch.value[k] as THREE.Vector4).lerp(new THREE.Vector4(r.x0, r.z0, r.x1, r.z1), a));
    PART_LIST.forEach((k, i) => {
      const r = PARTS[k];
      (u.uPatch.value[D + i] as THREE.Vector4).set(r.x0 - 0.35, r.z0 - 0.35, r.x1 + 0.35, r.z1 + 0.35);
    });
  });

  const plane = useMemo(() => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), []);
  const box = useMemo(() => new THREE.BoxGeometry(1, BOARD_H - 0.01, 1).translate(0, -BOARD_H / 2 - 0.005, 0), []);
  return (
    <group>
      <mesh geometry={plane} material={m.desk} position={[0, -BOARD_H, 0]} scale={[2400, 1, 2400]} />
      <mesh ref={top} geometry={plane} material={m.board} />
      <mesh ref={slab} geometry={box} material={m.side} />
    </group>
  );
}
