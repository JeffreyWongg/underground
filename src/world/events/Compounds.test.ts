import { describe, expect, it } from "vitest";
import { compoundPhase, stackSlots } from "./Compounds";
import type { Container } from "../../app/data/cityStore";

const c = (over: Partial<Container>): Container => ({ id: "a", name: "db", image: "postgres", upAt: 100, downAt: null, ...over });

describe("docker compounds", () => {
  it("rises when the container comes up and stays while it runs", () => {
    expect(compoundPhase(c({}), 100, false).rise).toBe(0);
    expect(compoundPhase(c({}), 102, false)).toEqual({ rise: 1, sink: 0, gone: false });
  });
  it("sinks when the container stops, then is gone", () => {
    const down = c({ downAt: 200 });
    expect(compoundPhase(down, 200.7, false).sink).toBeGreaterThan(0);
    expect(compoundPhase(down, 200.7, false).gone).toBe(false);
    expect(compoundPhase(down, 202, false).gone).toBe(true);
  });
  it("stacks containers on free ground first, never two in one place", () => {
    for (let n = 2; n <= 5; n++) {
      const s = stackSlots(n, 0.37);
      expect(s).toHaveLength(n);
      expect(new Set(s.map((x) => `${x.col},${x.row},${x.level}`)).size).toBe(n);
      for (const up of s.filter((x) => x.level === 1)) expect(s.some((x) => x.level === 0 && x.col === up.col && x.row === up.row)).toBe(true);
    }
    expect(stackSlots(4, 0.37)).toEqual(stackSlots(4, 0.37));
  });
});
