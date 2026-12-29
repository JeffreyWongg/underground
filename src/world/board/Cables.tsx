// The cables between neighbourhoods and parts, and the parcels that move along them (partPlan.ts
// says what flows where). A cable is thin and pale while nothing moves; it thickens and fills with
// parcels as more does. Every company the Mac talks to is a cloud in front of the board, joined to
// the port. Amounts are re-read twice a second; parcels move every frame.

import { useEffect, useMemo, useRef } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CityStore } from "../../app/data/cityStore";
import type { District } from "../../app/data/contracts";
import type { CityRenderer } from "./cityRenderer";
import { opening } from "../draw/opening";
import { REAL, inkMaterial, tone } from "../draw/ink";
import { PARTS, cablePath, cloudSpot, flowsOf, level, type Flow, type P2 } from "../plan/partPlan";
import { Pieces } from "../draw/pieces";
import { DEST_KEEP_S, summarise, type DestSummary } from "../plan/netPlan";
import { BOARD_H, DISTRICT_HUE, PART_HUE } from "../draw/theme";

const MAX_CLOUDS = 24;
const READ_EVERY_S = 0.5;
const H = 0.16;

export interface Cloud {
  key: string;
  summary: DestSummary;
  slot: number;
  scale: number;
  target: number;
  lastSeen: number;
}

/** What the pointer is over: a cable or a cloud. */
export type CableHit = { kind: "flow"; flow: Flow } | { kind: "cloud"; summary: DestSummary };

interface Line {
  pts: P2[];
  lengths: number[];
  total: number;
  hue: { value: THREE.Color };
  y: number;
  level: number; // eased
  target: number;
  back: boolean;
  phase: number;
  hit: CableHit;
}

const measure = (pts: P2[]) => pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));

