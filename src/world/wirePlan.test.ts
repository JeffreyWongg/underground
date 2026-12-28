import { describe, expect, it } from "vitest";
import { BLOCK, PLAZA_R } from "./layout";
import { MAX_WIRES, wireCount, wirePath } from "./wirePlan";

const at = (x: number, z: number) => ({ x, z, w: 1, d: 1 });

describe("wires", () => {
  it("one per thread, capped, and one when unknown", () => {
    expect(wireCount(5)).toBe(5);
    expect(wireCount(400)).toBe(MAX_WIRES);
    expect(wireCount(null)).toBe(1);
  });

  it("only turn at right angles, and join up", () => {
    for (const seed of [0.1, 0.4, 0.8]) {
      for (const to of [at(-21.25, 8.75), null]) {
        const p = wirePath(at(13.75, -18.75), to, 2, 6, seed);
        for (let i = 1; i < p.length; i++) {
          const moved = p[i].filter((v, axis) => Math.abs(v - p[i - 1][axis]) > 1e-9).length;
          expect(moved).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("run in the streets, not through buildings", () => {
    const p = wirePath(at(13.75, -18.75), at(-21.25, 8.75), 0, 6, 0.7);
    // The two long runs sit within half a lot of a street line.
    const offStreet = (v: number) => Math.abs(v - Math.round(v / BLOCK) * BLOCK);
    expect(offStreet(p[2][0])).toBeLessThan(0.6);
    expect(offStreet(p[4][2])).toBeLessThan(0.6);
  });

  it("reach the processor's side when macOS started the process", () => {
    for (const from of [at(13.75, -3.75), at(3.75, 18.75), at(-28.75, 13.75)]) {
      const [x, , z] = wirePath(from, null, 1, 4, 0.3).at(-1)!;
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeLessThan(PLAZA_R);
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeCloseTo(PLAZA_R * 0.65, 5);
    }
  });
});
