// The building shader: near-black bodies with fine procedural windows and hairline edges in the
// district's hue. Lit windows grow in number and brightness as CPU climbs (aGlow), toward white at
// the very top. Restricted buildings (aDim) are drawn dim.

import * as THREE from "three";
import { theme } from "./theme";

const vertex = /* glsl */ `
  attribute float aGlow;
  attribute float aSeed;
  attribute float aDim;
  attribute float aSpike;
  varying float vSpike;
  #ifdef CROWN
  attribute float aAccent;
  varying float vAccent;
  #endif
  uniform float uHover;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying float vGlow;
  varying float vSeed;
  varying float vDim;
  varying float vHover;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vLocal = position;
    // Instances only translate and scale on axes, so the normal is n / scale.
    vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vNormal = normalize(normal / max(s, vec3(1e-4)));
    vGlow = aGlow;
    #ifdef CROWN
    vAccent = aAccent;
    #endif
    vSeed = aSeed;
    vDim = aDim;
    vSpike = aSpike;
    vHover = float(gl_InstanceID) == uHover ? 1.0 : 0.0;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uConcrete;
  uniform vec3 uHue;
  uniform vec3 uHeat;
  uniform vec3 uAlarm;
  uniform vec3 uFogTone;
  uniform float uTime;
  uniform int uPattern;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying float vGlow;
  varying float vSeed;
  varying float vDim;
  varying float vHover;
  varying float vSpike;
  #ifdef CROWN
  varying float vAccent;
  #endif
  #include <fog_pars_fragment>

  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 L = normalize(vec3(0.35, 0.8, 0.45));
    float diff = 0.45 + 0.55 * max(dot(n, L), 0.0);
    // Slate, darker at street level, a touch lighter near the top.
    vec3 col = uConcrete * 0.8 * diff * mix(0.6, 1.15, clamp(vWorld.y / 6.0, 0.0, 1.0));
    vec3 glowCol = mix(uHue, vec3(1.0), 0.5 * smoothstep(0.7, 1.0, vGlow));
    // Spike: the rooftop light beats (Alarm for the one that matters most, Heat for the others)
    // and the windows throb with it.
    float beat = vSpike > 0.0 ? pow(0.5 + 0.5 * sin(uTime * 5.0), 2.0) : 0.0;
    vec3 spikeCol = vSpike > 0.75 ? uAlarm : uHeat;

    #ifdef CROWN
    // Rooftop pieces: plain concrete, accents (beacons, screens, tips) glow with the building.
    col = uConcrete * 1.0 * diff;
    col = mix(col, glowCol * (0.35 + 1.4 * vGlow * vGlow) * (1.0 - 0.85 * vDim), vAccent);
    col = mix(col, spikeCol * (0.8 + 3.2 * beat), vAccent * step(0.01, vSpike));
    #else
    if (abs(n.y) < 0.55) {
      // Walls: a window pattern per district, in world units so every building shares one scale.
      vec2 t = normalize(vec2(-n.z, n.x));
      float along = dot(vWorld.xz, t);
      // cell size (x across, y up) and the lit pane inside it (x0, x1, y0, y1)
      vec2 size = vec2(0.11, 0.16); vec4 pane = vec4(0.2, 0.8, 0.28, 0.78);
      if (uPattern == 1) { size = vec2(0.07, 0.15); pane = vec4(0.1, 0.9, 0.2, 0.8); } // curtain-wall glass
      else if (uPattern == 2) { size = vec2(0.2, 0.2); pane = vec4(0.12, 0.88, 0.2, 0.8); } // big studio panes
      else if (uPattern == 3) { size = vec2(0.09, 0.32); pane = vec4(0.3, 0.7, 0.1, 0.9); } // tall slots
      else if (uPattern == 4) { size = vec2(0.34, 0.14); pane = vec4(0.04, 0.96, 0.32, 0.68); } // light bands
      vec2 g = vec2(along / size.x, vWorld.y / size.y);
      vec2 cell = floor(g);
      vec2 f = fract(g);
      float win = step(pane.x, f.x) * step(f.x, pane.y) * step(pane.z, f.y) * step(f.y, pane.w);
      win *= step(0.24, vWorld.y);
      float h = hash(vec3(cell, vSeed * 97.0 + floor(n.x * 2.0 + 3.0) + floor(n.z * 2.0 + 3.0) * 5.0));
      // Whole floors tend to be lit together, like real offices.
      float floorH = hash(vec3(0.0, cell.y, vSeed * 13.0));
      float litShare = 0.05 + 0.85 * vGlow;
      float on = step(mix(h, floorH, 0.55), litShare) * win;
      float flicker = 0.88 + 0.12 * sin(uTime * (1.5 + h * 3.0) + h * 40.0);
      float strength = mix(0.28, 1.5, smoothstep(0.0, 0.9, vGlow)) * flicker * (1.0 - 0.9 * vDim) * (1.0 + 0.45 * beat);
      vec3 glass = col * 0.6 + uHue * 0.012;
      col = mix(col, glass, win * (1.0 - on));
      col = mix(col, glowCol * strength, on);
      // Hairline edges up the corners of square buildings, brighter with load.
      if (max(abs(n.x), abs(n.z)) > 0.99) {
        float side = 0.5 - abs(abs(n.x) > 0.5 ? vLocal.z : vLocal.x);
        float line = 1.0 - smoothstep(0.0, fwidth(side) * 1.4, side);
        col = mix(col, uHue * (0.10 + 0.9 * vGlow) * (1.0 - 0.7 * vDim), line);
      }
      // Darker where the wall meets the ground.
      col *= mix(0.6, 1.0, smoothstep(0.0, 0.5, vWorld.y));
    } else if (n.y > 0.0) {
      // Roof: an edge that lights up with load.
      float edge = max(abs(vLocal.x), abs(vLocal.z));
      float in_ = 0.5 - edge;
      float rim = 1.0 - smoothstep(0.0, max(0.035, fwidth(in_) * 1.4), in_);
      col *= 1.25;
      col = mix(col, glowCol * (0.13 + 1.1 * vGlow) * (1.0 - 0.7 * vDim), rim);
      // A spiking building's whole roof is its warning light.
      col = mix(col, spikeCol * (0.6 + 3.4 * beat), step(0.01, vSpike) * mix(0.35, 1.0, rim));
    }
    #endif

    col = mix(col, uConcrete * 0.8, vDim * 0.6);
    // Hovered or selected: a wash of its own hue and bright edges, so it still looks like itself.
    #ifndef CROWN
    float edgeD = 0.5 - (n.y > 0.5 ? max(abs(vLocal.x), abs(vLocal.z)) : abs(n.x) > 0.5 ? abs(vLocal.z) : abs(vLocal.x));
    col = mix(col, vec3(0.9), vHover * (1.0 - smoothstep(0.0, fwidth(edgeD) * 2.0, edgeD)));
    #endif
    col += uHue * vHover * 0.10;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** Window patterns: 0 grid, 1 curtain-wall glass, 2 big studio panes, 3 tall slots, 4 light bands. */
export function createBuildingMaterial(pattern = 0, crown = false, hue: string = theme.signal): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: crown ? { CROWN: "" } : {},
    vertexShader: vertex,
    fragmentShader: fragment,
    fog: true,
    toneMapped: false,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uConcrete: { value: new THREE.Color(theme.concrete) },
        uHue: { value: new THREE.Color(hue) },
        uHeat: { value: new THREE.Color(theme.heat) },
        uAlarm: { value: new THREE.Color(theme.alarm) },
        uFogTone: { value: new THREE.Color(theme.fog) },
        uTime: { value: 0 },
        uHover: { value: -1 },
        uPattern: { value: pattern },
      },
    ]),
  });
}
