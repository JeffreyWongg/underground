import { describe, expect, it } from "vitest";
import type { Connections } from "../app/contracts";
import { carsFor, destKey, onRim, resample, route, Slots, SLOT_DEG, summarise, toAngle } from "./roadPlan";

describe("roads", () => {
  it("bearings point the right way in the scene (north is -z, east +x)", () => {
    const at = (b: number) => [Math.cos(toAngle(b)), Math.sin(toAngle(b))].map((v) => Math.round(v * 1000) / 1000);
    expect(at(0)).toEqual([0, -1]);
    expect(at(90)).toEqual([1, 0]);
    expect(at(180)).toEqual([0, 1]);
  });

  it("one city per organisation", () => {
    expect(destKey({ destination_id: "AS15169", org: "Google LLC" })).toBe(destKey({ destination_id: "AS396982", org: "Google LLC" }));
    expect(destKey({ destination_id: "AS14618", org: "Amazon.com, Inc." })).toBe("amazon com");
    expect(destKey({ destination_id: "CC:FR", org: null })).toBe("CC:FR");
  });

  it("slots fan out cities that share a bearing, and keep them put", () => {
    const s = new Slots();
    const a = s.assign("google", 259);
    const b = s.assign("amazon", 259);
    const c = s.assign("apple", 259);
    expect(new Set([a, b, c]).size).toBe(3);
    for (const k of [a, b, c]) expect(Math.abs(k * SLOT_DEG - 259)).toBeLessThanOrEqual(SLOT_DEG * 1.5);
    expect(s.assign("google", 10)).toBe(a); // already placed: stays
    s.release("amazon");
    expect(s.slotOf("amazon")).toBeUndefined();
    expect(s.assign("fastly", 259)).toBe(b); // the freed slot is reused
  });

  it("cars follow traffic on a log scale", () => {
    expect(carsFor(null)).toBe(3);
    expect(carsFor(0)).toBe(0);
    expect(carsFor(10_000)).toBeGreaterThan(carsFor(500));
    expect(carsFor(6e6)).toBeGreaterThan(carsFor(10_000));
    expect(carsFor(1e12)).toBe(36);
  });

  it("summarises connections into cities and one road per district and destination", () => {
    const c: Connections = {
      at_unix_ms: 0,
      destinations: [
        { destination_id: "AS15169", org: "Google LLC", country_code: "US", bearing_deg: 259 },
        { destination_id: "AS396982", org: "Google LLC", country_code: "US", bearing_deg: 259 },
        { destination_id: "local", org: null, country_code: null, bearing_deg: null },
        { destination_id: "AS1", org: "Tiny Co", country_code: "SG", bearing_deg: null },
      ],
      connections: [
        { pid: 1, destination_id: "AS15169", remote_ip: "192.0.2.1", remote_port: 443, protocol: "tcp", bytes_per_s: 1000 },
        { pid: 1, destination_id: "AS396982", remote_ip: "192.0.2.2", remote_port: 443, protocol: "tcp", bytes_per_s: 500 },
        { pid: 2, destination_id: "AS15169", remote_ip: "192.0.2.1", remote_port: 443, protocol: "udp", bytes_per_s: null },
        { pid: 3, destination_id: "local", remote_ip: "192.168.1.2", remote_port: 53, protocol: "udp", bytes_per_s: 10 },
        { pid: 3, destination_id: "AS1", remote_ip: "192.0.2.9", remote_port: 443, protocol: "tcp", bytes_per_s: 10 },
      ],
    };
    const { dests, roads } = summarise(c, (pid) => (pid === 1 ? "browser" : pid === 2 ? "dev" : undefined));
    expect([...dests.keys()]).toEqual(["google"]);
    expect(dests.get("google")).toMatchObject({ connections: 3, bytesPerS: 1500 });
    expect(roads.get("browser|google")?.bytesPerS).toBe(1500);
    expect(roads.get("dev|google")?.bytesPerS).toBeNull();
    expect(roads.size).toBe(2);
  });

  it("routes go round the die at right angles, never over it", () => {
    const die = { x0: -30, z0: -20, x1: 30, z1: 20 };
    const to = onRim(die, 34, toAngle(180));
    expect(to.side).toBe("s");
    expect(to.at[1]).toBeCloseTo(54, 5);
    for (const [from, side] of [[[0, -20], "n"], [[30, 5], "e"], [[-30, 5], "w"]] as const) {
      const pts = route([from[0], from[1]], side, to.at, to.side, die, 5);
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1];
        const [bx, bz] = pts[i];
        expect(Math.min(Math.abs(ax - bx), Math.abs(az - bz))).toBeLessThan(1e-9);
        const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
        expect(mx > die.x0 && mx < die.x1 && mz > die.z0 && mz < die.z1).toBe(false);
      }
      expect(pts.at(-1)).toEqual(to.at);
    }
  });

  it("resamples evenly", () => {
    const { pts, length } = resample([[0, 0], [10, 0], [10, 5]], 1);
    expect(length).toBe(15);
    expect(pts.length).toBe(16);
    expect(pts[12]).toEqual([10, 2]);
  });
});
