// The building shader: concrete bodies with procedural windows.
// Lit windows grow in number and shift Signal -> Heat as CPU climbs (aGlow); busy buildings
// go past 1.0 so bloom picks them up. Restricted buildings (aDim) are drawn dim.

import * as THREE from "three";
import { theme } from "./theme";

const vertex = /* glsl */ `
  attribute float aGlow;
  attribute float aSeed;
  attribute float aDim;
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
    vSeed = aSeed;
    vDim = aDim;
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
  uniform vec3 uFogTone;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying float vGlow;
  varying float vSeed;
  varying float vDim;
  varying float vHover;
  #include <fog_pars_fragment>

  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 L = normalize(vec3(0.35, 0.8, 0.45));
    float diff = 0.45 + 0.55 * max(dot(n, L), 0.0);
    // Concrete, darker at street level, a touch lighter near the top.
    vec3 col = uConcrete * 1.9 * diff * mix(0.55, 1.2, clamp(vWorld.y / 6.0, 0.0, 1.0));
    vec3 glowCol = mix(uSignal, uHeat, smoothstep(0.45, 0.95, vGlow));

    if (abs(n.y) < 0.55) {
      // Walls: a grid of windows in world units so every building shares one scale.
      vec2 t = normalize(vec2(-n.z, n.x));
      float along = dot(vWorld.xz, t);
      vec2 g = vec2(along / 0.2, vWorld.y / 0.3);
      vec2 cell = floor(g);
      vec2 f = fract(g);
      float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.28, f.y) * step(f.y, 0.78);
      win *= step(0.22, vWorld.y); // nothing at the kerb
      float h = hash(vec3(cell, vSeed * 97.0 + floor(n.x * 2.0 + 3.0) + floor(n.z * 2.0 + 3.0) * 5.0));
      float litShare = 0.12 + 0.88 * vGlow;
      float on = step(h, litShare) * win;
      float flicker = 0.88 + 0.12 * sin(uTime * (1.5 + h * 3.0) + h * 40.0);
      float strength = mix(0.45, 3.2, vGlow * vGlow) * flicker * (1.0 - 0.9 * vDim);
      col = mix(col, col * 0.55, win * (1.0 - on));   // dark glass
      col = mix(col, glowCol * strength, on);          // lit window
    } else if (n.y > 0.0) {
      // Roof: an edge that lights up with load.
      float edge = max(abs(vLocal.x), abs(vLocal.z));
      float rim = smoothstep(0.40, 0.49, edge);
      col += uFogTone * 0.06 * (1.0 - rim);
      col += glowCol * rim * (0.12 + 1.6 * vGlow * vGlow) * (1.0 - vDim);
    }

    col = mix(col, uConcrete * 0.8, vDim * 0.6);
    col += uFogTone * vHover * 0.35;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export function createBuildingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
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
        uFogTone: { value: new THREE.Color(theme.fog) },
        uTime: { value: 0 },
        uHover: { value: -1 },
      },
    ]),
  });
}
