import { describe, expect, it } from "vitest";
import { summarizeFrames, summarizeLatency } from "./perfRun";

describe("perf summaries", () => {
  it("average and 1%-low fps from frame times", () => {
    const frames = [...Array(99).fill(1000 / 60), 100];
    const s = summarizeFrames(frames);
    expect(s.frames).toBe(100);
    expect(s.avg_fps).toBeCloseTo((1000 * 100) / (99 * (1000 / 60) + 100), 5);
    expect(s.low1_fps).toBeCloseTo(10, 5); // the slowest 1% is the one 100 ms frame
    expect(s.max_frame_ms).toBe(100);
  });
  it("latency median and p95", () => {
    const s = summarizeLatency(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(s.median_ms).toBe(51);
    expect(s.p95_ms).toBe(96);
  });
});
