// The city's climate from the machine's vitals (PLAN.md Part 2): battery is daylight, temperature
// is heat haze, memory pressure is water in the streets, a nearly full disk cracks the ground.
// `climateFrom` gives where each should head; `Climate` eases toward it every frame, slowly, so
// the sun sets and water creeps rather than jumps.

import type { MemoryPressure, Vitals } from "../../app/data/contracts";

export interface ClimateTarget {
  /** 1 = day, 0 = night (running low, not on the charger). Only in between while it changes:
   * halfway from cream paper to navy is a muddy grey, so the city never rests there. */
  daylight: number;
  /** 0..1 heat haze: from the CPU temperature, or from CPU load when there's no temperature. */
  heat: number;
  /** 0 dry, 0.5 puddles (warn), 1 flooding (critical). */
  flood: number;
  /** 0..1 how far cracks have spread: from 7% of the disk free down to 1%. */
  crack: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Night falls at this battery percent, where macOS says the battery is low. */
export const NIGHT_AT_PERCENT = 20;
/** CPU temperature where the haze starts, and where it's at its thickest. */
export const HAZE_FROM_C = 65;
export const HAZE_FULL_C = 95;
/** Share of the disk free where cracks start, and where they've spread everywhere. */
export const CRACK_FROM = 0.07;
export const CRACK_FULL = 0.01;

/**
 * @param busyCores total CPU in cores (sum of cpu_percent / 100), the haze's fallback
 * @param cores how many cores the Mac has
 */
export function climateFrom(v: Vitals | null, pressure: MemoryPressure, busyCores: number, cores: number): ClimateTarget {
  const daylight = v?.battery_percent != null && v.on_charger === false && v.battery_percent <= NIGHT_AT_PERCENT ? 0 : 1;

  const heat =
    v?.cpu_temp_c != null
      ? clamp01((v.cpu_temp_c - HAZE_FROM_C) / (HAZE_FULL_C - HAZE_FROM_C))
      : clamp01((busyCores / Math.max(1, cores) - 0.5) / 0.5);

  const flood = pressure === "critical" ? 1 : pressure === "warn" ? 0.5 : 0;

  let crack = 0;
  if (v && v.disk_free_bytes != null && v.disk_total_bytes)
    crack = clamp01((CRACK_FROM - v.disk_free_bytes / v.disk_total_bytes) / (CRACK_FROM - CRACK_FULL));

  return { daylight, heat, flood, crack };
}

/** Seconds each part takes to get most of the way to its target (nightfall is quick, so its
 * muddy middle passes in about two seconds). */
const EASE_S: ClimateTarget = { daylight: 2, heat: 3, flood: 4, crack: 8 };

/** Eased climate, read by the sky, ground, water and the heat effect every frame. */
export class Climate implements ClimateTarget {
  daylight = 1;
  heat = 0;
  flood = 0;
  crack = 0;
  private started = false;

  update(target: ClimateTarget, dt: number, quick = false) {
    for (const k of ["daylight", "heat", "flood", "crack"] as const) {
      // The first reading applies at once (no sunset on every launch); then ease.
      const a = !this.started ? 1 : 1 - Math.exp(-dt / (quick ? 0.3 : EASE_S[k]));
      this[k] += (target[k] - this[k]) * a;
    }
    this.started = true;
  }
}
