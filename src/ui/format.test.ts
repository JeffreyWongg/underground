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
