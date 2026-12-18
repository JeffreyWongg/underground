import { useLayoutEffect, useMemo, useRef } from "react";
import { Canvas } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import { theme } from "./theme";
import { placeholderLayout } from "./placeholderLayout";

const COUNT = 49;

function Buildings() {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const lots = useMemo(() => placeholderLayout(COUNT), []);

  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const tmp = new THREE.Object3D();
    const signal = new THREE.Color(theme.signal);
    const heat = new THREE.Color(theme.heat);
    const concrete = new THREE.Color(theme.concrete);
    const glow = new THREE.Color();
    const c = new THREE.Color();
    lots.forEach((lot, i) => {
      tmp.position.set(lot.x, lot.height / 2, lot.z);
      tmp.scale.set(1, lot.height, 1);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
      // Glow shifts Signal -> Heat with load; busy buildings go past 1.0 so bloom picks them up.
      glow.copy(signal).lerp(heat, lot.load);
      c.copy(concrete).lerp(glow, 0.15 + lot.load * 0.5).multiplyScalar(lot.load > 0.7 ? 2.5 : 1);
      m.setColorAt(i, c);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [lots]);

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, COUNT]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

export function PlaceholderCity() {
  return (
    <Canvas camera={{ position: [14, 11, 14], fov: 40 }} dpr={[1, 2]}>
      <color attach="background" args={[theme.night]} />
      <fog attach="fog" args={[theme.night, 18, 45]} />
      <ambientLight intensity={0.25} />
      <directionalLight position={[10, 20, 5]} intensity={0.6} />
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[60, 60]} />
        <meshStandardMaterial color={theme.concrete} />
      </mesh>
      <Buildings />
      <EffectComposer>
        <Bloom intensity={1.1} luminanceThreshold={0.6} mipmapBlur />
      </EffectComposer>
    </Canvas>
  );
}
