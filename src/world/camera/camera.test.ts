import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CameraDirector, FLY_S, flyPoint, framing, HOLD_S, type FocusTarget, type Site } from "./camera";

const sites: Record<string, Site> = {
  "building:1": { x: 10, z: 0, height: 4, size: 1.2 },
  "district:dev": { x: -20, z: 5, height: 0, size: 12 },
};
const locate = (t: FocusTarget) => sites[`${t.target}:${t.id}`] ?? null;

function run(d: CameraDirector, seconds: number, pos: THREE.Vector3, target: THREE.Vector3) {
  for (let s = 0; s < seconds; s += 1 / 60) {
    const r = d.update(1 / 60, pos, target);
    if (r) {
      pos.copy(r.position);
      target.copy(r.target);
    }
  }
}

describe("camera fly-to", () => {
  it("frames a site from the side the camera is already on, a little above", () => {
    const f = framing(sites["building:1"], new THREE.Vector3(10, 30, 50));
    expect(f.target.x).toBe(10);
    expect(f.position.z).toBeGreaterThan(0); // stays on the +z side
    expect(f.position.y).toBeGreaterThan(f.target.y);
    expect(Math.abs(f.position.x - 10)).toBeLessThan(0.01);
  });

  it("the flight starts and ends where it should, and lifts in between", () => {
    const a = new THREE.Vector3(0, 10, 0);
    const b = new THREE.Vector3(50, 10, 0);
    expect(flyPoint(a, b, 0).distanceTo(a)).toBeLessThan(1e-6);
    expect(flyPoint(a, b, 1).distanceTo(b)).toBeLessThan(1e-6);
    expect(flyPoint(a, b, 0.5).y).toBeGreaterThan(10);
  });

  it("a tour visits each stop, holds, then stops at the last one", () => {
    const d = new CameraDirector(locate);
    const pos = new THREE.Vector3(0, 40, 60);
    const target = new THREE.Vector3();
    d.fly([{ target: "building", id: 1 }, { target: "district", id: "dev" }]);
    run(d, FLY_S + 0.1, pos, target);
    expect(target.distanceTo(new THREE.Vector3(10, 1.8, 0))).toBeLessThan(0.05); // at the building
    expect(d.current?.target).toBe("building");
    run(d, HOLD_S + FLY_S + 0.2, pos, target);
    expect(target.x).toBeCloseTo(-20, 1); // then the district
    expect(d.active).toBe(false);
    expect(d.shown?.id).toBe("dev"); // still showing the last stop
    d.cancel();
    expect(d.shown).toBeNull();
  });

  it("skips stops it can't find, and does nothing when none can be found", () => {
    const d = new CameraDirector(locate);
    d.fly([{ target: "building", id: 999 }, { target: "building", id: 1 }]);
    const pos = new THREE.Vector3(0, 40, 60);
    const target = new THREE.Vector3();
    run(d, FLY_S + 0.1, pos, target);
    expect(target.x).toBeCloseTo(10, 1);
    const e = new CameraDirector(locate);
    e.fly([{ target: "destination", id: "AS1" }]);
    expect(e.update(1 / 60, pos, target)).toBeNull();
    expect(e.active).toBe(false);
  });

  it("can be cancelled (the user grabbed the camera)", () => {
    const d = new CameraDirector(locate);
    d.fly([{ target: "building", id: 1 }]);
    d.cancel();
    expect(d.update(1 / 60, new THREE.Vector3(), new THREE.Vector3())).toBeNull();
  });
});
