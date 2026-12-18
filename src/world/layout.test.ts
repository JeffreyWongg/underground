import { describe, expect, it } from "vitest";
import { CityLayout, LOT, placementOrder, ringRadiusFor } from "./layout";
import { DISTRICTS } from "../app/contracts";
import type { ProcessRecord } from "../app/contracts";
import small from "./fixtures/snapshot-small.json";
import large from "./fixtures/snapshot-large.json";

const procsOf = (s: unknown) => (s as { processes: ProcessRecord[] }).processes;

function layoutAll(procs: ProcessRecord[]) {
  const counts: Record<string, number> = {};
  for (const p of procs) counts[p.district] = (counts[p.district] ?? 0) + 1;
  const l = new CityLayout(ringRadiusFor(counts));
  for (const p of placementOrder(procs)) l.place(p);
  return l;
}

describe("CityLayout", () => {
  it("is deterministic", () => {
    const a = layoutAll(procsOf(small));
    const b = layoutAll(procsOf(small));
    for (const p of procsOf(small)) expect(a.get(p.pid)).toEqual(b.get(p.pid));
  });

  it("never puts two processes on one lot (1,000 processes)", () => {
    const l = layoutAll(procsOf(large));
    const seen = new Set<string>();
    for (const p of procsOf(large)) {
      const lot = l.get(p.pid)!;
      const key = `${lot.x},${lot.z}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    expect(seen.size).toBe(1000);
  });

  it.each([
    ["150", small],
    ["1,000", large],
  ])("keeps districts apart in the %s-process city", (_, snap) => {
    const l = layoutAll(procsOf(snap));
    const DISTRICT_CENTER = l.centers;
    for (const a of DISTRICTS)
      for (const b of DISTRICTS) {
        if (a >= b) continue;
        // Plates are axis-aligned squares: apart if separated on either axis, with room for a road.
        const gap = Math.max(Math.abs(DISTRICT_CENTER[a].x - DISTRICT_CENTER[b].x), Math.abs(DISTRICT_CENTER[a].z - DISTRICT_CENTER[b].z));
        expect(l.extent(a) + l.extent(b) + 2 * LOT + 4).toBeLessThan(gap);
      }
  });

  it("sizes the ring to the city", () => {
    expect(layoutAll(procsOf(small)).ringRadius).toBeLessThan(layoutAll(procsOf(large)).ringRadius);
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
    const l = new CityLayout();
    const a = l.place({ pid: 1, group_id: 1, district: "dev" });
    const b = l.place({ pid: 2, group_id: 2, district: "dev" });
    l.remove(1);
    expect(l.get(2)).toEqual(b);
    const c = l.place({ pid: 3, group_id: 3, district: "dev" });
    expect([c.x, c.z]).toEqual([a.x, a.z]);
  });

  it("places a root before its children even if a child started first", () => {
    const order = placementOrder([
      { pid: 5, group_id: 4, district: "dev" as const, started_at_unix_s: 1 },
      { pid: 4, group_id: 4, district: "dev" as const, started_at_unix_s: 2 },
    ]);
    expect(order.map((p) => p.pid)).toEqual([4, 5]);
  });
});
