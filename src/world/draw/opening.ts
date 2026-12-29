// The opening: an ordinary green motherboard seen from above. A pen sweeps over it from corner to
// corner, turns it into the drawing, and its flat chips rise into the city. Nothing is swapped: the
// chips are the processes and parts themselves lying flat, and the traces are the cables.

import * as THREE from "three";
import { ink } from "./ink";

/** The plain motherboard is held this long, so it's recognised before it changes. */
export const HOLD_S = 1.5;
/** How long the pen takes to cross. */
export const SWEEP_S = 3.6;
/** The notes and labels come in here. */
export const WORDS_S = HOLD_S + SWEEP_S + 0.5;
export const END_S = WORDS_S + 0.9;
/** How flat a tall thing starts, as a share of its height. */
const FLAT = 0.12;

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export class Opening {
  t = END_S;
  private camera: THREE.Camera | null = null;
  private v = new THREE.Vector3();

  begin(skip: boolean) {
    this.t = skip ? END_S : 0;
    this.share();
  }

  /** Straight to the finished drawing. */
  skip() {
    this.t = Math.max(this.t, END_S);
    this.share();
  }

  get done() {
    return this.t >= END_S;
  }

  /** Call every frame once the city is laid out. */
  advance(dt: number, camera: THREE.Camera) {
    this.camera = camera;
    if (this.done) return;
    this.t = Math.min(END_S, this.t + dt);
    this.share();
  }

  /** Where the pen is: 0 at the window's top left corner, 1 at the bottom right. */
  get pen() {
    return this.done ? 9 : -0.15 + 1.3 * smooth((this.t - HOLD_S) / SWEEP_S);
  }

  /** 0..1: how far the camera has tipped down from above. */
  get tilt() {
    return smooth((this.t - HOLD_S) / (END_S - HOLD_S));
  }

  /** 0..1: how far the thing standing at x, z has risen. */
  risen(x: number, z: number): number {
    if (this.done) return 1;
    if (!this.camera) return 0;
    this.v.set(x, 0, z).project(this.camera);
    const at = ((this.v.x + 1) / 2 + (1 - this.v.y) / 2) / 2;
    return smooth((this.pen - at - 0.04) / 0.2);
  }

  /** The same, as a share of full height: never quite nothing. */
  height(x: number, z: number): number {
    return FLAT + (1 - FLAT) * this.risen(x, z);
  }

  private share() {
    ink.uPen.value = this.pen;
  }
}

export const opening = new Opening();
