// The 3D city scene: sky, ground, buildings, camera, bloom.

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { EffectComposer, SMAA } from "@react-three/postprocessing";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { CityStore } from "../app/data/cityStore";
import type { Busiest } from "../app/data/busiest";
import type { Selection } from "../app/data/selection";
import { CityRenderer } from "./board/cityRenderer";
import { Ground } from "./board/Ground";
import { Parts } from "./board/Parts";
import { Cables, type CableHit } from "./board/Cables";
import { InkEffect } from "./draw/InkEffect";
import { LabelRig, Labels, emptyEls } from "./board/Labels";
import { PerfProbe } from "../app/dev/PerfProbe";
import { ConstructionSites } from "./events/ConstructionSites";
import { Crashes, crashSites } from "./events/Crashes";
import { Compounds } from "./events/Compounds";
import { PictureTaker } from "./camera/picture";
import { Ripples } from "./events/ripples";
import { SpikeBeacons } from "./events/SpikeBeacons";
import { Climate } from "./weather/climate";
import { PAPER } from "./draw/ink";
import { WORDS_S, opening } from "./draw/opening";
import { ClimateDriver, Water } from "./weather/Weather";
import { CameraDirector, cameraBus } from "./camera/camera";
import { makeLocate } from "./camera/locate";

export interface CityProps {
  store: CityStore;
  onHover?: (pid: number | null, x: number, y: number) => void;
  /** Something was clicked (null: empty ground, to close the panel). */
  onSelect?: (s: Selection | null) => void;
  selected?: Selection | null;
  /** Labels on or off. */
  labels?: boolean;
  /** The pointer is over a cable or a company's cloud. */
  onCable?: (hit: CableHit | null, x: number, y: number) => void;
  /** The page should switch between paper (day) and blueprint (night). */
  onNight?: (night: boolean) => void;
  /** Which buildings get numbered markers. */
  busiest: Busiest;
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

/** Opening shot: straight above the plain motherboard, tipping down as the city rises, then stay put: the drawing holds
 * still and what's on it moves. */
function CameraRig({ renderer, store }: { renderer: CityRenderer; store: CityStore }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const settled = useRef(false);
  const from = useRef(new THREE.Vector3());
  const to = useRef(new THREE.Vector3());
  /** What it looks at: the middle of the board, then a little in front of it, to fit the clouds. */
  const lookFrom = useRef(new THREE.Vector3());
  const lookTo = useRef(new THREE.Vector3());
  const started = useRef(false);
  const userTookOver = useRef(false);
  // Fly-to and tours: anything in the app can send the camera somewhere through cameraBus.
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
        c.minDistance = 4;
        userTookOver.current = settled.current = true; // the opening shot is over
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
        controls.current.minDistance = 4;
        controls.current.update();
        return;
      }
    }
    if (started.current && !settled.current && opening.done) {
      // The end of the opening, or a click that skipped to it.
      settled.current = true;
      camera.position.copy(to.current);
      controls.current?.target.copy(lookTo.current);
      controls.current?.update();
    }
    if (!renderer.ready || userTookOver.current) return;
    if (!started.current) {
      // From the south-east, close enough that the whole board and the clouds in front just fit.
      const b = renderer.board;
      const mid = new THREE.Vector3((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2 + 4);
      const middle = new THREE.Vector3(mid.x, 0, (b.z0 + b.z1) / 2);
      const probe = (camera as THREE.PerspectiveCamera).clone();
      /** How far back along `dir` all the points are inside this share of the window. */
      const fit = (look: THREE.Vector3, dir: THREE.Vector3, pts: THREE.Vector3[], w: number, h: number) => {
        let dist = 40;
        for (; dist < 900; dist *= 1.03) {
          probe.position.copy(look).addScaledVector(dir, dist);
          probe.lookAt(look);
          probe.updateMatrixWorld();
          if (pts.every((p) => ((p) => Math.abs(p.x) < w && Math.abs(p.y) < h)(p.clone().project(probe)))) break;
        }
        return dist;
      };
      const dir = new THREE.Vector3(0.3, 0.86, 1).normalize();
      const pts = [b.x0, b.x1].flatMap((x) => [b.z0, b.z1 + 11].flatMap((z) => [0, z === b.z0 ? 7 : 0].map((y) => new THREE.Vector3(x, y, z))));
      const dist = fit(mid, dir, pts, 0.7, 0.93);
      to.current.copy(mid).addScaledVector(dir, dist);
      // The plain motherboard from above, in the middle of the window with room on every side.
      const above = new THREE.Vector3(0.03, 1, 0.13).normalize();
      const corners = [b.x0, b.x1].flatMap((x) => [b.z0, b.z1].map((z) => new THREE.Vector3(x, 0, z)));
      from.current.copy(middle).addScaledVector(above, fit(middle, above, corners, 0.8, 0.82));
      lookFrom.current.copy(middle);
      lookTo.current.copy(mid);
      camera.position.copy(reduceMotion ? to.current : from.current);
      if (controls.current) {
        controls.current.target.copy(reduceMotion ? mid : middle);
        controls.current.maxDistance = dist * 2.2;
        controls.current.update();
      }
      started.current = true;
    }
    if (settled.current) return;
    camera.position.lerpVectors(from.current, to.current, opening.tilt);
    controls.current?.target.lerpVectors(lookFrom.current, lookTo.current, opening.tilt);
    controls.current?.update();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      target={[0, 0, 0]}
      enableDamping
      dampingFactor={0.06}
      minDistance={14}
      maxPolarAngle={Math.PI * 0.42}
      onStart={() => {
        userTookOver.current = true;
        director.cancel(); // the user grabbed the camera back
      }}
    />
  );
}

