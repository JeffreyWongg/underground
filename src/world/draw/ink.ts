// Ink on paper. Every surface uses one material: a pencil wash in its hue with hatching on the
// shaded side, denser when busy. The outlines are drawn afterwards over the whole picture
// (InkEffect.ts). Day and night are the same colours blended by one shared uniform, so a colour
// changes everywhere at once as the battery drains.

import * as THREE from "three";
import { theme, type Tone } from "./theme";

const live: Array<{ value: THREE.Color; day: THREE.Color; night: THREE.Color }> = [];
const made = new Map<string, { value: THREE.Color }>();

/** A colour that follows day and night: share the returned object as a uniform. */
export function tone(t: Tone): { value: THREE.Color } {
  const key = t.join();
  const have = made.get(key);
  if (have) return have;
  const c = { value: new THREE.Color(t[0]), day: new THREE.Color(t[0]), night: new THREE.Color(t[1]) };
  live.push(c);
  made.set(key, c);
  setNight(ink.uNight.value);
  return c;
}

/** Uniforms every ink material shares. */
export const ink = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  /** Device pixels per CSS pixel, so strokes are as wide on Retina as elsewhere. */
  uDpr: { value: 1 },
  /** The opening (opening.ts): past the pen things are drawn, before it they're a real board. */
  uPen: { value: 9 },
  uView: { value: new THREE.Vector2(1, 1) },
};

/** 0 = day (paper), 1 = night (blueprint). */
export function setNight(night: number) {
  ink.uNight.value = night;
  for (const c of live) c.value.lerpColors(c.day, c.night, night);
}

/** The ordinary motherboard's own colours, seen only in the opening. */
export const REAL = { chip: "#24272C", copper: "#B9814A", board: "#1E6245", trace: "#2F7C59", print: "#DDE7DC", gold: "#D2A850" };

export const PAPER = tone(theme.paper);
export const BOARD = tone(theme.board);
export const INK = tone(theme.ink);
export const DOTS = tone(theme.dots);
export const LAMP = tone(theme.lamp);
export const HEAT = tone(theme.heat);
export const ALARM = tone(theme.alarm);
export const WATER = tone(theme.water);

/** Noise and strokes, for any shader drawn in ink. Needs `uDpr`. */
export const INK_GLSL = /* glsl */ `
  uniform float uDpr;
  uniform float uPen;
  uniform vec2 uView;
  float ihash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float inoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(ihash(i), ihash(i + vec2(1, 0)), u.x), mix(ihash(i + vec2(0, 1)), ihash(i + 1.0), u.x), u.y);
  }
  // The opening: 1 where the pen has been, 0 where it's still an ordinary motherboard.
  float drawn() {
    if (uPen > 2.0) return 1.0;
    vec2 v = gl_FragCoord.xy / uView;
    float at = (v.x + 1.0 - v.y) * 0.5 + (inoise(v * vec2(26.0, 16.0)) - 0.5) * 0.012;
    return smoothstep(at - 0.0015, at + 0.0015, uPen);
  }
  // Lines every sp units along s; px is how many units one device pixel covers.
  float strokes(float s, float sp, float px, float css) {
    float d = abs(fract(s / sp) - 0.5) * sp;
    float w = css * 0.5 * uDpr * px;
    return 1.0 - smoothstep(w - px * 0.6, w + px * 0.6, d);
  }
  // Pencil hatching over a surface, in its own units, so it sticks to it as the camera moves.
  // Zooming out drops every other line, so it stays about as dense on screen. k: 0 none, 1 heavy.
  float hatch(vec2 p, float k) {
    float s0 = (p.x + p.y) * 0.7071;
    float px = max(length(vec2(dFdx(s0), dFdy(s0))), 1e-5);
    float want = mix(9.0, 3.6, k) * uDpr * px;
    float lod = log2(max(want / 0.05, 1.0));
    float l0 = floor(lod);
    float sp = 0.05 * exp2(l0);
    float s = s0 + (inoise(p * 1.7) - 0.5) * sp * 0.5;
    float fine = strokes(s, sp, px, 1.0) * (1.0 - smoothstep(0.35, 0.9, lod - l0));
    float coarse = strokes(s - sp * 0.5, sp * 2.0, px, 1.0);
    float patchy = 0.72 + 0.28 * inoise(p * 5.0);
    return max(fine, coarse) * patchy * smoothstep(0.0, 0.12, k);
  }
`;

