// What's written on the timeline, worked out from times alone.

import type { CityEvent } from "../app/data/contracts";

const HOUR = 3_600_000;
const MIN = 60_000;
const STEPS = [MIN, 5 * MIN, 15 * MIN, HOUR, 3 * HOUR, 6 * HOUR];
/** Room for one label. */
const LABEL_PX = 56;

/** "3:12 PM", with the day in front when it isn't the day the timeline ends on. */
export function clockLabel(t: number, end: number): string {
  const d = new Date(t);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(end).toDateString() ? time : `${d.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}

/** Round clock times to write under the ruler, as many as fit. */
export function hourMarks(from: number, to: number, px: number): Array<{ at: number; label: string }> {
  const step = STEPS.find((s) => ((to - from) / s) * LABEL_PX <= px) ?? 12 * HOUR;
  // Counted from local midnight, so they land on the hours people read off a clock.
  const midnight = new Date(from).setHours(0, 0, 0, 0);
  const out = [];
  for (let at = midnight + Math.ceil((from - midnight) / step) * step; at <= to; at += step) {
    // Keep clear of the ends, where a label would stick out.
    const x = ((at - from) / (to - from)) * px;
    if (x < 14 || x > px - 14) continue;
    const label = new Date(at).toLocaleTimeString("en-US", step < HOUR ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
    out.push({ at, label: step < HOUR ? label.replace(/ [AP]M/, "") : label.toLowerCase() });
  }
  return out;
}

const WORTH_A_MARK = new Set(["crash", "build_started", "spike", "disk_low", "container_up"]);

/** The events worth a mark on the ruler. */
export const notable = (events: CityEvent[]) =>
  events.filter((e) => WORTH_A_MARK.has(e.type) || (e.type === "memory_pressure_changed" && e.level !== "normal"));

/** Why there's nothing at a time, or null when there is. */
export function gapText(t: number, saved: Array<[number, number]>): string | null {
  return saved.some(([a, b]) => t >= a && t <= b) ? null : "nothing saved: asleep, or the app was closed";
}
