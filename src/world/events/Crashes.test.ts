import { describe, expect, it } from "vitest";
import { FALL_S, crashPhase } from "./Crashes";
import { CRASH_KEEP_S, type Crash } from "../../app/data/cityStore";

const c: Crash = { eventId: "c1", pid: 5, processName: "Mail", reportPath: "", at: 100 };

describe("crash timing", () => {
  it("falls, then the rubble stays", () => {
    expect(crashPhase(c, 100).fall).toBe(0);
    expect(crashPhase(c, 100 + FALL_S / 2).fall).toBeCloseTo(0.5);
    expect(crashPhase(c, 100 + FALL_S)).toMatchObject({ fall: 1, sink: 0, gone: false });
    expect(crashPhase(c, 160).gone).toBe(false);
  });
  it("sinks away at the end and is gone after the keep time", () => {
    expect(crashPhase(c, 100 + CRASH_KEEP_S - 2).sink).toBeCloseTo(0.5);
    expect(crashPhase(c, 100 + CRASH_KEEP_S).gone).toBe(true);
  });
});