/** From the port, over the board's edge and off to a cloud, in one easy curve. */
function curveTo(from: P2, to: P2): P2[] {
  const out: P2[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const u = 1 - t;
    // Leaves straight out of the port, arrives at the cloud from behind.
    const [c1x, c1z] = [from[0], from[1] + (to[1] - from[1]) * 0.9];
    const [c2x, c2z] = [to[0], from[1] + (to[1] - from[1]) * 0.35];
    out.push([
      u ** 3 * from[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t ** 3 * to[0],
      u ** 3 * from[1] + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t ** 3 * to[1],
    ]);
  }
  return out;
}

function cloudGeometry() {
  const puff = (r: number, x: number, y: number, z: number) => new THREE.SphereGeometry(r, 24, 16).translate(x, y, z);
  return mergeGeometries([puff(1.5, 0, 1.5, 0), puff(1.1, -1.7, 1.05, 0.1), puff(1.2, 1.6, 1.15, 0), puff(0.75, -2.9, 0.75, 0.1), puff(0.8, 2.9, 0.8, 0.1), puff(0.95, 0.4, 0.95, 0.9)])!;
}

export function Cables({
  store,
  renderer,
  reduceMotion,
  onHover,
  onPick,
}: {
  store: CityStore;
  renderer: CityRenderer;
  reduceMotion: boolean;
  onHover: (hit: CableHit | null, x: number, y: number) => void;
  onPick: (hit: CableHit) => void;
}) {
  const wires = useMemo(() => new Pieces(1400, undefined, 1.8, REAL.copper), []);
  const parcels = useMemo(() => new Pieces(900, undefined, 2.4), []);
  const puffs = useMemo(() => {
    const m = new THREE.InstancedMesh(cloudGeometry(), inkMaterial(tone(PART_HUE.network), { wash: 0.35 }), MAX_CLOUDS);
    m.frustumCulled = false;
    m.count = 0;
    return m;
  }, []);
  useEffect(() => {
    parcels.mesh.raycast = () => {};
    return () => {
      wires.dispose();
      parcels.dispose();
      puffs.geometry.dispose();
      (puffs.material as THREE.Material).dispose();
    };
  }, [wires, parcels, puffs]);

  const s = useMemo(() => ({ at: -1, lines: new Map<string, Line>(), clouds: new Map<string, Cloud>(), owner: [] as Line[], shown: [] as Cloud[], layout: null as unknown }), []);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const over = useRef(false);

  function put(key: string, pts: P2[], hue: Line["hue"], y: number, target: number, back: boolean, hit: CableHit) {
    let l = s.lines.get(key);
    if (!l) s.lines.set(key, (l = { pts, lengths: [], total: 0, hue, y, level: 0, target, back, phase: 0, hit }));
    if (l.pts !== pts) l.pts = pts;
    l.lengths = measure(pts);
    l.total = l.lengths.reduce((a, b) => a + b, 0);
    l.target = target;
    l.back = back;
    l.hit = hit;
  }

  function read(now: number) {
    const t = renderer.layout.territory;
    const live = new Set<string>();
    flowsOf(store).forEach((f, i) => {
      live.add(f.key);
      const hue = f.district ? tone(DISTRICT_HUE[f.district as District]) : tone(PART_HUE.battery);
      // A hair apart in height, so crossing cables pass over one another cleanly.
      put(f.key, cablePath(f, t.regions, t.coreW), hue, 0.02 + i * 0.012, f.level, f.back, { kind: "flow", flow: f });
    });

    // Clouds: one per company, in the first free place; gone a while after the last connection.
    const dests = store.connections ? summarise(store.connections) : new Map<string, DestSummary>();
    for (const [key, d] of [...dests].sort((a, b) => b[1].connections - a[1].connections)) {
      let c = s.clouds.get(key);
      if (!c) {
        if (s.clouds.size >= MAX_CLOUDS) continue;
        const used = new Set([...s.clouds.values()].map((x) => x.slot));
        let slot = 0;
        while (used.has(slot)) slot++;
        s.clouds.set(key, (c = { key, summary: d, slot, scale: 0, target: 1, lastSeen: now }));
      }
      c.summary = d;
      c.lastSeen = now;
      c.target = Math.min(1.35, 0.8 + 0.25 * Math.log10(1 + d.connections));
    }
    const n = PARTS.network;
    for (const c of s.clouds.values()) {
      if (now - c.lastSeen > DEST_KEEP_S) c.target = 0;
      const [x, z] = cloudSpot(c.slot, renderer.board);
      const key = `cloud ${c.key}`;
      live.add(key);
      const from: P2 = [n.x0 + 1 + ((c.slot * 2.7) % (n.x1 - n.x0 - 2)), n.z0 + 2.3];
      put(key, curveTo(from, [x, z - 1]), tone(PART_HUE.network), 0.02, c.target ? level(c.summary.bytesPerS ?? 0, 200, 20 * 1024 ** 2) : 0, false, { kind: "cloud", summary: c.summary });
    }
    for (const k of s.lines.keys()) if (!live.has(k)) s.lines.delete(k);
  }

  useFrame(({ clock }, dtRaw) => {
    if (!renderer.ready) return;
    const dt = Math.min(dtRaw, 0.1);
    const now = clock.elapsedTime;
    if (now - s.at > READ_EVERY_S || s.layout !== renderer.layout) {
      s.at = now;
      s.layout = renderer.layout;
      read(now);
    }
    const a = 1 - Math.exp(-dt / 0.5);

    puffs.count = 0;
    s.shown = [];
    for (const c of [...s.clouds.values()]) {
      c.scale += (c.target - c.scale) * a;
      if (c.target === 0 && c.scale < 0.03) {
        s.clouds.delete(c.key);
        for (const id of c.summary.ids) renderer.destinationSites.delete(id);
        continue;
      }
      const [x, z] = cloudSpot(c.slot, renderer.board);
      const big = c.scale * opening.risen(x, z); // the plain motherboard has no clouds
      m4.makeScale(big, big, big).setPosition(x, -BOARD_H, z);
      puffs.setMatrixAt(puffs.count++, m4);
      s.shown.push(c);
      for (const id of c.summary.ids) renderer.destinationSites.set(id, { x, z, height: 2.6, size: 6 });
    }
    puffs.instanceMatrix.needsUpdate = true;
    puffs.boundingSphere = null;
    renderer.clouds = s.shown.map((c) => ({ key: c.key, summary: c.summary, at: cloudSpot(c.slot, renderer.board), scale: c.scale }));

    wires.begin();
    parcels.begin();
    s.owner = [];
    const edge = renderer.board.z1;
    for (const l of s.lines.values()) {
      l.level += (l.target - l.level) * a;
      const w = 0.13 + 0.3 * l.level;
      // On the desk past the board's edge, on the board before it.
      const yAt = (z: number) => l.y + (z > edge ? -BOARD_H : 0);
      for (let i = 1; i < l.pts.length; i++) {
        const [[x0, z0], [x1, z1]] = [l.pts[i - 1], l.pts[i]];
        const len = l.lengths[i - 1];
        if (len < 1e-3) continue;
        const k = wires.add((x0 + x1) / 2, yAt((z0 + z1) / 2), (z0 + z1) / 2, len + w, H, w, l.hue, l.level * 0.8, false, Math.atan2(z0 - z1, x1 - x0));
        if (k >= 0) s.owner[k] = l;
      }
      // Parcels: more of them, bigger and faster, the more there is to carry.
      if (l.level < 0.02) continue;
      const count = Math.max(1, Math.round((l.total / 7) * (0.35 + 1.5 * l.level)));
      const gap = l.total / count;
      l.phase = (l.phase + dt * (reduceMotion ? 0.8 : 2.2 + 5 * l.level) * (l.back ? -1 : 1)) % gap;
      const size = 0.42 + 0.34 * l.level;
      for (let c = 0; c < count; c++) {
        let d = (((c * gap + l.phase) % l.total) + l.total) % l.total;
        let i = 0;
        while (i < l.lengths.length - 1 && d > l.lengths[i]) d -= l.lengths[i++];
        const [[x0, z0], [x1, z1]] = [l.pts[i], l.pts[i + 1]];
        const f = l.lengths[i] ? d / l.lengths[i] : 0;
        const z = z0 + (z1 - z0) * f;
        const x = x0 + (x1 - x0) * f;
        const big = size * opening.risen(x, z);
        if (big > 0.01) parcels.add(x, yAt(z) + H, z, big, big * 0.8, big, l.hue, 0.75, false, Math.atan2(z0 - z1, x1 - x0));
      }
    }
    wires.end();
    parcels.end();
  });

  const hitOf = (e: ThreeEvent<PointerEvent | MouseEvent>): CableHit | null => {
    if (e.instanceId == null) return null;
    if (e.object === puffs) return s.shown[e.instanceId] ? { kind: "cloud", summary: s.shown[e.instanceId].summary } : null;
    return s.owner[e.instanceId]?.hit ?? null;
  };
  const events = {
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      const hit = hitOf(e);
      if (!hit) return;
      e.stopPropagation();
      over.current = true;
      document.body.style.cursor = "pointer";
      onHover(hit, e.nativeEvent.clientX, e.nativeEvent.clientY);
    },
    onPointerOut: () => {
      if (!over.current) return;
      over.current = false;
      document.body.style.cursor = "";
      onHover(null, 0, 0);
    },
    onClick: (e: ThreeEvent<MouseEvent>) => {
      const hit = hitOf(e);
      if (!hit || e.delta > 5) return;
      e.stopPropagation();
      onPick(hit);
    },
  };
  return (
    <group>
      <primitive object={wires.mesh} {...events} />
      <primitive object={puffs} {...events} />
      <primitive object={parcels.mesh} />
    </group>
  );
}
