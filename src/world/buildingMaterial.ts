// The building shader: concrete bodies with procedural windows.
// Lit windows grow in number and shift Signal -> Heat as CPU climbs (aGlow); busy buildings
// go past 1.0 so bloom picks them up. Restricted buildings (aDim) are drawn dim.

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
  uniform vec3 uSignal;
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
    // Concrete, darker at street level, a touch lighter near the top.
    vec3 col = uConcrete * 1.9 * diff * mix(0.55, 1.2, clamp(vWorld.y / 6.0, 0.0, 1.0));
    vec3 glowCol = mix(uSignal, uHeat, smoothstep(0.45, 0.95, vGlow));
    // Spike: the rooftop light beats (Alarm for the one that matters most, Heat for the others)
    // and the windows throb with it.
    float beat = vSpike > 0.0 ? pow(0.5 + 0.5 * sin(uTime * 5.0), 2.0) : 0.0;
    vec3 spikeCol = vSpike > 0.75 ? uAlarm : uHeat;

    #ifdef CROWN
    // Rooftop pieces: plain concrete, accents (beacons, screens, tips) glow with the building.
    col = uConcrete * 2.1 * diff;
    col = mix(col, glowCol * (0.55 + 2.6 * vGlow * vGlow) * (1.0 - 0.85 * vDim), vAccent);
    col = mix(col, spikeCol * (0.8 + 3.2 * beat), vAccent * step(0.01, vSpike));
    #else
    if (abs(n.y) < 0.55) {
      // Walls: a window pattern per district, in world units so every building shares one scale.
      vec2 t = normalize(vec2(-n.z, n.x));
      float along = dot(vWorld.xz, t);
      // cell size (x across, y up) and the lit pane inside it (x0, x1, y0, y1)
      vec2 size = vec2(0.2, 0.3); vec4 pane = vec4(0.2, 0.8, 0.28, 0.78);
      if (uPattern == 1) { size = vec2(0.11, 0.26); pane = vec4(0.06, 0.94, 0.18, 0.88); } // curtain-wall glass
      else if (uPattern == 2) { size = vec2(0.42, 0.46); pane = vec4(0.1, 0.9, 0.16, 0.84); } // big studio panes
      else if (uPattern == 3) { size = vec2(0.15, 0.55); pane = vec4(0.32, 0.68, 0.08, 0.92); } // tall slots
      else if (uPattern == 4) { size = vec2(0.6, 0.32); pane = vec4(0.03, 0.97, 0.36, 0.66); } // light bands
      vec2 g = vec2(along / size.x, vWorld.y / size.y);
      vec2 cell = floor(g);
      vec2 f = fract(g);
      float win = step(pane.x, f.x) * step(f.x, pane.y) * step(pane.z, f.y) * step(f.y, pane.w);
      win *= step(0.24, vWorld.y);
      float h = hash(vec3(cell, vSeed * 97.0 + floor(n.x * 2.0 + 3.0) + floor(n.z * 2.0 + 3.0) * 5.0));
      // Whole floors tend to be lit together, like real offices.
      float floorH = hash(vec3(0.0, cell.y, vSeed * 13.0));
      float litShare = 0.08 + 0.9 * vGlow;
      float on = step(mix(h, floorH, 0.55), litShare) * win;
      float flicker = 0.88 + 0.12 * sin(uTime * (1.5 + h * 3.0) + h * 40.0);
      float strength = mix(0.45, 3.2, vGlow * vGlow) * flicker * (1.0 - 0.9 * vDim) * (1.0 + 0.45 * beat);
      vec3 glass = uPattern == 1 ? mix(col * 0.5, uSignal * 0.08, 0.5) : col * 0.55;
      col = mix(col, glass, win * (1.0 - on));
      col = mix(col, glowCol * strength, on);
      // Cornice lines every few floors give the walls scale.
      col *= 1.0 - 0.22 * (1.0 - step(0.035, fract(vWorld.y / 1.5))) * step(0.5, vWorld.y);
      // Street level: lit shopfronts and lobbies.
      float shop = step(0.05, vWorld.y) * step(vWorld.y, 0.19) * step(0.12, fract(along / 0.34)) * step(fract(along / 0.34), 0.88);
      float shopOn = step(hash(vec3(floor(along / 0.34), 7.0, vSeed)), 0.55) * (1.0 - vDim);
      col = mix(col, mix(uFogTone * 0.55, glowCol, 0.35) * (0.7 + 0.8 * vGlow), shop * shopOn);
      // Darker where the wall meets the ground.
      col *= mix(0.5, 1.0, smoothstep(0.0, 0.5, vWorld.y));
    } else if (n.y > 0.0) {
      // Roof: an edge that lights up with load.
      float edge = max(abs(vLocal.x), abs(vLocal.z));
      float rim = smoothstep(0.40, 0.49, edge);
      col += uFogTone * 0.06 * (1.0 - rim);
      col += glowCol * rim * (0.12 + 1.6 * vGlow * vGlow) * (1.0 - vDim);
      // A spiking building's whole roof is its warning light.
      col = mix(col, spikeCol * (0.6 + 3.4 * beat), step(0.01, vSpike) * mix(0.35, 1.0, rim));
    }
    #endif

    col = mix(col, uConcrete * 0.8, vDim * 0.6);
    col += uFogTone * vHover * 0.35;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** Window patterns: 0 grid, 1 curtain-wall glass, 2 big studio panes, 3 tall slots, 4 light bands. */
export function createBuildingMaterial(pattern = 0, crown = false): THREE.ShaderMaterial {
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
        uSignal: { value: new THREE.Color(theme.signal) },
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
