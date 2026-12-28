// The 3D city scene: sky, ground, buildings, camera, bloom.

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { CityStore } from "../app/cityStore";
import type { Selection } from "../app/selection";
import { CityRenderer } from "./cityRenderer";
import { Ground, Sky } from "./Ground";
import { PLAZA_R } from "./layout";
import { Processor } from "./Processor";
import { PerfProbe } from "./PerfProbe";
import { ConstructionSites } from "./ConstructionSites";
import { Crashes, crashSites } from "./Crashes";
import { Compounds } from "./Compounds";
import { Wires } from "./Wires";
import { Roads } from "./Roads";
import { Ripples } from "./ripples";
import { SpikeBeacons } from "./SpikeBeacons";
import { DISTRICT_HUE, DISTRICT_LABEL, HAZE } from "./theme";
import { DISTRICTS } from "../app/contracts";
import { Climate } from "./climate";
import { ClimateDriver, HeatEffect, Water } from "./Weather";
import { CameraDirector, cameraBus } from "./camera";
import { makeLocate } from "./locate";

export interface CityProps {
  store: CityStore;
  onHover?: (pid: number | null, x: number, y: number) => void;
  /** Something was clicked (null: empty ground, to close the panel). */
  onSelect?: (s: Selection | null) => void;
  selected?: Selection | null;
  /** District labels on or off. */
  labels?: boolean;
}

/** A pointer that moved more than this between press and release was a drag (orbit), not a click. */
export const CLICK_SLOP_PX = 5;

const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function Buildings({ renderer, onHover, onSelect }: { renderer: CityRenderer; onHover?: CityProps["onHover"]; onSelect?: CityProps["onSelect"] }) {
  const hovered = useRef<number | null>(null);
  useFrame((state, dt) => renderer.frame(Math.min(dt, 0.1), state.clock.elapsedTime));
  useEffect(() => () => renderer.dispose(), [renderer]);

  const move = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const hit = e.instanceId == null ? null : renderer.pidAt(e.object, e.instanceId);
    const pid = hit?.pid ?? null;
    if (pid !== hovered.current) {
      hovered.current = pid;
      renderer.setHover(pid);
      document.body.style.cursor = pid == null ? "" : "pointer";
    }
    onHover?.(pid, e.nativeEvent.clientX, e.nativeEvent.clientY);
  };
  const out = () => {
    hovered.current = null;
    renderer.setHover(null);
    document.body.style.cursor = "";
    onHover?.(null, 0, 0);
  };

  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.delta > CLICK_SLOP_PX) return;
    const hit = e.instanceId == null ? null : renderer.pidAt(e.object, e.instanceId);
    if (hit) onSelect?.({ kind: "building", pid: hit.pid });
  };

  const dblclick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const hit = e.instanceId == null ? null : renderer.pidAt(e.object, e.instanceId);
    if (hit) cameraBus.fly([{ target: "building", id: hit.pid }]);
  };

  return <primitive object={renderer.group} onPointerMove={move} onPointerOut={out} onClick={click} onDoubleClick={dblclick} />;
}

