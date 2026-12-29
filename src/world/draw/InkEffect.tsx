// The outlines. One pass over the finished picture finds every edge from the depth buffer and
// draws it in ink, a little wobbly and twice over, like a pen going round a shape. In a
// perspective view the depth buffer is perfectly straight across any flat face, so whatever bends
// it is a real edge: the outline of a thing, or a corner where two faces meet. Also the
// opening's pen: it leaves ink on bare paper, and the colour follows close behind.

import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import { INK, PAPER, ink } from "./ink";
import { opening } from "./opening";

const fragment = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uPaper;
  uniform float uDpr;
  uniform float uFov; // tan(half the vertical field of view)
  uniform float uPen; // the opening (opening.ts)
  uniform float uShown; // 0..1 the first picture coming up out of blank paper

  float ehash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float enoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(ehash(i), ehash(i + vec2(1, 0)), u.x), mix(ehash(i + vec2(0, 1)), ehash(i + 1.0), u.x), u.y);
  }

  // How sharply depth bends here, as a change of slope (about 1 at a building's corner, far more
  // at an outline). h is the pen's half-width in device pixels.
  float bend(vec2 at, float width, float toInv) {
    // Whole pixels only: depth isn't smoothed between them, so half-way samples would see steps
    // on perfectly flat ground.
    float h = max(1.0, floor(width + 0.5));
    vec2 uv = (floor(at * resolution) + 0.5) * texelSize;
    vec2 t = texelSize * h;
    uv = clamp(uv, t + 0.5 * texelSize, 1.0 - t - 0.5 * texelSize); // nothing to compare with past the edge
    float c = readDepth(uv);
    float x = readDepth(uv + vec2(t.x, 0.0)) + readDepth(uv - vec2(t.x, 0.0)) - 2.0 * c;
    float y = readDepth(uv + vec2(0.0, t.y)) + readDepth(uv - vec2(0.0, t.y)) - 2.0 * c;
    float z = 1.0 / max((cameraFar / (cameraFar - cameraNear) - c) * toInv, 1e-6);
    float pixel = 2.0 * z * uFov * texelSize.y * h; // world size of the pen here
    float k = max(abs(x), abs(y)) * toInv * z * z / pixel;
    // Small creases far away would turn into a black smudge: let them go, keep outlines.
    float fine = smoothstep(0.16, 0.04, pixel);
    return max(smoothstep(0.35, 0.9, k) * mix(0.25, 0.8, fine), smoothstep(3.0, 9.0, k) * mix(0.6, 1.0, fine));
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
    float toInv = (cameraFar - cameraNear) / (cameraFar * cameraNear);
    vec2 css = uv * resolution / uDpr;
    vec2 w1 = vec2(enoise(css / 23.0), enoise(css / 23.0 + 40.0)) - 0.5;
    vec2 w2 = vec2(enoise(css / 31.0 + 80.0), enoise(css / 31.0 + 120.0)) - 0.5;
    vec2 px = texelSize * uDpr;
    float line = bend(uv + w1 * px * 2.0, 0.6 * uDpr, toInv);
    line = max(line, 0.6 * bend(uv + w2 * px * 3.4, 0.5 * uDpr, toInv));
    // Ink isn't even.
    line *= 0.82 + 0.18 * enoise(css / 9.0);

    vec3 col = inputColor.rgb;
    if (uPen < 2.0) {
      // The same edge as drawn() in ink.ts.
      float at = (uv.x + 1.0 - uv.y) * 0.5 + (enoise(uv * vec2(26.0, 16.0)) - 0.5) * 0.012;
      float inked = smoothstep(at - 0.0015, at + 0.0015, uPen);
      float painted = smoothstep(at + 0.05, at + 0.15, uPen);
      col = mix(col, uPaper, inked * (1.0 - painted));
      line *= mix(0.3, 1.0, inked); // a real board has shadows, not outlines
      // The pen itself: one line across the page.
      line = max(line, 0.8 * (1.0 - smoothstep(0.0005, 0.0013, abs(uPen - at))));
    }
    outputColor = vec4(mix(uPaper, mix(col, uInk, line), uShown), 1.0);
  }
`;

class InkLines extends Effect {
  constructor() {
    super("InkLines", fragment, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([
        ["uInk", new THREE.Uniform(INK.value)],
        ["uPaper", new THREE.Uniform(PAPER.value)],
        ["uDpr", new THREE.Uniform(1)],
        ["uFov", new THREE.Uniform(0.3)],
        ["uPen", new THREE.Uniform(9)],
        ["uShown", new THREE.Uniform(0)],
      ]),
    });
  }
}

/** Put it inside the EffectComposer. `ready` starts the opening. */
export function InkEffect({ ready, reduceMotion }: { ready: () => boolean; reduceMotion: boolean }) {
  const effect = useMemo(() => new InkLines(), []);
  const { camera, gl } = useThree();
  useEffect(() => () => effect.dispose(), [effect]);
  useFrame((_, dt) => {
    const u = effect.uniforms;
    u.get("uDpr")!.value = ink.uDpr.value = gl.getPixelRatio();
    u.get("uFov")!.value = Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2);
    gl.getDrawingBufferSize(ink.uView.value);
    if (ready()) opening.advance(Math.min(dt, 0.05), camera);
    u.get("uPen")!.value = ink.uPen.value;
    const shown = u.get("uShown")!;
    if (ready()) shown.value = reduceMotion ? 1 : Math.min(1, shown.value + Math.min(dt, 0.05) / 0.6);
  });
  return <primitive object={effect} dispose={null} />;
}
