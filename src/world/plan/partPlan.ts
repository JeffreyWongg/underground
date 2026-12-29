// The computer's parts and the cables between everything (the pure part). Parts have fixed places
// in the core of the board. It's a diagram: Apple's own layout is different, and macOS doesn't say
// which core a process runs on, so that is never drawn.

import type { CityStore } from "../../app/data/cityStore";
import { DISTRICTS, type District, type Vitals } from "../../app/data/contracts";
import { CORE, type Region } from "./layout";
import type { Part } from "../draw/theme";

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export const PARTS: Record<Part, Rect> = {
  storage: { x0: -20, z0: -9.5, x1: -9.5, z1: 2.5 },
  cpu: { x0: -5, z0: -6, x1: 5, z1: 4 },
  memory: { x0: 9.5, z0: -9.5, x1: 20, z1: 2.5 },
  gpu: { x0: -20, z0: 7, x1: -9.5, z1: 13.5 },
  network: { x0: -4, z0: 9.5, x1: 4, z1: 13.5 },
  battery: { x0: 9.5, z0: 7, x1: 20, z1: 13.5 },
};
export const PART_LIST = Object.keys(PARTS) as Part[];

/** Per-core loads (0..1): performance cores first, then efficiency. null when macOS won't say. */
export function coreLoads(v: Vitals | null): { performance: number[]; efficiency: number[] } | null {
  const cores = v?.cpu_cores;
  if (!cores || cores.length === 0) return null;
  const of = (kind: string) => cores.filter((c) => c.kind === kind).map((c) => c.percent / 100);
  return { performance: of("performance"), efficiency: of("efficiency") };
}

/** Each district's share of memory in use, biggest first, as fractions of all the Mac's memory.
 * Without vitals the whole rack stands for what the apps hold together. */
export function memoryShares(store: Pick<CityStore, "processes" | "vitals">): Array<{ district: District; share: number }> {
  const sum = new Map<District, number>();
  let all = 0;
  for (const p of store.processes.values()) {
    sum.set(p.district, (sum.get(p.district) ?? 0) + (p.memory_bytes ?? 0));
    all += p.memory_bytes ?? 0;
  }
  if (!all) return [];
  const v = store.vitals;
  const used = v?.memory_used_bytes != null && v.memory_total_bytes ? Math.min(1, v.memory_used_bytes / v.memory_total_bytes) : 1;
  return DISTRICTS.map((district) => ({ district, share: ((sum.get(district) ?? 0) / all) * used }))
    .filter((s) => s.share > 0)
    .sort((a, b) => b.share - a.share);
}

/** Cuts the shares into stacks over `racks` shelves of length 1, filling one shelf after another. */
export function stacks(shares: Array<{ district: District; share: number }>, racks: number) {
  const out: Array<{ district: District; rack: number; from: number; to: number }> = [];
  let at = 0;
  for (const s of shares) {
    let left = s.share * racks;
    while (left > 1e-6 && at < racks - 1e-6) {
      const rack = Math.floor(at + 1e-9);
      const n = Math.min(left, rack + 1 - at);
      out.push({ district: s.district, rack, from: at - rack, to: at - rack + n });
      at += n;
      left -= n;
    }
  }
  return out;
}

export type FlowKind = "cpu" | "disk" | "network" | "power";
export interface Flow {
  key: string;
  kind: FlowKind;
  /** The neighbourhood it belongs to, or null for power. */
  district: District | null;
  from: District | Part;
  to: District | Part;
  /** CPU percent, bytes per second, or watts. */
  amount: number;
  /** 0..1: how thick and how crowded. */
  level: number;
  /** Parcels run back to `from`: reading from storage brings data in. */
  back: boolean;
  /** The process moving the most, to name and open. */
  topPid: number | null;
}

/** 0..1 on a log scale between "worth drawing" and "a lot". */
export const level = (v: number, lo: number, hi: number) => (v <= lo ? 0 : Math.min(1, Math.log(v / lo) / Math.log(hi / lo)));

