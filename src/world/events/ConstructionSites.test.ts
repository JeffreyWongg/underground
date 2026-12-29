import { describe, expect, it } from "vitest";
import { sitePhase } from "./ConstructionSites";
import type { Build } from "../../app/data/cityStore";

const b = (over: Partial<Build>): Build => ({ pid: 1, tool: "cargo", startedAt: 100, finishedAt: null, durationS: null, exitStatus: null, ...over });

describe("construction site timing", () => {
  it("grows in, then stays up while the build runs", () => {
    expect(sitePhase(b({}), 100).grow).toBe(0);
    expect(sitePhase(b({}), 101).grow).toBe(1);
    expect(sitePhase(b({}), 500)).toEqual({ grow: 1, down: 0, gone: false });
  });
  it("keeps a short build up long enough to be seen, then takes it down", () => {
    const quick = b({ finishedAt: 100.4, exitStatus: null });
    expect(sitePhase(quick, 102).down).toBe(0);
    expect(sitePhase(quick, 102).gone).toBe(false);
    expect(sitePhase(quick, 103.5).down).toBeGreaterThan(0);
    expect(sitePhase(quick, 105).gone).toBe(true);
  });
  it("a failed build's flag stays after the site comes down", () => {
    const bad = b({ finishedAt: 110, exitStatus: 101 });
    expect(sitePhase(bad, 113).down).toBe(1);
    expect(sitePhase(bad, 125).gone).toBe(false);
    expect(sitePhase(bad, 131).gone).toBe(true);
  });
});
