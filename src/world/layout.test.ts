import { describe, expect, it } from "vitest";
import { CityLayout, LOT, countsOf, districtAt, placementOrder } from "./layout";
import type { ProcessRecord } from "../app/contracts";
import small from "./fixtures/snapshot-small.json";
import large from "./fixtures/snapshot-large.json";

const procsOf = (s: unknown) => (s as { processes: ProcessRecord[] }).processes;

function layoutAll(procs: ProcessRecord[]) {
  const l = new CityLayout(countsOf(procs));
  for (const p of placementOrder(procs)) l.place(p);
  return l;
}

describe("CityLayout", () => {
  it("is deterministic", () => {
    const a = layoutAll(procsOf(small));
    const b = layoutAll(procsOf(small));
    for (const p of procsOf(small)) expect(a.get(p.pid)).toEqual(b.get(p.pid));
  });

  it("never lets two buildings share a lot (1,000 processes)", () => {
    const l = layoutAll(procsOf(large));
    const seen = new Set<string>();
    for (const p of procsOf(large)) {
      const lot = l.get(p.pid)!;
      for (let a = 0; a < lot.w; a++)
        for (let b = 0; b < lot.d; b++) {
          const key = `${lot.i + a},${lot.j + b}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
    }
    expect(seen.size).toBeGreaterThan(1000);
  });

  it("gives buildings different sizes: wider means more threads", () => {
    const l = layoutAll(procsOf(small));
    const sizes = new Set(procsOf(small).map((p) => `${l.get(p.pid)!.w * l.get(p.pid)!.d}:${l.get(p.pid)!.fill}`));
    expect(sizes.size).toBeGreaterThanOrEqual(4);
    const many = procsOf(small).filter((p) => (p.threads ?? 0) >= 35);
    expect(many.length).toBeGreaterThan(0);
    expect(many.filter((p) => l.get(p.pid)!.w * l.get(p.pid)!.d >= 4).length).toBeGreaterThan(many.length * 0.7);
  });

  it.each([
    ["150", small],
    ["1,000", large],
  ])("keeps every building inside its own district and off the roads (%s processes)", (_, snap) => {
    const l = layoutAll(procsOf(snap));
    for (const p of procsOf(snap)) {
      const lot = l.get(p.pid)!;
      // Every lot the footprint covers is in its district and off the roads.
      for (let a = 0; a < lot.w; a++)
        for (let b = 0; b < lot.d; b++)
          expect(districtAt(l.territory, (lot.i + a) * LOT, (lot.j + b) * LOT, LOT * 0.45)).toBe(p.district);
    }
  });

  it("sizes the city to the machine", () => {
    expect(layoutAll(procsOf(small)).cityRadius).toBeLessThan(layoutAll(procsOf(large)).cityRadius);
  });

  it("puts children near their block's root", () => {
    const procs = procsOf(small);
    const l = layoutAll(procs);
    const chrome = procs.find((p) => p.name === "Google Chrome")!;
    const root = l.get(chrome.pid)!;
    const kids = procs.filter((p) => p.group_id === chrome.pid && p.pid !== chrome.pid);
    expect(kids.length).toBeGreaterThan(5);
    for (const k of kids) {
      const lot = l.get(k.pid)!;
      expect(Math.hypot(lot.x - root.x, lot.z - root.z)).toBeLessThan(LOT * 8);
    }
  });

  it("keeps existing lots when others come and go, and reuses a freed lot", () => {
    const l = new CityLayout({ dev: 10 });
    const a = l.place({ pid: 1, group_id: 1, district: "dev" });
    const b = l.place({ pid: 2, group_id: 2, district: "dev" });
    l.remove(1);
    expect(l.get(2)).toEqual(b);
    const c = l.place({ pid: 3, group_id: 3, district: "dev" });
    expect([c.x, c.z]).toEqual([a.x, a.z]);
  });

  it("never fails when a district that started empty explodes", () => {
    const l = new CityLayout({ system: 50 });
    const seen = new Set<string>();
    for (let pid = 1; pid <= 3000; pid++) {
      const lot = l.place({ pid, group_id: pid, district: "creative" });
      seen.add(`${lot.x},${lot.z}`);
    }
    expect(seen.size).toBe(3000);
  });

  it("places a root before its children even if a child started first", () => {
    const order = placementOrder([
      { pid: 5, group_id: 4, district: "dev" as const, started_at_unix_s: 1 },
      { pid: 4, group_id: 4, district: "dev" as const, started_at_unix_s: 2 },
    ]);
    expect(order.map((p) => p.pid)).toEqual([4, 5]);
  });

  it("free lots are inside the district, never under a building", () => {
    const procs = Array.from({ length: 40 }, (_, k) => ({ pid: k + 1, group_id: k + 1, district: "dev" as const }));
    const layout = new CityLayout({ dev: 40 });
    procs.forEach((p) => layout.place(p));
    layout.remove(5);
    const taken = new Set(procs.filter((p) => p.pid !== 5).map((p) => `${layout.get(p.pid)!.i},${layout.get(p.pid)!.j}`));
    const free = layout.freeLots("dev");
    expect(free.length).toBeGreaterThan(0);
    for (const c of free) {
      expect(taken.has(`${c.i},${c.j}`)).toBe(false);
      expect(districtAt(layout.territory, c.x, c.z)).toBe("dev");
    }
  });
});