const vertex = /* glsl */ `
  uniform vec3 uHue;
  #ifdef BUILDING
  attribute float aGlow;
  attribute float aSeed;
  attribute float aDim;
  attribute float aSpike;
  uniform float uHover;
  varying float vSeed;
  varying float vDim;
  varying float vSpike;
  varying float vHover;
  #endif
  #ifdef CROWN
  attribute float aAccent;
  varying float vAccent;
  #endif
  #ifdef PIECE
  attribute vec3 aHue;
  attribute vec2 aLoad; // how busy, and whether it has windows
  varying float vWindows;
  #endif
  uniform float uLoad;
  varying float vLoad;
  varying vec3 vHue;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  void main() {
    mat4 m = modelMatrix;
    #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
    #endif
    vec4 wp = m * vec4(position, 1.0);
    vWorld = wp.xyz;
    vLocal = position;
    mat3 r = mat3(m);
    vec3 s = max(vec3(dot(r[0], r[0]), dot(r[1], r[1]), dot(r[2], r[2])), vec3(1e-8));
    vNormalW = normalize(r * (normal / s));
    vHue = uHue;
    vLoad = uLoad;
    #ifdef BUILDING
    vLoad = aGlow;
    vSeed = aSeed;
    vDim = aDim;
    vSpike = aSpike;
    vHover = float(gl_InstanceID) == uHover ? 1.0 : 0.0;
    #endif
    #ifdef CROWN
    vAccent = aAccent;
    #endif
    #ifdef PIECE
    vHue = aHue;
    vLoad = aLoad.x;
    vWindows = aLoad.y;
    #endif
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uBoard;
  uniform vec3 uInk;
  uniform vec3 uLamp;
  uniform vec3 uHeat;
  uniform vec3 uAlarm;
  uniform float uTime;
  uniform float uNight;
  uniform float uWash;
  uniform vec3 uReal;
  uniform int uPattern;
  #ifdef BUILDING
  varying float vSeed;
  varying float vDim;
  varying float vSpike;
  varying float vHover;
  #endif
  #ifdef CROWN
  varying float vAccent;
  #endif
  #ifdef PIECE
  varying float vWindows;
  #endif
  varying float vLoad;
  varying vec3 vHue;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormalW;
  ${INK_GLSL}

  void main() {
    vec3 n = normalize(vNormalW);
    vec3 a = abs(n);
    // The face's own flat coordinates: along it, and up it.
    vec2 p = a.y > 0.7 ? vWorld.xz : vec2(dot(vWorld.xz, normalize(vec2(-n.z, n.x) + 1e-5)), vWorld.y);
    float load = clamp(vLoad, 0.0, 1.0);
    float seed = 0.0;
    vec3 hue = vHue;
    #ifdef BUILDING
    seed = vSeed;
    if (vSpike > 0.0) {
      // Under strain: coloured in, beating.
      float beat = 0.6 + 0.4 * sin(uTime * 5.0);
      hue = mix(hue, vSpike > 0.75 ? uAlarm : uHeat, 0.55 + 0.45 * beat);
      load = max(load, 0.85);
    }
    hue = mix(hue, mix(uBoard, uInk, 0.45), vDim * 0.75);
    #endif

    // Light from the west: the east side is in shade.
    float shade = smoothstep(-0.1, 0.9, n.x) * (1.0 - step(0.7, a.y));
    float top = step(0.7, n.y);
    float busy = smoothstep(0.05, 0.95, load);
    float wash = uWash * (0.24 + 0.16 * shade + 0.04 * top) + 0.55 * busy * (0.75 + 0.25 * shade);
    #ifdef BUILDING
    wash += 0.1 * vHover; // slight: strong colour means busy
    #endif
    vec3 col = mix(uBoard, hue, clamp(wash, 0.0, 0.9));
    // The pencil's line is a stronger version of the hue (toward ink by day, toward chalk by night).
    vec3 pencil = mix(hue, uInk, mix(0.12, 0.0, uNight));
    float k = max(shade * 0.42, 0.0) + busy * mix(0.55, 0.12, top);
    col = mix(col, pencil, hatch(p, clamp(k, 0.0, 1.0)) * (0.42 + 0.3 * busy));

    #ifdef CROWN
    col = mix(col, mix(hue, uLamp, busy), vAccent * (0.55 + 0.45 * busy));
    #elif defined(BUILDING) || defined(PIECE)
    float windows = 1.0;
    #ifdef PIECE
    windows = vWindows;
    #endif
    if (a.y < 0.55 && windows > 0.5) {
      // Windows, a different kind per neighbourhood. Lit ones are lamps; more are lit when busier.
      vec2 size = vec2(0.26, 0.42); vec4 pane = vec4(0.24, 0.76, 0.28, 0.74);
      if (uPattern == 1) { size = vec2(0.2, 0.36); pane = vec4(0.2, 0.8, 0.2, 0.8); }
      else if (uPattern == 2) { size = vec2(0.42, 0.42); pane = vec4(0.14, 0.86, 0.22, 0.8); }
      else if (uPattern == 3) { size = vec2(0.2, 0.62); pane = vec4(0.32, 0.68, 0.14, 0.86); }
      else if (uPattern == 4) { size = vec2(0.7, 0.34); pane = vec4(0.08, 0.92, 0.34, 0.7); }
      vec2 g = p / size;
      vec2 cell = floor(g), f = fract(g);
      vec2 fw = fwidth(g);
      float far = smoothstep(0.55, 0.22, max(fw.x, fw.y)); // too small to draw: leave them out
      vec2 lo = smoothstep(pane.xz - fw * 0.7, pane.xz + fw * 0.7, f);
      vec2 hi = 1.0 - smoothstep(pane.yw - fw * 0.7, pane.yw + fw * 0.7, f);
      float win = lo.x * lo.y * hi.x * hi.y * step(0.3, vWorld.y) * far;
      float h = ihash(cell + seed * 97.0 + floor(n.x * 2.0 + 3.0) * 7.0);
      float lit = step(h, mix(-0.01, 0.95, smoothstep(0.02, 0.9, load)));
      vec3 dark = mix(col, pencil, 0.34);
      col = mix(col, mix(dark, mix(uLamp, vec3(1.0), 0.12 * uNight), lit), win);
    }
    #endif
    // Before the pen gets here: plain plastic or metal, lit from above.
    vec3 real = uReal;
    #ifdef PIECE
    real = mix(real, vec3(0.42, 0.45, 0.47), vWindows); // the processor's lid and the port are metal
    #endif
    col = mix(real * (0.62 + 0.55 * top + 0.12 * inoise(vWorld.xz * 0.9)), col, drawn());
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export interface InkOptions {
  /** Buildings carry per-instance load, seed, dim and spike; pieces per-instance hue and load. */
  kind?: "building" | "crown" | "piece" | "plain";
  /** Window pattern: 0 grid, 1 narrow glass, 2 studio panes, 3 tall slots, 4 bands. */
  pattern?: number;
  /** 0..1 for plain things: how coloured-in it is. */
  load?: number;
  /** How strong the resting wash is (1 = a building's). */
  wash?: number;
  /** What it's made of on the plain motherboard of the opening. */
  real?: string;
}

export function inkMaterial(hue: { value: THREE.Color }, o: InkOptions = {}): THREE.ShaderMaterial {
  const kind = o.kind ?? "plain";
  const defines: Record<string, string> = {};
  if (kind === "building" || kind === "crown") defines.BUILDING = "";
  if (kind === "crown") defines.CROWN = "";
  if (kind === "piece") defines.PIECE = "";
  return new THREE.ShaderMaterial({
    defines,
    vertexShader: vertex,
    fragmentShader: fragment,
    toneMapped: false,
    side: THREE.DoubleSide,
    uniforms: {
      ...ink,
      uHue: hue,
      uBoard: BOARD,
      uInk: INK,
      uLamp: LAMP,
      uHeat: HEAT,
      uAlarm: ALARM,
      uHover: { value: -1 },
      uLoad: { value: o.load ?? 0 },
      uWash: { value: o.wash ?? 1 },
      uReal: { value: new THREE.Color(o.real ?? REAL.chip) },
      uPattern: { value: o.pattern ?? 0 },
    },
  });
}

/** One flat ink colour, for tiny things (a crane's cable, a pole). */
export function inkFlat(hue: { value: THREE.Color }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uHue: hue },
    toneMapped: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform vec3 uHue; void main() { gl_FragColor = vec4(uHue, 1.0);
      #include <colorspace_fragment>
    }`,
  });
}
