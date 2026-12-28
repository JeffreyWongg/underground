import { describe, expect, it } from "vitest";
import { BUSIEST, Busiest } from "./busiest";
import type { ProcessRecord } from "./contracts";

const procs = (cpu: Record<number, number>) => new Map(Object.entries(cpu).map(([pid, c]) => [Number(pid), { pid: Number(pid), cpu_percent: c } as ProcessRecord]));

describe("the busiest list", () => {
  it("lists the busiest first, and leaves out idle ones", () => {
    const b = new Busiest();
    b.update(procs({ 1: 5, 2: 80, 3: 0.2, 4: 20, 5: 3, 6: 9, 7: 2 }), 1);
    expect(b.list.map((x) => x.pid)).toEqual([2, 4, 6, 1, 5]);
    expect(b.list).toHaveLength(BUSIEST);
  });
  it("doesn't reshuffle over small differences, but does over real ones", () => {
    const b = new Busiest();
    b.update(procs({ 1: 50, 2: 48 }), 1);
    for (let i = 0; i < 20; i++) b.update(procs({ 1: 48, 2: 52 }), 1);
    expect(b.list.map((x) => x.pid)).toEqual([1, 2]);
    for (let i = 0; i < 20; i++) b.update(procs({ 1: 20, 2: 90 }), 1);
    expect(b.list.map((x) => x.pid)).toEqual([2, 1]);
  });
  it("drops a process that quits", () => {
    const b = new Busiest();
    b.update(procs({ 1: 50, 2: 48 }), 1);
    b.update(procs({ 2: 48 }), 1);
    expect(b.list.map((x) => x.pid)).toEqual([2]);
  });
});
