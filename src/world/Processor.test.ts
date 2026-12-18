import { describe, expect, it } from "vitest";
import { realCoreLoads, standInCoreLoads } from "./Processor";

describe("processor core loads", () => {
  it("orders real loads performance first, as the towers are, and counts each kind", () => {
    const vitals = {
      cpu_cores: [
        { kind: "efficiency" as const, percent: 10 },
        { kind: "efficiency" as const, percent: 20 },
        { kind: "performance" as const, percent: 90 },
      ],
    } as Parameters<typeof realCoreLoads>[0];
    expect(realCoreLoads(vitals)).toEqual({ layout: { performance: 1, efficiency: 2 }, loads: [0.9, 0.1, 0.2] });
  });

  it("has no real loads without vitals (fixtures)", () => {
    expect(realCoreLoads(null)).toBeNull();
  });

  it("stand-in loads stay between 0 and 1", () => {
    for (const total of [0, 250, 5000]) for (const l of standInCoreLoads(total, { performance: 4, efficiency: 4 }, 3)) expect(l).toBeGreaterThanOrEqual(0), expect(l).toBeLessThanOrEqual(1);
  });
});
