import { beforeEach, describe, expect, it, vi } from "vitest";
import { CityStore } from "./cityStore";
import type { CityEvent, HistoryFrame, ProcessRecord, Vitals } from "./contracts";

const proc = (pid: number, extra: Partial<ProcessRecord> = {}): ProcessRecord => ({
  pid, ppid: 1, name: `p${pid}`, exe_path: "/usr/bin/x", kind: "app", district: "dev", group_id: pid,
  terminal_id: null, container_id: null, cpu_percent: 1, memory_bytes: 1000, threads: 1,
  disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 0, started_at_unix_s: 0, restricted: false, ...extra,
});
const S = 1000;
const frame = (at: number, processes: ProcessRecord[]): HistoryFrame => ({
  at_unix_ms: at, processes, vitals: { memory_pressure: "warn", battery_percent: 40 } as Vitals,
  connections: { at_unix_ms: at, destinations: [], connections: [] },
});
const ev = (id: string, at: number, type: string, more: object = {}): CityEvent => ({ event_id: id, at_unix_ms: at, type, ...more });

const EVENTS = [
  ev("b1", 100 * S, "build_started", { pid: 5, tool: "cargo" }),
  ev("u1", 110 * S, "container_up", { container_id: "c", container_name: "db", image: "x" }),
  ev("b2", 160 * S, "build_finished", { pid: 5, tool: "cargo", duration_s: 60, exit_status: 1 }),
  ev("c1", 200 * S, "crash", { pid: 6, process_name: "Notes", report_path: "/r" }),
  ev("s1", 210 * S, "spike", { pid: 7, metric: "cpu", value: 99, sustained_s: 10 }),
  ev("d1", 300 * S, "container_down", { container_id: "c", container_name: "db", image: "x" }),
];

describe("showing the past", () => {
  let page = 5000;
  beforeEach(() => {
    page = 5000;
    vi.spyOn(performance, "now").mockImplementation(() => page * S);
  });
  const live = () => {
    const s = new CityStore();
    s.applySnapshot({ tick: 3, at_unix_ms: 900 * S, processes: [proc(1), proc(2)] });
    return s;
  };

  it("shows who was there and keeps the present out", () => {
    const s = live();
    s.showMoment(frame(120 * S, [proc(2), proc(5)]), EVENTS);
    expect(s.applyDelta({ tick: 9, at_unix_ms: 1, spawned: [proc(50)], exited: [2], updated: [] })).toBe(true);
    s.applyVitals({ memory_pressure: "critical" } as Vitals);
    s.applyCityEvent(ev("x", 901 * S, "crash", { process_name: "Mail" }));
    expect([...s.processes.keys()]).toEqual([2, 5]);
    expect([s.memoryPressure, s.nowMs(), s.crashes.size]).toEqual(["warn", 120 * S, 0]);
  });

  it("works out what was going on from the events", () => {
    const s = live();
    s.showMoment(frame(120 * S, [proc(5)]), EVENTS);
    expect(s.builds.get(5)).toMatchObject({ tool: "cargo", finishedAt: null, startedAt: page - 20 });
    expect(s.containers.get("c")).toMatchObject({ name: "db", downAt: null });
    s.showMoment(frame(215 * S, [proc(7, { cpu_percent: 99 })]), EVENTS);
    expect(s.builds.get(5)).toMatchObject({ finishedAt: page, exitStatus: 1 });
    expect(s.crashes.get("c1")!.at).toBe(page - 15);
    expect([...s.spikes.keys()]).toEqual([7]);
    s.showMoment(frame(800 * S, [proc(7)]), EVENTS);
    expect([s.crashes.size, s.spikes.size, s.containers.get("c")!.downAt]).toEqual([0, 0, page]);
  });

  it("a build whose end was never saved goes with its process", () => {
    const s = live();
    s.showMoment(frame(150 * S, [proc(1)]), EVENTS);
    expect(s.builds.size).toBe(0);
  });

  it("while playing, a crash between two moments is seen happening", () => {
    const s = live();
    s.showMoment(frame(150 * S, [proc(6)]), EVENTS);
    s.showMoment(frame(600 * S, [proc(1)]), EVENTS, 150 * S);
    expect(s.crashes.get("c1")!.at).toBe(page);
  });

  it("says what had just happened, as old as it was then", () => {
    const s = live();
    s.showMoment(frame(220 * S, [proc(1)]), EVENTS);
    page += 60; // looked at for a minute
    const age = s.log.lines.map((l) => [l.text, Math.round(s.log.now() - l.at)]);
    expect(age.slice(0, 2)).toEqual([["Something is working hard", 10], ["Notes crashed", 20]]);
  });

  it("comes back to now, and asks for a fresh snapshot by not knowing the tick", () => {
    const s = live();
    s.log.started(proc(2));
    s.showMoment(frame(120 * S, [proc(5)]), EVENTS);
    s.backToNow([ev("b9", Date.now() - 5 * S, "build_started", { pid: 2, tool: "npm" })]);
    expect([...s.processes.keys()]).toEqual([1, 2]);
    expect([s.pastAt, s.lastTick, s.log.lines[0].text]).toEqual([null, -1, "p2 opened"]);
    s.applySnapshot({ tick: 80, at_unix_ms: Date.now(), processes: [proc(2)] });
    expect(s.builds.get(2)).toMatchObject({ tool: "npm", finishedAt: null });
  });
});
