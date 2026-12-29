import { describe, expect, it } from "vitest";
import { CityStore } from "./cityStore";
import type { ProcessRecord } from "./contracts";

const proc = (pid: number, extra: Partial<ProcessRecord> = {}): ProcessRecord => ({
  pid, ppid: 1, name: `p${pid}`, exe_path: "/usr/bin/x", kind: "system", district: "system", group_id: pid,
  terminal_id: null, container_id: null, cpu_percent: 1, memory_bytes: 1000, threads: 1,
  disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 0, started_at_unix_s: 0, restricted: false, ...extra,
});

describe("CityStore", () => {
  it("applies a snapshot then a delta", () => {
    const s = new CityStore();
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [proc(1), proc(2)] });
    const ok = s.applyDelta({ tick: 1, at_unix_ms: 1, spawned: [proc(3)], exited: [1], updated: [{ pid: 2, cpu_percent: 50 }] });
    expect(ok).toBe(true);
    expect([...s.processes.keys()].sort()).toEqual([2, 3]);
    expect(s.processes.get(2)!.cpu_percent).toBe(50);
    expect(s.processes.get(2)!.memory_bytes).toBe(1000);
  });

  it("shows every fired watch, but only the newest of the city's own notices", () => {
    const s = new CityStore();
    const n = (notice_id: string, source: "event" | "watch") =>
      s.applyNotice({ notice_id, at_unix_ms: 7, source, watch_id: source === "watch" ? "w1" : null, text: "", focus: null, severity: "info" });
    n("a", "event");
    n("b", "watch");
    n("c", "event");
    n("d", "watch");
    expect([1, 2, 3, 4].map(() => s.takeNotice(false)?.notice_id)).toEqual(["b", "d", "c", undefined]);
    n("e", "event");
    n("f", "watch");
    expect([1, 2].map(() => s.takeNotice(true)?.notice_id)).toEqual(["f", undefined]);
    expect(s.watchFiredAt.get("w1")).toBe(7);
  });

  it("keeps the newest notice, across a resync", () => {
    const s = new CityStore();
    const n = { notice_id: "n1", at_unix_ms: 0, source: "event", watch_id: null, text: "Notes crashed.", focus: null, severity: "warn" } as const;
    s.applyNotice(n);
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [] });
    expect(s.notice).toBe(n);
  });

  it("reports a tick gap", () => {
    const s = new CityStore();
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [] });
    expect(s.applyDelta({ tick: 2, at_unix_ms: 1, spawned: [], exited: [], updated: [] })).toBe(false);
  });

  it("tracks memory pressure and ignores unknown events", () => {
    const s = new CityStore();
    s.applyCityEvent({ event_id: "e1", at_unix_ms: 0, type: "memory_pressure_changed", level: "warn" });
    s.applyCityEvent({ event_id: "e2", at_unix_ms: 0, type: "something_new" });
    expect(s.memoryPressure).toBe("warn");
  });

  it("keeps the latest vitals and takes memory pressure from them when present", () => {
    const s = new CityStore();
    const v = { at_unix_ms: 1, cpu_cores: [{ kind: "efficiency" as const, percent: 10 }], cpu_temp_c: null, gpu_temp_c: null, fan_rpm: null,
      cpu_power_w: null, gpu_power_w: null, memory_used_bytes: null, memory_total_bytes: 16, memory_pressure: null,
      battery_percent: null, on_charger: null, disk_free_bytes: null, disk_total_bytes: null };
    s.applyVitals(v);
    expect(s.vitals?.cpu_cores?.[0].percent).toBe(10);
    expect(s.memoryPressure).toBe("normal");
    s.applyVitals({ ...v, memory_pressure: "critical" });
    expect(s.memoryPressure).toBe("critical");
  });

  it("tracks builds from build_started and build_finished, and forgets them on a snapshot", () => {
    const s = new CityStore();
    s.applyCityEvent({ event_id: "b1", at_unix_ms: 0, type: "build_started", pid: 20, tool: "cargo", group_id: 5, terminal_id: null });
    expect(s.builds.get(20)?.finishedAt).toBeNull();
    s.applyCityEvent({ event_id: "b2", at_unix_ms: 0, type: "build_finished", pid: 20, tool: "cargo", duration_s: 12.5, exit_status: null });
    expect(s.builds.get(20)?.durationS).toBe(12.5);
    expect(s.builds.get(20)?.exitStatus).toBeNull();
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [] });
    expect(s.builds.size).toBe(0);
  });

  it("keeps crashes, matched or not, and forgets them on a snapshot", () => {
    const s = new CityStore();
    s.applyCityEvent({ event_id: "c1", at_unix_ms: 0, type: "crash", process_name: "Mail", pid: 30, report_path: "/r/Mail.ips" });
    s.applyCityEvent({ event_id: "c2", at_unix_ms: 0, type: "crash", process_name: "ghost", pid: null, report_path: "/r/ghost.ips" });
    expect(s.crashes.get("c1")?.pid).toBe(30);
    expect(s.crashes.get("c1")?.processName).toBe("Mail");
    expect(s.crashes.get("c2")?.pid).toBeNull();
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [] });
    expect(s.crashes.size).toBe(0);
  });
  it("keeps a spike until its process falls under the low mark or exits", () => {
    const s = new CityStore();
    s.applySnapshot({ tick: 0, at_unix_ms: 0, processes: [proc(1, { cpu_percent: 150 }), proc(2, { cpu_percent: 120 })] });
    s.applyCityEvent({ event_id: "s1", at_unix_ms: 0, type: "spike", pid: 1, metric: "cpu", value: 150, sustained_s: 10 });
    s.applyCityEvent({ event_id: "s2", at_unix_ms: 0, type: "spike", pid: 2, metric: "cpu", value: 120, sustained_s: 10 });
    s.applyCityEvent({ event_id: "s3", at_unix_ms: 0, type: "spike", pid: 3, metric: "disk", value: 1, sustained_s: 10 });
    expect([...s.spikes.keys()]).toEqual([1, 2]);
    s.applyDelta({ tick: 1, at_unix_ms: 1, spawned: [], exited: [], updated: [{ pid: 1, cpu_percent: 70 }] });
    expect(s.spikes.has(1)).toBe(true); // still over the low mark
    s.applyDelta({ tick: 2, at_unix_ms: 2, spawned: [], exited: [2], updated: [{ pid: 1, cpu_percent: 20 }] });
    expect(s.spikes.size).toBe(0);
  });
});

describe("containers", () => {
  it("come up, go down, ignore repeats and reset on a snapshot", () => {
    const s = new CityStore();
    const ev = (type: string, id: string, n: number) => ({ event_id: `d${n}`, at_unix_ms: n, type, container_id: id, container_name: "db", image: "postgres" });
    s.applyCityEvent(ev("container_up", "a", 1));
    s.applyCityEvent(ev("container_up", "a", 2));
    expect(s.containers.size).toBe(1);
    const upAt = s.containers.get("a")!.upAt;
    s.applyCityEvent(ev("container_down", "a", 3));
    expect(s.containers.get("a")!.downAt).not.toBeNull();
    expect(s.containers.get("a")!.upAt).toBe(upAt);
    s.applyCityEvent(ev("container_up", "a", 4));
    expect(s.containers.get("a")!.downAt).toBeNull(); // started again: a fresh compound
    s.applySnapshot({ tick: 0, at_unix_ms: 5, processes: [] });
    expect(s.containers.size).toBe(0);
  });
});
