import { describe, expect, it } from "vitest";
import { formatBytes, formatCpu } from "./format";

describe("format", () => {
  it("formats bytes", () => {
    expect(formatBytes(2.1 * 1024 ** 3)).toBe("2.1 GB");
    expect(formatBytes(300 * 1024 ** 2)).toBe("300 MB");
    expect(formatBytes(null)).toBe("unknown");
  });
  it("formats CPU like the design rules", () => {
    expect(formatCpu(340)).toBe("340% CPU (about 3.4 cores)");
    expect(formatCpu(4.12)).toBe("4.1% CPU");
  });
});

import { formatDuration, formatRate } from "./format";

describe("durations and rates", () => {
  it("reads like a person would say it", () => {
    expect(formatDuration(0.3)).toBe("1 s");
    expect(formatDuration(42)).toBe("42 s");
    expect(formatDuration(4 * 60 + 10)).toBe("4 min");
    expect(formatDuration(2 * 3600 + 13 * 60)).toBe("2 h 13 min");
    expect(formatDuration(3 * 3600)).toBe("3 h");
    expect(formatDuration(5 * 86400)).toBe("5 days");
    expect(formatRate(200)).toBe("idle");
    expect(formatRate(5 * 1024 * 1024)).toBe("5 MB/s");
  });
});