/** Opening shot: drift down over the city, then a slow orbit until the user takes over. */
function CameraRig({ renderer, store }: { renderer: CityRenderer; store: CityStore }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera, scene } = useThree();
  const t = useRef(0);
  const from = useRef(new THREE.Vector3());
  const to = useRef(new THREE.Vector3());
  const started = useRef(false);
  const userTookOver = useRef(false);
  // Fly-to and tours (M4): anything in the app can send the camera somewhere through cameraBus.
  const director = useMemo(() => new CameraDirector(makeLocate(renderer, store), !!reduceMotion), [renderer, store]);
  useEffect(
    () =>
      cameraBus.subscribe((stops) => {
        if (stops) {
          director.fly(stops);
          follow.current = false;
        } else director.cancel();
      }),
    [director],
  );
  // Dev: window.__fly([{ target, id }, ...]) from the console or a test script.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __fly: typeof cameraBus.fly }).__fly = (s) => cameraBus.fly(s);
  }, []);
  // Dev only: F, or VITE_FOCUS_BUILD=1, follows the newest build site, crash, spike or compound.
  const follow = useRef(import.meta.env.DEV && import.meta.env.VITE_FOCUS_BUILD === "1");
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "f" || e.key === "F") follow.current = !follow.current;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useFrame((_, dt) => {
    if (director.active && controls.current) {
      const c = controls.current;
      const r = director.update(Math.min(dt, 0.1), camera.position, c.target);
      if (r) {
        camera.position.copy(r.position);
        c.target.copy(r.target);
        c.autoRotate = false;
        c.minDistance = 4;
        userTookOver.current = true; // the opening shot is over
        c.update();
      }
    }
    // Light up the building at the current stop; nothing once the tour is over.
    cameraBus.setStop(director.index);
    const stop = director.shown;
    renderer.setFocused(stop?.target === "building" && typeof stop.id === "number" ? stop.id : null);
    if (director.active) return;
    if (follow.current && controls.current) {
      // Newest of: a build site, a crash site, a spiking building.
      type Pick = { at: number; site: () => { x: number; z: number; height: number } | null | undefined };
      const picks: Pick[] = [];
      for (const b of store.builds.values()) picks.push({ at: b.startedAt, site: () => renderer.siteOf(b.pid) });
      for (const c of store.crashes.values()) if (crashSites.has(c.eventId)) picks.push({ at: c.at, site: () => crashSites.get(c.eventId) });
      for (const sp of store.spikes.values()) picks.push({ at: sp.at, site: () => renderer.siteOf(sp.pid) });
      for (const c of store.containers.values()) picks.push({ at: c.upAt, site: () => renderer.compoundSite(c.id) });
      const site = picks.sort((a, b) => b.at - a.at)[0]?.site();
      if (site) {
        const k = 1 - Math.exp(-dt / 0.5);
        controls.current.target.lerp(new THREE.Vector3(site.x, Math.max(0.8, site.height * 0.5), site.z), k);
        camera.position.lerp(new THREE.Vector3(site.x + 6.5, Math.max(6, site.height + 5), site.z + 8), k);
        controls.current.autoRotate = false;
        controls.current.minDistance = 4;
        controls.current.update();
        return;
      }
    }
    if (!renderer.ready || userTookOver.current) return;
    if (!started.current) {
      // Frame the whole city: distance grows with the ring the layout picked.
      const r = renderer.layout.cityRadius;
      // A three-quarter view with the whole die in frame, turned slightly so it has depth.
      to.current.set(0.3, 0.95, 1).normalize().multiplyScalar(r * 2.1 + 6);
      const fog = scene.fog as THREE.Fog | null;
      if (fog) {
        fog.near = r * 3.2;
        fog.far = r * 9;
      }
      from.current.set(0, r * 3.6, r * 2.2);
      camera.position.copy(reduceMotion ? to.current : from.current);
      if (controls.current) controls.current.maxDistance = r * 6;
      started.current = true;
    }
    if (reduceMotion || t.current >= 1) return;
    t.current = Math.min(1, t.current + dt / 4);
    const k = t.current * t.current * (3 - 2 * t.current); // smoothstep
    camera.position.lerpVectors(from.current, to.current, k);
    controls.current?.update();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      target={[0, 0, 0]}
      enableDamping
      dampingFactor={0.06}
      autoRotate={!reduceMotion}
      autoRotateSpeed={0.18}
      minDistance={12}
      maxPolarAngle={Math.PI * 0.46}
      onStart={() => {
        userTookOver.current = true;
        director.cancel(); // the user grabbed the camera back
        if (controls.current) controls.current.autoRotate = false;
      }}
    />
  );
}

export function City({ store, onHover, onSelect, selected, labels = true }: CityProps) {
  const ripples = useMemo(() => new Ripples(), []);
  const renderer = useMemo(() => new CityRenderer(store, { reduceMotion, ripples }), [store, ripples]);
  const climate = useMemo(() => new Climate(), [store]);
  useEffect(() => renderer.setSelected(selected?.kind === "building" ? selected.pid : null), [renderer, selected]);
  // Clicking empty ground closes the panel, unless the pointer was dragging the camera.
  const down = useRef({ x: 0, y: 0 });
  const labelEls = useRef<Array<HTMLElement | null>>([]);
  return (
    <>
    <Canvas
      camera={{ fov: 38, near: 0.5, far: 1500 }}
      dpr={[1, 2]}
      gl={{ antialias: true }}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerMissed={(e) => {
        if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) <= CLICK_SLOP_PX) onSelect?.(null);
      }}
    >
      <color attach="background" args={[HAZE]} />
      <fog attach="fog" args={[HAZE, 120, 420]} />
      <ClimateDriver store={store} climate={climate} quick={!!reduceMotion} />
      <Sky climate={climate} />
      <Ground store={store} renderer={renderer} ripples={ripples} climate={climate} labelEls={labelEls} />
      <Water climate={climate} renderer={renderer} />
      <Processor store={store} size={PLAZA_R * 1.3} />
      <Wires store={store} renderer={renderer} reduceMotion={!!reduceMotion} />
      <PerfProbe store={store} />
      <ConstructionSites store={store} renderer={renderer} />
      <Crashes store={store} renderer={renderer} onSelect={onSelect} />
      <Compounds store={store} renderer={renderer} onSelect={onSelect} />
      <SpikeBeacons renderer={renderer} reduceMotion={!!reduceMotion} />
      <Roads store={store} renderer={renderer} reduceMotion={!!reduceMotion} onFly={(t) => cameraBus.fly([t])} />
      <Buildings renderer={renderer} onHover={onHover} onSelect={onSelect} />
      <CameraRig renderer={renderer} store={store} />
      <EffectComposer>
        {/* Only the very brightest things bleed, and only a little: the picture stays crisp. */}
        <Bloom intensity={0.35} luminanceThreshold={0.75} luminanceSmoothing={0.2} mipmapBlur radius={0.5} />
        <HeatEffect climate={climate} reduceMotion={!!reduceMotion} />
      </EffectComposer>
    </Canvas>
    {labels && (
      <div className="district-labels">
        {DISTRICTS.map((d, k) => (
          <button
            key={d}
            className="district-label"
            style={{ borderColor: DISTRICT_HUE[d] }}
            ref={(el) => {
              labelEls.current[k] = el;
            }}
            onClick={() => cameraBus.fly([{ target: "district", id: d }])}
          >
            {DISTRICT_LABEL[d]}
          </button>
        ))}
      </div>
    )}
    </>
  );
}
