import { describe, expect, it } from "vitest";
import { DISK_MIN_BPS, HEAVY_WRITE_BPS, RIPPLES, RippleKind, Ripples, ringStrength, ringsPerSecond } from "./ripples";
import type { ProcessRecord } from "../../app/data/contracts";

const proc = (pid: number, read: number, write: number): ProcessRecord => ({
  pid, ppid: 1, name: "x", exe_path: "/x", kind: "app", district: "other", group_id: pid, terminal_id: null,
  container_id: null, cpu_percent: 0, memory_bytes: 1, threads: 1, disk_read_bytes_per_s: read,
  disk_write_bytes_per_s: write, started_at_unix_s: 0, restricted: false,
});

describe("ripples", () => {
  it("more bytes make more and brighter rings, none under the minimum", () => {
    expect(ringsPerSecond(DISK_MIN_BPS - 1)).toBe(0);
    expect(ringsPerSecond(DISK_MIN_BPS)).toBeCloseTo(0.5);
    expect(ringsPerSecond(500e6)).toBe(3);
    expect(ringStrength(DISK_MIN_BPS)).toBeCloseTo(0.3);
    expect(ringStrength(10e6)).toBeGreaterThan(ringStrength(1e6));
    expect(ringStrength(1e12)).toBe(1);
  });

  it("busy disks emit rings at their building; heavy writes shake only near the wave", () => {
    const r = new Ripples();
    const where = () => ({ x: 10, z: 0 });
    let t = 0;
    for (let i = 0; i < 60; i++) r.update((t += 1 / 60), 1 / 60, [proc(1, 0, HEAVY_WRITE_BPS * 2), proc(2, 1000, 0)], where);
    const used = [...Array(RIPPLES).keys()].filter((i) => r.data[i * 4 + 3] > 0);
    expect(used.length).toBeGreaterThanOrEqual(1);
    expect(used.every((i) => r.kind[i] === RippleKind.Write && r.data[i * 4] === 10)).toBe(true);
    expect(r.shaking).toBe(true);
    expect(r.shakeAt(500, 500)).toBe(0);
  });

  it("reuses the oldest slot when full", () => {
    const r = new Ripples();
    for (let i = 0; i < RIPPLES + 3; i++) {
      r.time = i * 0.01;
      r.emit(i, 0, 1, RippleKind.Birth);
    }
    const xs = [...Array(RIPPLES).keys()].map((i) => r.data[i * 4]);
    expect(xs).not.toContain(0);
    expect(xs).toContain(RIPPLES + 2);
  });
});
