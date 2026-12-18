// Turns the store's processes into instanced buildings. No React here: `sync` runs when the
// store changes, `frame` runs every frame and eases everything straight into typed arrays.

import * as THREE from "three";
import type { CityStore } from "../app/cityStore";
import { DISTRICTS, type District, type ProcessRecord } from "../app/contracts";
import { CityLayout, LOT, countsOf, placementOrder } from "./layout";
import { STYLES, glowFor, heightFor } from "./styles";
import { createBuildingMaterial } from "./buildingMaterial";

export const CAPACITY = 2048; // per district

interface Slot {
  pid: number;
  district: District;
  index: number;
  x: number;
  z: number;
  fw: number;
  fd: number;
  height: number; // eased
  targetHeight: number;
  glow: number; // eased
  targetGlow: number;
  appear: number; // 0..1 eased: births rise, deaths sink
  targetAppear: number;
  delay: number; // seconds before rising (staggered first load)
}

class DistrictMesh {
  readonly mesh: THREE.InstancedMesh;
  readonly glow: Float32Array;
  readonly seed: Float32Array;
  readonly dim: Float32Array;
  readonly slots: Array<Slot | null> = [];
  private free: number[] = [];

  readonly material = createBuildingMaterial();

  constructor(readonly district: District) {
    const geom = STYLES[district].geometry();
    this.glow = new Float32Array(CAPACITY);
    this.seed = new Float32Array(CAPACITY);
    this.dim = new Float32Array(CAPACITY);
    geom.setAttribute("aGlow", new THREE.InstancedBufferAttribute(this.glow, 1).setUsage(THREE.DynamicDrawUsage));
    geom.setAttribute("aSeed", new THREE.InstancedBufferAttribute(this.seed, 1));
    geom.setAttribute("aDim", new THREE.InstancedBufferAttribute(this.dim, 1));
    this.mesh = new THREE.InstancedMesh(geom, this.material, CAPACITY);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.userData.district = district;
    // All slots start invisible (zero scale).
    this.mesh.instanceMatrix.array.fill(0);
  }

  alloc(): number {
    if (this.free.length) return this.free.pop()!;
    const i = this.mesh.count;
    if (i >= CAPACITY) throw new Error(`more than ${CAPACITY} buildings in ${this.district}`);
    this.mesh.count = i + 1;
    return i;
  }

  release(i: number) {
    this.slots[i] = null;
    const m = this.mesh.instanceMatrix.array as Float32Array;
    m.fill(0, i * 16, i * 16 + 16);
    this.free.push(i);
  }
}

export interface HoverInfo {
  pid: number;
  district: District;
}

export class CityRenderer {
  readonly group = new THREE.Group();
  /** Replaced once, at the first snapshot, by a layout sized to the city. */
  layout = new CityLayout();
  private meshes = new Map<District, DistrictMesh>();
  private byPid = new Map<number, Slot>();
  private seenVersion = -1;
  private firstLoad = true;
  private reduceMotion: boolean;

  constructor(private store: CityStore, opts: { reduceMotion?: boolean } = {}) {
    this.reduceMotion = !!opts.reduceMotion;
    for (const d of DISTRICTS) {
      const dm = new DistrictMesh(d);
      this.meshes.set(d, dm);
      this.group.add(dm.mesh);
    }
  }

  /** True once the first snapshot has been laid out. */
  get ready() {
    return !this.firstLoad;
  }

  /** Current height of a district's tallest building (for its sign). */
  maxHeight(d: District): number {
    let h = 0;
    for (const s of this.meshes.get(d)!.slots) if (s) h = Math.max(h, s.height * s.appear);
    return h;
  }

  /** Which process a raycast hit belongs to. */
  pidAt(mesh: THREE.Object3D, instanceId: number): HoverInfo | null {
    const dm = this.meshes.get(mesh.userData.district as District);
    const slot = dm?.slots[instanceId];
    return slot && slot.targetAppear > 0 ? { pid: slot.pid, district: slot.district } : null;
  }

  /** World position of a building's roof, for labels and (later) the camera. */
  roofOf(pid: number): THREE.Vector3 | null {
    const s = this.byPid.get(pid);
    return s ? new THREE.Vector3(s.x, s.height * s.appear, s.z) : null;
  }

  setHover(pid: number | null) {
    const s = pid == null ? null : this.byPid.get(pid);
    for (const dm of this.meshes.values()) dm.material.uniforms.uHover.value = s && s.district === dm.district ? s.index : -1;
  }

