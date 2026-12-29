// Docker compounds (PLAN.md Part 2, "Docker container"): each running container is a walled
// compound in the dev district, next to Docker's own buildings. A
// low fence with a gate; inside sit
// stacked shipping containers and a gate light that blinks while the container runs.
//
// On a Mac, Docker Desktop runs containers in a Linux virtual machine, so their processes aren't
// Mac processes and can't stand inside as buildings (src-tauri/src/collector/happenings/docker.rs). The
// compound stands for the container itself. Up: the fence rises and the containers are lowered
// in, with a ring through the board. Down: the gate light goes out and the compound sinks and
// fades, pulling a dim ring in.

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore, Container } from "../../app/data/cityStore";
import type { Selection } from "../../app/data/selection";
import type { CityRenderer } from "../board/cityRenderer";
import { LOT, type Lot } from "../plan/layout";
import { RippleKind } from "./ripples";
import { INK, LAMP, inkMaterial, tone } from "../draw/ink";
import { DISTRICT_HUE } from "../draw/theme";

const RISE_S = 1.1;
const SINK_S = 1.4;
const WALL_H = 0.42;
const WALL_T = 0.06;
const GATE_W = 0.75;

const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** 0..1 how far the compound has risen and sunk at time `t`, and whether it's fully gone. */
export function compoundPhase(c: Container, t: number, quick = !!reduceMotion): { rise: number; sink: number; gone: boolean } {
  const rise = smooth((t - c.upAt) / (quick ? 0.25 : RISE_S));
  if (c.downAt == null) return { rise, sink: 0, gone: false };
  const sinkS = quick ? 0.3 : SINK_S;
  return { rise, sink: smooth((t - c.downAt) / sinkS), gone: t > c.downAt + sinkS };
}

/** Where the containers go inside a compound: `n` boxes in up to 2 rows of 3, two high, lower
 * level first, in a fixed order picked by the container id (so each compound looks its own). */
export function stackSlots(n: number, seed: number): Array<{ col: number; row: number; level: number }> {
  const ground: Array<{ col: number; row: number; level: number }> = [];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) ground.push({ col, row, level: 0 });
  // Deterministic shuffle.
  let s = Math.floor(seed * 2147483647) || 1;
  const rand = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = ground.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [ground[i], ground[j]] = [ground[j], ground[i]];
  }
  const firstLevel = ground.slice(0, Math.min(n, 4));
  const upper = firstLevel.slice(0, Math.max(0, n - firstLevel.length)).map((g) => ({ ...g, level: 1 }));
  return [...firstLevel, ...upper];
}

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const centredBox = new THREE.BoxGeometry(1, 1, 1);

