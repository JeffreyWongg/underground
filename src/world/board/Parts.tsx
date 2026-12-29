// The computer's parts, drawn as places in the middle of the board (partPlan.ts): a tower per
// processor core, racks of memory filled by the apps holding it, storage warehouses filled as the
// disk is, halls for graphics, battery cells that drain, and the port every connection leaves by.

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import type { CityStore } from "../../app/data/cityStore";
import type { District } from "../../app/data/contracts";
import { tone } from "../draw/ink";
import { PARTS, coreLoads, level, memoryShares, stacks, type Rect } from "../plan/partPlan";
import { opening } from "../draw/opening";
import { Pieces } from "../draw/pieces";
import { DISTRICT_HUE, PART_HUE } from "../draw/theme";

const RACKS = 4;
const CELLS = 5;
/** Until the first reading (and for sample data): 4 + 4 cores, as on an M2, standing idle. */
const IDLE = { performance: [0, 0, 0, 0], efficiency: [0, 0, 0, 0] };

export function Parts({ store, reduceMotion }: { store: CityStore; reduceMotion: boolean }) {
  const pieces = useMemo(() => new Pieces(120, undefined, 1.5), []);
  useEffect(() => () => pieces.dispose(), [pieces]);
  const eased = useMemo(() => new Map<string, number>(), []);
  const hue = useMemo(
    () => ({
      ...Object.fromEntries(Object.entries(PART_HUE).map(([k, t]) => [k, tone(t)])),
      of: Object.fromEntries(Object.entries(DISTRICT_HUE).map(([k, t]) => [k, tone(t)])),
    }) as Record<keyof typeof PART_HUE, ReturnType<typeof tone>> & { of: Record<District, ReturnType<typeof tone>> },
    [],
  );
  const slow = useMemo(() => ({ at: -1, stacks: [] as ReturnType<typeof stacks> }), []);

  useFrame(({ clock }, dt) => {
    const a = 1 - Math.exp(-Math.min(dt, 0.1) / (reduceMotion ? 0.05 : 0.35));
    const ease = (k: string, to: number, first = to) => {
      const v = eased.get(k) ?? first;
      const next = v + (to - v) * a;
      eased.set(k, next);
      return next;
    };
    const v = store.vitals;
    pieces.begin();
    const flat = (r: Rect) => (pieces.squash = opening.height((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2));

    // Processor: the package, and a tower per core.
    const c = PARTS.cpu;
    flat(c);
    const [cx, cz] = [(c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2];
    pieces.add(cx, 0, cz, c.x1 - c.x0 - 0.8, 0.5, c.z1 - c.z0 - 0.8, hue.cpu);
    // Pins along the package's near and far edges.
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) pieces.add(cx + (i - 4) * 0.92, 0, cz + (s * (c.z1 - c.z0 - 0.4)) / 2, 0.3, 0.14, 0.5, hue.memory);
    const loads = coreLoads(v) ?? IDLE;
    const cluster = (kind: "performance" | "efficiency", x0: number, x1: number, h: number) => {
      const l = loads[kind];
      const cols = Math.max(1, Math.round(Math.sqrt(l.length * ((x1 - x0) / 7.6))));
      const rows = Math.ceil(l.length / cols);
      const w = Math.min((x1 - x0) / cols, 7.6 / rows) - 0.45;
      l.forEach((load, i) => {
        const x = (x0 + x1) / 2 + ((i % cols) - (cols - 1) / 2) * (w + 0.45);
        const z = cz + (Math.floor(i / cols) - (rows - 1) / 2) * (w + 0.45);
        pieces.add(x, 0.5, z, w, h, w, hue.cpu, ease(`${kind}${i}`, load), true);
        pieces.add(x, 0.5 + h, z, w * 0.5, 0.3, w * 0.5, hue.cpu, 0.2);
      });
    };
    cluster("performance", c.x0 + 0.7, c.x0 + 6, 6.2);
    cluster("efficiency", c.x0 + 6.3, c.x1 - 0.7, 3.1);

    // Memory: racks filled with one stack per neighbourhood, sized by what it holds.
    const m = PARTS.memory;
    flat(m);
    if (clock.elapsedTime - slow.at > 0.5) {
      slow.at = clock.elapsedTime;
      slow.stacks = stacks(memoryShares(store), RACKS);
    }
    const rackW = (m.x1 - m.x0 - 1) / RACKS;
    const [mz0, mz1] = [m.z0 + 0.6, m.z1 - 0.6];
    for (let r = 0; r < RACKS; r++) {
      const x = m.x0 + 0.5 + (r + 0.5) * rackW;
      pieces.add(x, 0, (mz0 + mz1) / 2, rackW * 0.78, 0.22, mz1 - mz0, hue.memory);
      for (const s of [-1, 1]) pieces.add(x, 0, s < 0 ? mz0 : mz1, rackW * 0.78, 3, 0.16, hue.memory);
    }
    const seen = new Map<string, number>();
    for (const s of slow.stacks) {
      const n = (seen.get(s.district) ?? 0) + 1;
      seen.set(s.district, n);
      const from = ease(`mem${s.district}${n}a`, mz0 + 0.15 + s.from * (mz1 - mz0 - 0.3));
      const to = ease(`mem${s.district}${n}b`, mz0 + 0.15 + s.to * (mz1 - mz0 - 0.3));
      const x = ease(`mem${s.district}${n}x`, m.x0 + 0.5 + (s.rack + 0.5) * rackW);
      if (to - from > 0.06) pieces.add(x, 0.22, (from + to) / 2, rackW * 0.62, 2.5, to - from - 0.04, hue.of[s.district], 0.42);
    }

    // Storage: four warehouses, a quarter of the disk each, coloured in as they fill.
    const s = PARTS.storage;
    flat(s);
    const full = v?.disk_free_bytes != null && v.disk_total_bytes ? 1 - v.disk_free_bytes / v.disk_total_bytes : null;
    for (let i = 0; i < 4; i++) {
      const w = (s.x1 - s.x0 - 1.6) / 2;
      const d = (s.z1 - s.z0 - 1.6) / 2;
      const x = s.x0 + 0.5 + w / 2 + (i % 2) * (w + 0.6);
      const z = s.z0 + 0.5 + d / 2 + Math.floor(i / 2) * (d + 0.6);
      const f = full == null ? 0 : Math.min(1, Math.max(0, full * 4 - i));
      pieces.add(x, 0, z, w, 2.2, d, hue.storage, ease(`disk${i}`, f * 0.5));
      // A stepped roof with a skylight, and loading doors on the near side.
      pieces.add(x, 2.2, z, w * 0.55, 0.45, d * 0.8, hue.storage, f * 0.5);
      for (const k of [-1, 0, 1]) pieces.add(x + k * w * 0.28, 0, z + d / 2, w * 0.2, 1.1, 0.12, hue.memory);
    }

    // Graphics: rows of small identical halls. We know its power, not its load, so they all
    // colour in together with the watts.
    const g = PARTS.gpu;
    flat(g);
    const gpu = ease("gpu", level(v?.gpu_power_w ?? 0, 0.05, 12));
    for (let i = 0; i < 8; i++) {
      const x = g.x0 + 1.5 + (i % 4) * 2.5;
      const z = g.z0 + 1.8 + Math.floor(i / 4) * 2.9;
      pieces.add(x, 0, z, 1.9, 1.3, 2.1, hue.gpu, gpu);
      pieces.add(x, 1.3, z, 0.9, 0.22, 1.1, hue.gpu, gpu);
    }

    // Battery: a fifth of the charge per cell; the charge sinks inside its case as it drains.
    const b = PARTS.battery;
    flat(b);
    const charge = v?.battery_percent != null ? v.battery_percent / 100 : null;
    for (let i = 0; i < CELLS; i++) {
      const w = (b.x1 - b.x0 - 1) / CELLS;
      const x = b.x0 + 0.5 + (i + 0.5) * w;
      const z = (b.z0 + b.z1) / 2;
      const d = b.z1 - b.z0 - 1.4;
      const f = charge == null ? 0 : Math.min(1, Math.max(0, charge * CELLS - i));
      pieces.add(x, 0, z, w * 0.84, 0.35, d, hue.memory);
      const h = ease(`cell${i}`, 1.9 * f);
      if (h > 0.02) pieces.add(x, 0.35, z, w * 0.72, h, d * 0.94, hue.battery, v?.on_charger ? 0.75 : 0.45);
      pieces.add(x, 0.35 + h, z + d * 0.3, 0.5, 0.25, 0.5, hue.memory);
    }

    // The port: a quay, an office and a mast, at the board's front edge.
    const n = PARTS.network;
    flat(n);
    const nx = (n.x0 + n.x1) / 2;
    pieces.add(nx, 0, n.z0 + 1.4, 3.6, 1.5, 1.8, hue.network, 0.25, true);
    pieces.add(nx - 2.7, 0, n.z0 + 1.3, 0.9, 2.6, 0.9, hue.network, 0.1);
    pieces.add(nx - 2.7, 2.6, n.z0 + 1.3, 0.14, 2.2, 0.14, hue.memory);
    for (const k of [0, 1, 2]) pieces.add(nx - 2.7, 3.2 + k * 0.6, n.z0 + 1.3, 1.1 - k * 0.3, 0.1, 0.1, hue.memory);
    pieces.add(nx + 2.7, 0, n.z0 + 1.3, 0.9, 0.8, 1.6, hue.network, 0.1);
    pieces.end();
  });

  return <primitive object={pieces.mesh} raycast={() => {}} />;
}