  /** Re-reads the store if it changed. Cheap when nothing changed. */
  sync() {
    if (this.store.version === this.seenVersion) return;
    this.seenVersion = this.store.version;
    const procs = this.store.processes;

    // Exits: sink and fade, freed in `frame` once gone.
    for (const [pid, slot] of this.byPid) if (!procs.has(pid)) slot.targetAppear = 0;

    if (this.firstLoad && procs.size > 0) this.layout = new CityLayout(countsOf(procs.values()));

    // Births, in a stable order.
    const fresh: ProcessRecord[] = [];
    for (const p of procs.values()) {
      const s = this.byPid.get(p.pid);
      if (!s) fresh.push(p);
      else if (s.targetAppear === 0) {
        // Same pid came back (fixture loop): revive in place.
        s.targetAppear = 1;
      }
    }
    for (const p of placementOrder(fresh)) this.spawn(p);
    if (procs.size > 0) this.firstLoad = false;

    // Targets for everyone alive.
    for (const p of procs.values()) {
      const s = this.byPid.get(p.pid)!;
      s.targetHeight = heightFor(p.memory_bytes) * STYLES[p.district].heightScale;
      s.targetGlow = glowFor(p.cpu_percent);
    }
  }

  private spawn(p: ProcessRecord) {
    const lot = this.layout.place(p);
    const dm = this.meshes.get(p.district)!;
    const index = dm.alloc();
    const style = STYLES[p.district];
    const isRoot = p.group_id === p.pid;
    const k = isRoot ? 1 : 0.82;
    const seed = hash01(p.pid);
    const slot: Slot = {
      pid: p.pid,
      district: p.district,
      index,
      x: lot.x,
      z: lot.z,
      fw: style.footprint[0] * LOT * k,
      fd: style.footprint[1] * LOT * k,
      height: 0,
      targetHeight: 0,
      glow: 0,
      targetGlow: 0,
      appear: 0,
      targetAppear: 1,
      // First load: districts rise one after another, from downtown outwards.
      delay: this.firstLoad && !this.reduceMotion ? DISTRICTS.indexOf(p.district) * 0.22 + seed * 0.6 : 0,
    };
    dm.slots[index] = slot;
    dm.seed[index] = seed;
    dm.dim[index] = p.restricted ? 1 : 0;
    (dm.mesh.geometry.getAttribute("aSeed") as THREE.InstancedBufferAttribute).needsUpdate = true;
    (dm.mesh.geometry.getAttribute("aDim") as THREE.InstancedBufferAttribute).needsUpdate = true;
    this.byPid.set(p.pid, slot);
  }

  frame(dt: number, time: number) {
    this.sync();
    for (const dm of this.meshes.values()) dm.material.uniforms.uTime.value = time;
    // ~0.5 s to settle (DESIGN-RULES "Motion"); shorter with Reduce Motion.
    const tau = this.reduceMotion ? 0.06 : 0.14;
    const a = 1 - Math.exp(-dt / tau);
    const appearA = 1 - Math.exp(-dt / (this.reduceMotion ? 0.05 : 0.22));

    for (const dm of this.meshes.values()) {
      const m = dm.mesh.instanceMatrix.array as Float32Array;
      let touched = false;
      for (let i = 0; i < dm.mesh.count; i++) {
        const s = dm.slots[i];
        if (!s) continue;
        if (s.delay > 0) {
          s.delay -= dt;
          continue;
        }
        s.height += (s.targetHeight - s.height) * a;
        s.glow += (s.targetGlow - s.glow) * a;
        s.appear += (s.targetAppear - s.appear) * appearA;
        if (s.targetAppear === 0 && s.appear < 0.01) {
          this.byPid.delete(s.pid);
          this.layout.remove(s.pid);
          dm.release(i);
          touched = true;
          continue;
        }
        const h = Math.max(0.001, s.height * s.appear);
        const o = i * 16;
        // Column-major scale + translation (no rotation).
        m[o] = s.fw;
        m[o + 5] = h;
        m[o + 10] = s.fd;
        m[o + 12] = s.x;
        m[o + 13] = 0;
        m[o + 14] = s.z;
        m[o + 15] = 1;
        // Dying buildings lose their light as they sink.
        dm.glow[i] = s.glow * (s.targetAppear === 0 ? s.appear : 1);
        touched = true;
      }
      if (touched) {
        dm.mesh.instanceMatrix.needsUpdate = true;
        (dm.mesh.geometry.getAttribute("aGlow") as THREE.InstancedBufferAttribute).needsUpdate = true;
        dm.mesh.boundingSphere = null; // recomputed lazily for raycasts
      }
    }
  }

  dispose() {
    for (const dm of this.meshes.values()) {
      dm.mesh.geometry.dispose();
      dm.material.dispose();
    }
  }
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
