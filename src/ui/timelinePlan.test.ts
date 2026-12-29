import { describe, expect, it } from "vitest";
import { clockLabel, gapText, hourMarks, notable } from "./timelinePlan";

const at = (h: number, m = 0, day = 28) => new Date(2026, 11, day, h, m).getTime();

describe("timeline", () => {
  it("writes round hours that fit", () => {
    const day = hourMarks(at(16, 20, 27), at(16, 20), 640);
    expect(day.map((h) => h.label)).toEqual(["6 pm", "9 pm", "12 am", "3 am", "6 am", "9 am", "12 pm", "3 pm"]);
    expect(hourMarks(at(16, 2), at(16, 58), 640).map((h) => h.label)).toEqual(["4:05", "4:10", "4:15", "4:20", "4:25", "4:30", "4:35", "4:40", "4:45", "4:50", "4:55"]);
  });
  it("names the day only when it's another one", () => {
    expect(clockLabel(at(3, 12), at(16))).toBe("3:12 AM");
    expect(clockLabel(at(23, 5, 27), at(16))).toBe("Sun 11:05 PM");
  });
  it("says when there's nothing to see", () => {
    expect(gapText(5, [[0, 4], [6, 9]])).toContain("asleep");
    expect(gapText(7, [[0, 4], [6, 9]])).toBeNull();
  });
  it("marks trouble, not its end", () => {
    const e = (type: string, more = {}) => ({ event_id: type, at_unix_ms: 1, type, ...more });
    expect(notable([e("crash"), e("battery_changed"), e("memory_pressure_changed", { level: "normal" }), e("memory_pressure_changed", { level: "warn" })]).length).toBe(2);
  });
});
