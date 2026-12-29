// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CityStore } from "../../app/data/cityStore";
import type { HistoryFrame, ProcessRecord } from "../../app/data/contracts";
import large from "../fixtures/snapshot-large.json";
import { CityRenderer } from "./cityRenderer";

const now = (large as unknown as { processes: ProcessRecord[] }).processes;

/** An earlier moment: half of today's processes, and others that have quit since. */
const earlier = (n: number): HistoryFrame => ({
  at_unix_ms: 1_000_000 * n,
  vitals: null,
  connections: { at_unix_ms: 0, destinations: [], connections: [] },
  processes: now.map((p, i) => {
    if ((i + n) % 2) return p;
    const pid = p.pid + 100_000 * n;
    return { ...p, pid, group_id: p.group_id === p.pid ? pid : p.group_id };
  }),
});

function city() {
  const store = new CityStore();
  store.applySnapshot({ tick: 0, at_unix_ms: 0, processes: now });
  const r = new CityRenderer(store);
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) r.frame(1 / 60, i / 60);
  };
  run(120);
  return { store, r, run };
}
const places = (r: CityRenderer) => new Map(now.map((p) => [p.pid, r.siteOf(p.pid) && [r.siteOf(p.pid)!.x, r.siteOf(p.pid)!.z]]));
const width = (b: { x0: number; x1: number }) => b.x1 - b.x0;
const depth = (b: { z0: number; z1: number }) => b.z1 - b.z0;

describe("the city while looking back", () => {
  it("doesn't grow with every jump, and comes back exactly as it was", () => {
    const { store, r, run } = city();
    const board = { ...r.board };
    const before = places(r);
    // A quick drag back and forth: the next moment comes before the last has settled.
    for (let k = 0; k < 24; k++) {
      store.showMoment(earlier(1 + (k % 6)), []);
      run(4);
      expect(width(r.board)).toBeLessThanOrEqual(width(board) * 1.15);
      expect(depth(r.board)).toBeLessThanOrEqual(depth(board) * 1.15);
    }
    store.backToNow([]);
    run(120);
    expect(r.board).toEqual(board);
    expect(places(r)).toEqual(before);
    // The live feed's next full picture changes nothing.
    store.applySnapshot({ tick: 9, at_unix_ms: 9, processes: now });
    run(120);
    expect(r.board).toEqual(board);
    expect(places(r)).toEqual(before);
  });

  it("never puts two standing buildings on one spot", () => {
    const { store, r, run } = city();
    for (let k = 0; k < 9; k++) {
      const f = earlier(1 + (k % 4));
      store.showMoment(f, []);
      run(3);
      const seen = new Set<string>();
      for (const p of f.processes) {
        const l = r.layout.get(p.pid)!;
        for (let a = 0; a < l.w; a++)
          for (let b = 0; b < l.d; b++) {
            const at = `${l.i + a},${l.j + b}`;
            expect(seen.has(at)).toBe(false);
            seen.add(at);
          }
        expect([r.siteOf(p.pid)!.x, r.siteOf(p.pid)!.z]).toEqual([l.x, l.z]);
      }
      expect(r.layout.size).toBe(f.processes.length);
    }
  });
});
