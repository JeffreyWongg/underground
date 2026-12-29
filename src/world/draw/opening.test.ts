import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { END_S, HOLD_S, Opening, SWEEP_S } from "./opening";
import { ink } from "./ink";

const above = () => {
  const c = new THREE.PerspectiveCamera(24, 1.6, 1, 500);
  c.position.set(0, 150, 1);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
};

describe("the opening", () => {
  it("holds the flat motherboard, then raises it from corner to corner", () => {
    const o = new Opening();
    const cam = above();
    o.begin(false);
    o.advance(HOLD_S - 0.1, cam);
    expect([o.risen(-30, -20), o.risen(30, 20)]).toEqual([0, 0]);
    expect(o.height(0, 0)).toBeCloseTo(0.12);
    o.advance(0.1 + SWEEP_S / 2, cam);
    expect(o.risen(-30, -20)).toBeGreaterThan(o.risen(30, 20));
    o.advance(20, cam);
    expect([o.done, o.risen(-30, -20), o.risen(30, 20), o.tilt]).toEqual([true, 1, 1, 1]);
  });

  it("can be skipped, and doesn't play with Reduce Motion", () => {
    const o = new Opening();
    o.begin(false);
    expect(ink.uPen.value).toBeLessThan(0);
    o.skip();
    expect([o.t, o.height(5, 5)]).toEqual([END_S, 1]);
    expect(ink.uPen.value).toBeGreaterThan(1.2);
    o.begin(true);
    expect(o.done).toBe(true);
  });
});