function Compound({ container, renderer, onSelect }: { container: Container; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  const [lot, setLot] = useState<Lot | null>(null);
  const root = useRef<THREE.Group>(null);
  const fence = useRef<THREE.Group>(null);
  const boxes = useRef<THREE.Group>(null);
  const lamp = useRef<THREE.MeshBasicMaterial>(null);
  const rang = useRef({ up: false, down: false });
  const seed = useMemo(() => hashId(container.id), [container.id]);
  const slots = useMemo(() => stackSlots(2 + Math.floor(seed * 4), seed), [seed]);

  const mats = useMemo(() => {
    const tin = inkMaterial(tone(DISTRICT_HUE.dev), { load: 0.12 });
    const box = inkMaterial(tone(DISTRICT_HUE.dev), { load: 0.7 });
    const pad = inkMaterial(tone(DISTRICT_HUE.dev));
    return { tin, box, pad };
  }, []);
  useEffect(() => () => {
    mats.tin.dispose();
    mats.box.dispose();
    mats.pad.dispose();
  }, [mats]);
  // Give the lots back when the compound unmounts (gone, or the city was reset).
  useEffect(() => () => renderer.releaseCompound(container.id), [renderer, container.id]);

  useFrame((state) => {
    if (!lot) {
      const placed = renderer.placeCompound(container.id);
      if (placed) setLot(placed);
      return;
    }
    const t = performance.now() / 1000;
    const { rise, sink } = compoundPhase(container, t);
    if (!rang.current.up && t - container.upAt < 2) renderer.ripple(lot.x, lot.z, RippleKind.Birth);
    rang.current.up = true;
    if (container.downAt != null && !rang.current.down) {
      rang.current.down = true;
      renderer.ripple(lot.x, lot.z, RippleKind.Death);
    }
    if (root.current) root.current.position.y = -sink * 1.05;
    if (fence.current) fence.current.scale.y = Math.max(0.001, smooth(rise * 1.6));
    if (boxes.current)
      boxes.current.children.forEach((b, i) => {
        // Lowered in one after another, after the fence is up.
        const k = smooth(rise * 2.2 - 0.9 - i * 0.12);
        b.visible = k > 0;
        b.position.y = (b.userData.y as number) + (1 - k) * 1.4;
      });
    // Gate light: a slow breath while running, out once it's stopping.
    const on = container.downAt == null ? (reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(state.clock.elapsedTime * 2.4 + seed * 6)) : 0;
    if (lamp.current) lamp.current.color.lerpColors(INK.value, LAMP.value, on * rise);
    mats.box.uniforms.uLoad.value = container.downAt == null ? 0.7 : 0;
  });

  if (!lot) return null;
  const W = lot.w * LOT * 0.94;
  const D = lot.d * LOT * 0.94;
  const along = W >= D; // containers lie along the long side
  const long = along ? W : D;
  const short = along ? D : W;
  // Gate on a long side, facing +z (or +x when the compound is turned).
  const gateSide = (W - GATE_W) / 2;
  const L = 0.95;
  const H = 0.34;
  const Wd = 0.4;
  const colStep = Math.min(long - 0.35, 3 * (L + 0.12)) / 3;
  const rowStep = Math.min(short - 0.5, 2 * (Wd + 0.18)) / 2;

  return (
    <group
      ref={root}
      position={[lot.x, 0, lot.z]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta <= 5) onSelect?.({ kind: "compound", id: container.id });
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <mesh geometry={unitBox} material={mats.pad} scale={[W, 0.035, D]} />
      <group ref={fence}>
        {/* back and sides */}
        <mesh geometry={unitBox} material={mats.tin} position={[0, 0, -D / 2]} scale={[W, WALL_H, WALL_T]} />
        <mesh geometry={unitBox} material={mats.tin} position={[-W / 2, 0, 0]} scale={[WALL_T, WALL_H, D]} />
        <mesh geometry={unitBox} material={mats.tin} position={[W / 2, 0, 0]} scale={[WALL_T, WALL_H, D]} />
        {/* front, with the gate gap in the middle */}
        <mesh geometry={unitBox} material={mats.tin} position={[-(GATE_W + gateSide) / 2, 0, D / 2]} scale={[gateSide, WALL_H, WALL_T]} />
        <mesh geometry={unitBox} material={mats.tin} position={[(GATE_W + gateSide) / 2, 0, D / 2]} scale={[gateSide, WALL_H, WALL_T]} />
        {/* gate posts and the lamp */}
        <mesh geometry={unitBox} material={mats.tin} position={[-GATE_W / 2, 0, D / 2]} scale={[0.09, WALL_H + 0.16, 0.09]} />
        <mesh geometry={unitBox} material={mats.tin} position={[GATE_W / 2, 0, D / 2]} scale={[0.09, WALL_H + 0.16, 0.09]} />
        <mesh position={[GATE_W / 2, WALL_H + 0.2, D / 2]}>
          <sphereGeometry args={[0.055, 10, 8]} />
          <meshBasicMaterial ref={lamp} toneMapped={false} />
        </mesh>
      </group>
      <group ref={boxes} rotation={[0, along ? 0 : Math.PI / 2, 0]} position={[0, 0, along ? -0.12 : 0]}>
        {slots.map((s, i) => {
          const y = 0.035 + s.level * (H + 0.02) + H / 2;
          return (
            <mesh
              key={i}
              geometry={centredBox}
              material={mats.box}
              userData={{ y }}
              position={[(s.col - 1) * colStep, y, (s.row - 0.5) * rowStep]}
              scale={[L, H, Wd]}
              visible={false}
            />
          );
        })}
      </group>
    </group>
  );
}

export function Compounds({ store, renderer, onSelect }: { store: CityStore; renderer: CityRenderer; onSelect?: (s: Selection | null) => void }) {
  const [list, setList] = useState<Container[]>([]);
  // Re-render only when the set of compounds changes (one comes up, or one is fully gone).
  const key = useRef("");
  useFrame(() => {
    const t = performance.now() / 1000;
    const live = [...store.containers.values()].filter((c) => !compoundPhase(c, t).gone);
    const k = live.map((c) => `${c.id}:${c.upAt}`).join(",");
    if (k !== key.current) {
      key.current = k;
      setList(live);
    }
  });
  return (
    <>
      {list.map((c) => (
        <Compound key={`${c.id}:${c.upAt}`} container={c} renderer={renderer} onSelect={onSelect} />
      ))}
    </>
  );
}