export function City({ store, onHover, onSelect, selected, labels = true, onCable, onNight, busiest }: CityProps) {
  const ripples = useMemo(() => new Ripples(), []);
  const renderer = useMemo(() => new CityRenderer(store, { reduceMotion, ripples }), [store, ripples]);
  const climate = useMemo(() => new Climate(), [store]);
  // Played once per city. A click or a key goes straight to the finished drawing.
  useMemo(() => opening.begin(!!reduceMotion), [store]);
  useEffect(() => {
    const root = document.documentElement;
    const look = () => {
      root.dataset.opening = String(opening.t < WORDS_S);
      if (opening.t >= WORDS_S) stop();
    };
    const skip = () => {
      opening.skip();
      look();
    };
    const id = window.setInterval(look, 50);
    const stop = () => {
      clearInterval(id);
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", skip);
    };
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", skip);
    look();
    return stop;
  }, [store]);
  useEffect(() => renderer.setSelected(selected?.kind === "building" ? selected.pid : null), [renderer, selected]);
  // Clicking empty ground closes the panel, unless the pointer was dragging the camera.
  const down = useRef({ x: 0, y: 0 });
  const els = useRef(emptyEls());
  const open = (pid: number) => {
    onSelect?.({ kind: "building", pid });
    cameraBus.fly([{ target: "building", id: pid }]);
  };
  const pick = (hit: CableHit) => {
    if (hit.kind === "cloud") return cameraBus.fly([{ target: "destination", id: hit.summary.ids[0] }]);
    // A cable opens the process moving the most along it.
    if (hit.flow.topPid != null) open(hit.flow.topPid);
  };
  return (
    <>
    <Canvas
      camera={{ fov: 24, near: 4, far: 1200 }}
      dpr={[1, 2]}
      gl={{ antialias: false }}
      flat
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerMissed={(e) => {
        if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) <= CLICK_SLOP_PX) onSelect?.(null);
      }}
    >
      <color attach="background" args={[PAPER.value]} />
      <ClimateDriver store={store} climate={climate} quick={!!reduceMotion} onNight={onNight} />
      <Ground store={store} renderer={renderer} ripples={ripples} climate={climate} />
      <Water climate={climate} renderer={renderer} />
      <Parts store={store} reduceMotion={!!reduceMotion} />
      <Cables store={store} renderer={renderer} reduceMotion={!!reduceMotion} onHover={(h, x, y) => onCable?.(h, x, y)} onPick={pick} />
      <PerfProbe store={store} />
      <ConstructionSites store={store} renderer={renderer} />
      <Crashes store={store} renderer={renderer} onSelect={onSelect} />
      <Compounds store={store} renderer={renderer} onSelect={onSelect} />
      <SpikeBeacons renderer={renderer} reduceMotion={!!reduceMotion} />
      <Buildings renderer={renderer} onHover={onHover} onSelect={onSelect} />
      <CameraRig renderer={renderer} store={store} />
      <LabelRig renderer={renderer} els={els} />
      <EffectComposer multisampling={0}>
        <InkEffect ready={() => renderer.ready} reduceMotion={!!reduceMotion} />
        <SMAA />
      </EffectComposer>
      <PictureTaker />
    </Canvas>
    {labels && <Labels store={store} renderer={renderer} els={els} busiest={busiest} onOpen={open} picked={selected?.kind === "building" ? selected.pid : null} />}
    </>
  );
}
