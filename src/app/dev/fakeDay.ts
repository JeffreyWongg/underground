// A made-up day of history for a plain browser: the sample city, asleep from 1 to 7 at night,
// busier in the afternoon, with a build, a crash and a memory squeeze. Same day every time.

import type { CityEvent, HistoryFrame, ProcessRecord, Snapshot, Vitals } from "../data/contracts";
import type { HistorySource } from "../data/rewind";

const H = 3_600_000;
const GB = 1024 ** 3;
const CARGO = 900_001;
const NOTES = 900_002;

/** 0..1, different for each process and hour. */
const wobble = (pid: number, h: number) => (Math.sin(pid * 12.9898 + Math.floor(h) * 78.233) + 1) / 2;

export async function fakeDay(big = false, end = Date.now()): Promise<HistorySource> {
  const city = ((big ? await import("../../world/fixtures/snapshot-large.json") : await import("../../world/fixtures/snapshot-small.json")).default as unknown as Snapshot).processes;
  const from = end - 24 * H;
  const midnight = new Date(end).setHours(0, 0, 0, 0);
  // Before 1 and after 7, last night and (when it's early) the night before.
  const awake: Array<[number, number]> = [[midnight - 17 * H, midnight + H], [midnight + 7 * H, midnight + 25 * H]];
  const saved = awake.map(([a, b]): [number, number] => [Math.max(a, from), Math.min(b, end)]).filter(([a, b]) => b - a > 60_000);
  const at = (share: number) => {
    const s = saved[saved.length - 1];
    return Math.round(s[0] + (s[1] - s[0]) * share);
  };
  const build = [at(0.35), at(0.42)];
  const crash = at(0.6);
  const squeeze = [at(0.75), at(0.85)];
  const app = city.find((p) => p.district === "dev")!;
  const extra = (pid: number, name: string, more: Partial<ProcessRecord>): ProcessRecord => ({ ...app, pid, ppid: 1, group_id: pid, name, terminal_id: null, container_id: null, ...more });
  const events: CityEvent[] = [
    { event_id: "d1", at_unix_ms: build[0], type: "build_started", pid: CARGO, tool: "cargo" },
    { event_id: "d2", at_unix_ms: build[1], type: "build_finished", pid: CARGO, tool: "cargo", duration_s: (build[1] - build[0]) / 1000, exit_status: null },
    { event_id: "d3", at_unix_ms: crash, type: "crash", pid: NOTES, process_name: "Notes", report_path: "" },
    { event_id: "d4", at_unix_ms: squeeze[0], type: "memory_pressure_changed", level: "warn" },
    { event_id: "d5", at_unix_ms: squeeze[1], type: "memory_pressure_changed", level: "normal" },
  ];
  const inside = (t: number, [a, b]: number[]) => t >= a && t < b;

  const frame = (t: number): HistoryFrame => {
    const h = (t - midnight) / H;
    const busy = 0.35 + 0.65 * Math.max(0, Math.sin(((h - 7) / 14) * Math.PI));
    const tight = inside(t, squeeze);
    const processes = city
      .filter((p) => p.group_id === p.pid || p.district === "system" || wobble(p.pid, h) < busy)
      .map((p) => ({ ...p, cpu_percent: p.cpu_percent == null ? null : p.cpu_percent * busy * (0.4 + wobble(p.pid + 1, h)), memory_bytes: p.memory_bytes == null ? null : p.memory_bytes * (tight && p.district === "browser" ? 3 : 0.6 + 0.6 * wobble(p.pid, h)) }));
    if (inside(t, build)) processes.push(extra(CARGO, "cargo", { cpu_percent: 260, memory_bytes: GB }));
    if (t < crash) processes.push(extra(NOTES, "Notes", { cpu_percent: 2, memory_bytes: 0.4 * GB }));
    const vitals = {
      at_unix_ms: t, cpu_cores: null, cpu_temp_c: 45 + 30 * busy, gpu_temp_c: null, fan_rpm: null, cpu_power_w: 1 + 8 * busy, gpu_power_w: null,
      memory_used_bytes: (tight ? 15 : 8 + 4 * busy) * GB, memory_total_bytes: 16 * GB, memory_pressure: tight ? "warn" : "normal",
      battery_percent: Math.round(100 - 88 * Math.min(1, Math.max(0, (h - 9) / 12))), on_charger: h < 9, disk_free_bytes: 60 * GB, disk_total_bytes: 460 * GB,
    } satisfies Vitals;
    return { at_unix_ms: Math.round(t), processes, vitals, connections: { at_unix_ms: t, destinations: [], connections: [] } };
  };
  const has = (t: number) => saved.some((s) => t >= s[0] && t <= s[1]);
  const near = (t: number) => (has(t) ? t : saved.flat().reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)));
  let wiped = false;
  return {
    wipe: async () => void (wiped = true),
    range: async () => wiped ? { from_unix_ms: null, to_unix_ms: null, saved: [], events: [] } : ({ from_unix_ms: saved[0][0], to_unix_ms: saved[saved.length - 1][1], saved, events }),
    frame: async (t) => frame(near(t)),
    frames: async (a, b, max) => Array.from({ length: max }, (_, i) => a + ((b - a) * i) / Math.max(1, max - 1)).filter(has).map(frame),
  };
}