/** What's moving between where, right now. Every cable is listed, with level 0 when it's still. */
export function flowsOf(store: Pick<CityStore, "processes" | "vitals" | "connections">): Flow[] {
  type Sum = { total: number; top: number; pid: number | null };
  const sums = new Map<string, Sum>();
  const add = (k: string, v: number | null, pid: number) => {
    if (!v) return;
    const s = sums.get(k) ?? { total: 0, top: 0, pid: null };
    s.total += v;
    if (v > s.top) {
      s.top = v;
      s.pid = pid;
    }
    sums.set(k, s);
  };
  const lived = new Set<District>();
  for (const p of store.processes.values()) {
    lived.add(p.district);
    add(`cpu ${p.district}`, p.cpu_percent, p.pid);
    add(`read ${p.district}`, p.disk_read_bytes_per_s, p.pid);
    add(`write ${p.district}`, p.disk_write_bytes_per_s, p.pid);
  }
  const net = new Map<number, number>();
  for (const c of store.connections?.connections ?? []) if (c.destination_id !== "local") net.set(c.pid, (net.get(c.pid) ?? 0) + (c.bytes_per_s ?? 0));
  for (const [pid, bps] of net) {
    const d = store.processes.get(pid)?.district;
    if (d) add(`net ${d}`, bps, pid);
  }
  const none: Sum = { total: 0, top: 0, pid: null };
  const out: Flow[] = [];
  for (const d of DISTRICTS) {
    if (!lived.has(d)) continue;
    const cpu = sums.get(`cpu ${d}`) ?? none;
    out.push({ key: `cpu ${d}`, kind: "cpu", district: d, from: d, to: "cpu", amount: cpu.total, level: level(cpu.total, 1, 400), back: false, topPid: cpu.pid });
    const r = sums.get(`read ${d}`) ?? none;
    const w = sums.get(`write ${d}`) ?? none;
    const back = r.total >= w.total;
    const disk = back ? r : w;
    out.push({ key: `disk ${d}`, kind: "disk", district: d, from: d, to: "storage", amount: disk.total, level: level(disk.total, 32 * 1024, 256 * 1024 ** 2), back, topPid: disk.pid });
    const n = sums.get(`net ${d}`) ?? none;
    out.push({ key: `net ${d}`, kind: "network", district: d, from: d, to: "network", amount: n.total, level: level(n.total, 200, 20 * 1024 ** 2), back: false, topPid: n.pid });
  }
  const v = store.vitals;
  for (const [to, watts] of [["cpu", v?.cpu_power_w], ["gpu", v?.gpu_power_w]] as const)
    out.push({ key: `power ${to}`, kind: "power", district: null, from: "battery", to, amount: watts ?? 0, level: level(watts ?? 0, 0.05, 25), back: false, topPid: null });
  return out;
}

export type P2 = [number, number];
const KIND_ROW: Record<FlowKind, number> = { cpu: 0, disk: 1, network: 2, power: 3 };
const LANE = 0.52;

/** The corners of a cable: right angles only, in the lanes kept clear between the parts. */
export function cablePath(f: Pick<Flow, "from" | "to" | "kind">, regions: Region[], coreW: number): P2[] {
  const n = CORE.north;
  if (f.kind === "power") {
    const b = PARTS.battery;
    if (f.to === "gpu") return [[b.x0, 8.1], [PARTS.gpu.x1, 8.1]];
    return [[b.x0 + 1.5, b.z0], [b.x0 + 1.5, 5], [7.4, 5], [7.4, 2.8], [PARTS.cpu.x1, 2.8]];
  }
  const part = PARTS[f.to as Part];
  const row = KIND_ROW[f.kind];
  if (f.from === "system") {
    // From the north, straight down.
    if (f.kind === "cpu") return [[0.4, n], [0.4, part.z0]];
    if (f.kind === "disk") return [[-13, n], [-13, part.z0]];
    return [[2.6, n], [2.6, -7.4], [6.3, -7.4], [6.3, 11], [part.x1, 11]];
  }
  const r = regions.find((q) => q.district === f.from)!;
  const s = r.x0 < 0 ? -1 : 1; // which side it's on
  const column = regions.filter((q) => q.district !== "system" && q.x0 < 0 === r.x0 < 0).sort((a, b) => a.z0 - b.z0);
  const i = column.findIndex((q) => q.district === f.from);
  // Leaves its neighbourhood in the middle, one lane per kind.
  const z = (r.z0 + r.z1) / 2 + (row - 1) * 0.9;
  const edge = s * coreW;
  const lane = s * (coreW - 0.9 - (i * 3 + row) * LANE);
  if (f.kind === "disk") {
    if (s < 0) return [[edge, z], [lane, z], [lane, -7.5 + i * 1.6], [part.x0, -7.5 + i * 1.6]];
    return [[edge, z], [lane, z], [lane, n + 1 + i * LANE], [-11 - i * 0.8, n + 1 + i * LANE], [-11 - i * 0.8, part.z0]];
  }
  const mid = 3.4 + (i * 2 + (row ? 1 : 0)) * 0.5; // the lane between the two rows of parts
  const gap = s * (6 + (i * 2 + (row ? 1 : 0)) * 0.45); // the lane between the processor and its neighbours
  const z1 = f.kind === "cpu" ? -3.6 + i * 1.5 : 10.4 + i * 0.9;
  return [[edge, z], [lane, z], [lane, mid], [gap, mid], [gap, z1], [s < 0 ? part.x0 : part.x1, z1]];
}

/** The clouds stand in a row in front of the board, first come nearest the middle of the row. */
export const CLOUD_GAP = 11;
export function cloudSpot(slot: number, board: Rect): P2 {
  const n = Math.max(1, Math.floor((board.x1 - board.x0) * 0.85 / CLOUD_GAP));
  const row = Math.floor(slot / n);
  const k = slot % n;
  const off = k % 2 ? (k + 1) / 2 : -k / 2;
  const mid = board.x0 + (board.x1 - board.x0) * 0.56;
  let x = mid + off * CLOUD_GAP;
  // Off one end of the row: carry on at the other.
  if (x < board.x0 + (board.x1 - board.x0) * 0.13) x += n * CLOUD_GAP;
  if (x > board.x1) x -= n * CLOUD_GAP;
  return [x + row * 5, board.z1 + 10 + row * 8];
}

