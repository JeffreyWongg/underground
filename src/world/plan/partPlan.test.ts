import { describe, expect, it } from "vitest";
import type { ProcessRecord } from "../../app/data/contracts";
import { territoryFor } from "./layout";
import { PARTS, cablePath, cloudSpot, coreLoads, flowsOf, memoryShares, stacks, type Flow } from "./partPlan";

const proc = (pid: number, over: Partial<ProcessRecord>) =>
  ({ pid, ppid: 1, name: `p${pid}`, exe_path: "", kind: "app", district: "dev", group_id: pid, terminal_id: null, container_id: null, cpu_percent: 0, memory_bytes: 0, threads: 1, disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 0, started_at_unix_s: 0, restricted: false, ...over }) as ProcessRecord;
const store = (procs: ProcessRecord[], extra = {}) => ({ processes: new Map(procs.map((p) => [p.pid, p])), vitals: null, connections: null, ...extra });

describe("the computer's parts", () => {
  it("shares memory out by neighbourhood, scaled to what's really used", () => {
    const s = store([proc(1, { memory_bytes: 300 }), proc(2, { memory_bytes: 100, district: "browser" })], { vitals: { memory_used_bytes: 8, memory_total_bytes: 16 } });
    expect(memoryShares(s as never)).toEqual([{ district: "dev", share: 0.375 }, { district: "browser", share: 0.125 }]);
  });

  it("stacks fill one rack after another and never overflow", () => {
    const st = stacks([{ district: "dev", share: 0.5 }, { district: "browser", share: 0.4 }], 4);
    expect(st.map((x) => x.rack)).toEqual([0, 1, 2, 3]);
    expect(st.reduce((a, x) => a + x.to - x.from, 0)).toBeCloseTo(3.6, 6);
    for (const x of st) expect(x.to).toBeLessThanOrEqual(1 + 1e-9);
  });

  it("knows the cores only when macOS says", () => {
    expect(coreLoads(null)).toBeNull();
    expect(coreLoads({ cpu_cores: [{ kind: "efficiency", percent: 50 }, { kind: "performance", percent: 100 }] } as never)).toEqual({ performance: [1], efficiency: [0.5] });
  });

  it("flows name who moves the most, and stay still when nothing moves", () => {
    const s = store([proc(1, { cpu_percent: 5 }), proc(2, { cpu_percent: 90, disk_read_bytes_per_s: 4e7 })]);
    const f = new Map(flowsOf(s as never).map((x) => [x.key, x]));
    expect(f.get("cpu dev")).toMatchObject({ amount: 95, topPid: 2 });
    expect(f.get("disk dev")).toMatchObject({ amount: 4e7, back: true, topPid: 2 });
    expect(f.get("net dev")!.level).toBe(0);
    expect(f.get("power cpu")!.level).toBe(0);
    expect(f.has("cpu media")).toBe(false);
  });

  it("cables turn only at right angles and never cross a part they don't belong to", () => {
    const t = territoryFor({ system: 500, browser: 50, dev: 45, communication: 16, other: 30 });
    const flows: Array<Pick<Flow, "from" | "to" | "kind">> = [
      { from: "battery", to: "cpu", kind: "power" },
      { from: "battery", to: "gpu", kind: "power" },
    ];
    for (const r of t.regions)
      flows.push({ from: r.district, to: "cpu", kind: "cpu" }, { from: r.district, to: "storage", kind: "disk" }, { from: r.district, to: "network", kind: "network" });
    for (const f of flows) {
      const p = cablePath(f, t.regions, t.coreW);
      for (let i = 1; i < p.length; i++) {
        const [[ax, az], [bx, bz]] = [p[i - 1], p[i]];
        expect(Math.min(Math.abs(ax - bx), Math.abs(az - bz))).toBeLessThan(1e-9);
        for (const [name, r] of Object.entries(PARTS)) {
          const inside = Math.max(ax, bx) > r.x0 + 0.01 && Math.min(ax, bx) < r.x1 - 0.01 && Math.max(az, bz) > r.z0 + 0.01 && Math.min(az, bz) < r.z1 - 0.01;
          expect(inside, `${f.from} to ${f.to} crosses ${name}`).toBe(false);
        }
      }
    }
  });

  it("gives every cloud its own spot in front of the board", () => {
    const board = { x0: -40, z0: -30, x1: 40, z1: 17 };
    const spots = Array.from({ length: 14 }, (_, i) => cloudSpot(i, board));
    expect(new Set(spots.map(String)).size).toBe(14);
    for (const [, z] of spots) expect(z).toBeGreaterThan(board.z1);
  });
});
