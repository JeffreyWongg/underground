// The city's climate from the machine's vitals (PLAN.md Part 2): battery is daylight, temperature
// is heat haze, memory pressure is water in the streets, a nearly full disk cracks the ground.
// `climateFrom` gives where each should head; `Climate` eases toward it every frame, slowly, so
// the sun sets and water creeps rather than jumps.

import type { MemoryPressure, Vitals } from "../app/contracts";

export interface ClimateTarget {
  /** 1 = full charge or on the charger (the city's usual look), 0 = night (battery nearly empty). */
  daylight: number;
  /** 0..1 heat haze: from the CPU temperature, or from CPU load when there's no temperature. */
  heat: number;
  /** 0 dry, 0.5 puddles (warn), 1 flooding (critical). */
  flood: number;
  /** 0..1 how far cracks have spread: from 7% of the disk free down to 1%. */
  crack: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Battery percent where the sun has fully set, and where it starts to set. */
export const NIGHT_AT_PERCENT = 10;
export const DUSK_FROM_PERCENT = 70;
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
  let daylight = 1;
  if (v && v.battery_percent != null && v.on_charger === false)
    daylight = clamp01((v.battery_percent - NIGHT_AT_PERCENT) / (DUSK_FROM_PERCENT - NIGHT_AT_PERCENT));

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

/** Seconds each part takes to get most of the way to its target (dawn is slow, haze quicker). */
const EASE_S: ClimateTarget = { daylight: 6, heat: 3, flood: 4, crack: 8 };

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
