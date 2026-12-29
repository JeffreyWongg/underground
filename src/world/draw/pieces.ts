// A pool of inked boxes drawn in one call: the computer's parts, cables and parcels. Each piece has
// its own size, turn, hue, load and (optionally) windows, set every frame.

import * as THREE from "three";
import { inkMaterial, tone } from "./ink";
import { theme } from "./theme";

export class Pieces {
  readonly mesh: THREE.InstancedMesh;
  private hue: THREE.InstancedBufferAttribute;
  private load: THREE.InstancedBufferAttribute;
  /** Presses what's added next flat (the opening): 1 is full height. */
  squash = 1;
  private n = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(max: number, geometry: THREE.BufferGeometry = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wash = 1.6, real?: string) {
    this.hue = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.load = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("aHue", this.hue);
    geometry.setAttribute("aLoad", this.load);
    this.mesh = new THREE.InstancedMesh(geometry, inkMaterial(tone(theme.ink), { kind: "piece", wash, real }), max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  begin() {
    this.n = 0;
    this.squash = 1;
  }

  /** x, z: middle of the base; y: its bottom. Returns the piece's index. */
  add(x: number, y: number, z: number, w: number, h: number, d: number, hue: { value: THREE.Color }, load = 0, windows = false, turn = 0): number {
    const i = this.n;
    if (i >= this.mesh.instanceMatrix.count) return -1;
    this.q.setFromAxisAngle(this.up, turn);
    this.m.compose(this.p.set(x, y * this.squash, z), this.q, this.s.set(w, Math.max(h * this.squash, 1e-3), d));
    this.mesh.setMatrixAt(i, this.m);
    this.hue.setXYZ(i, hue.value.r, hue.value.g, hue.value.b);
    this.load.setXY(i, load, windows ? 1 : 0);
    this.n++;
    return i;
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.hue.needsUpdate = true;
    this.load.needsUpdate = true;
    this.mesh.boundingSphere = null; // recomputed when the pointer asks
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
