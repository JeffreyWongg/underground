import { describe, expect, it } from "vitest";
import { Climate, climateFrom } from "./climate";
import type { Vitals } from "../../app/data/contracts";

const GB = 1024 ** 3;
const v = (over: Partial<Vitals>): Vitals => ({
  at_unix_ms: 0, cpu_cores: null, cpu_temp_c: null, gpu_temp_c: null, fan_rpm: null, cpu_power_w: null, gpu_power_w: null,
  memory_used_bytes: null, memory_total_bytes: null, memory_pressure: null, battery_percent: null, on_charger: null,
  disk_free_bytes: null, disk_total_bytes: null, ...over,
});

describe("climate", () => {
  it("is full daylight without a battery, on the charger, or with a full one; night when it's low", () => {
    expect(climateFrom(null, "normal", 0, 8).daylight).toBe(1);
    expect(climateFrom(v({ battery_percent: 20, on_charger: true }), "normal", 0, 8).daylight).toBe(1);
    expect(climateFrom(v({ battery_percent: 90, on_charger: false }), "normal", 0, 8).daylight).toBe(1);
    expect(climateFrom(v({ battery_percent: 5, on_charger: false }), "normal", 0, 8).daylight).toBe(0);
  });
  it("is always day or night, never a grey in between, at every battery level", () => {
    for (let p = 0; p <= 100; p++) {
      const d = climateFrom(v({ battery_percent: p, on_charger: false }), "normal", 0, 8).daylight;
      expect(d).toBe(p <= 20 ? 0 : 1);
    }
  });
  it("hazes with temperature, or with CPU load when there's none", () => {
    expect(climateFrom(v({ cpu_temp_c: 60 }), "normal", 8, 8).heat).toBe(0);
    expect(climateFrom(v({ cpu_temp_c: 80 }), "normal", 0, 8).heat).toBeCloseTo(0.5);
    expect(climateFrom(null, "normal", 2, 8).heat).toBe(0);
    expect(climateFrom(null, "normal", 8, 8).heat).toBe(1);
  });
  it("floods with memory pressure and cracks as the disk fills", () => {
    expect(climateFrom(null, "warn", 0, 8).flood).toBe(0.5);
    expect(climateFrom(null, "critical", 0, 8).flood).toBe(1);
    const disk = (free: number) => climateFrom(v({ disk_free_bytes: free * GB, disk_total_bytes: 100 * GB }), "normal", 0, 8).crack;
    expect(disk(20)).toBe(0);
    expect(disk(4)).toBeCloseTo(0.5);
    expect(disk(0.5)).toBe(1);
  });
  it("starts at the first reading, then eases", () => {
    const c = new Climate();
    c.update({ daylight: 0.2, heat: 0, flood: 1, crack: 0 }, 0.016);
    expect(c.daylight).toBeCloseTo(0.2);
    c.update({ daylight: 1, heat: 0, flood: 1, crack: 0 }, 1);
    expect(c.daylight).toBeGreaterThan(0.2);
    expect(c.daylight).toBeLessThan(0.6);
  });
});
