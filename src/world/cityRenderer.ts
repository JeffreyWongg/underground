// Turns the store's processes into instanced buildings. No React here: `sync` runs when the
// store changes, `frame` runs every frame and eases everything straight into typed arrays.

import * as THREE from "three";
import type { CityStore } from "../app/cityStore";
import { DISTRICTS, type District, type ProcessRecord } from "../app/contracts";
import { CityLayout, LOT, countsOf, placementOrder } from "./layout";
import { STYLES, glowFor, heightFor } from "./styles";
import { createBuildingMaterial } from "./buildingMaterial";

export const CAPACITY = 2048; // per district

/** Where a crashed building stood (for the collapse and its rubble). */
export interface CrashSite {
  x: number;
  z: number;
  w: number;
  d: number;
  /** Full height before it fell. */
  height: number;
  district: District;
}

/** Released buildings are remembered this long, for crash reports that arrive late. */
const GONE_KEEP_MS = 30_000;

interface Slot {
  pid: number;
  district: District;
  index: number;
  x: number;
  z: number;
  fw: number;
  fd: number;
  /** World size of the lots it covers, so a podium never spills into the street. */
  spanW: number;
  spanD: number;
  height: number; // eased
  targetHeight: number;
  glow: number; // eased
  targetGlow: number;
  appear: number; // 0..1 eased: births rise, deaths sink
  targetAppear: number;
  delay: number; // seconds before rising (staggered first load)
  crown: number; // which crown variant
  podiumH: number; // podium height when the building is tall enough
}

/** Tall buildings grow a podium between these heights (eased, so it never pops). */
const PODIUM_FROM = 1.5;
const PODIUM_FULL = 2.3;
/** Crowns fade in on buildings between these heights; stubs stay plain. */
const CROWN_FROM = 0.55;
const CROWN_FULL = 1.1;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** One district: a shaft mesh, an optional podium mesh and one mesh per crown variant, all
 * sharing slot indices and the per-instance glow/seed/dim arrays. */
class DistrictMesh {
  readonly shaft: THREE.InstancedMesh;
  readonly podium: THREE.InstancedMesh | null;
  readonly crowns: THREE.InstancedMesh[];
  readonly all: THREE.InstancedMesh[];
  readonly materials: THREE.ShaderMaterial[];
  readonly glow = new Float32Array(CAPACITY);
  readonly seed = new Float32Array(CAPACITY);
  readonly dim = new Float32Array(CAPACITY);
  readonly slots: Array<Slot | null> = [];
  private free: number[] = [];
  count = 0;

  constructor(readonly district: District) {
    const style = STYLES[district];
    const wallMat = createBuildingMaterial(style.pattern);
    const crownMat = createBuildingMaterial(style.pattern, true);
    this.materials = [wallMat, crownMat];
    const make = (geom: THREE.BufferGeometry, mat: THREE.ShaderMaterial) => {
      geom.setAttribute("aGlow", new THREE.InstancedBufferAttribute(this.glow, 1).setUsage(THREE.DynamicDrawUsage));
      geom.setAttribute("aSeed", new THREE.InstancedBufferAttribute(this.seed, 1));
      geom.setAttribute("aDim", new THREE.InstancedBufferAttribute(this.dim, 1));
      const m = new THREE.InstancedMesh(geom, mat, CAPACITY);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.userData.district = district;
      m.instanceMatrix.array.fill(0); // all slots start invisible (zero scale)
      return m;
    };
    this.shaft = make(style.body(), wallMat);
    this.podium = style.podium ? make(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wallMat) : null;
    this.crowns = style.crowns.map((c) => make(c(), crownMat));
    this.all = [this.shaft, ...(this.podium ? [this.podium] : []), ...this.crowns];
  }

  alloc(): number {
    if (this.free.length) return this.free.pop()!;
    const i = this.count;
    if (i >= CAPACITY) throw new Error(`more than ${CAPACITY} buildings in ${this.district}`);
    this.count = i + 1;
    for (const m of this.all) m.count = this.count;
    return i;
  }

  release(i: number) {
    this.slots[i] = null;
    for (const m of this.all) (m.instanceMatrix.array as Float32Array).fill(0, i * 16, i * 16 + 16);
    this.free.push(i);
  }

  markAttr(name: string) {
    for (const m of this.all) (m.geometry.getAttribute(name) as THREE.InstancedBufferAttribute).needsUpdate = true;
  }
}

/** Writes a scale + translation matrix (column-major, no rotation) at instance i. */
function put(m: Float32Array, i: number, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  const o = i * 16;
  m[o] = sx;
  m[o + 5] = sy;
  m[o + 10] = sz;
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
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
  /** Crashed buildings whose lots stay taken while their rubble is up. */
  private heldLots = new Set<number>();
  private recentlyGone = new Map<number, { at: number; site: CrashSite }>();
  private seenVersion = -1;
  private firstLoad = true;
  private reduceMotion: boolean;

  constructor(private store: CityStore, opts: { reduceMotion?: boolean } = {}) {
    this.reduceMotion = !!opts.reduceMotion;
    for (const d of DISTRICTS) {
      const dm = new DistrictMesh(d);
      this.meshes.set(d, dm);
      for (const m of dm.all) this.group.add(m);
    }
  }

  /** True once the first snapshot has been laid out. */
  get ready() {
    return !this.firstLoad;
  }

  /** Current height of a district's tallest building (for its sign). */
  maxHeight(d: District): number {
    let h = 0;
    for (const s of this.meshes.get(d)!.slots) if (s) h = Math.max(h, s.height * s.appear + 1);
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

  /** A building that just crashed: where it stood and how tall it was at full size, so the
   * collapse can take its place. Hides the building at once (the collapse draws it falling) and
   * keeps its lots taken until `releaseLot`, so nothing is built on the rubble. Works for a
   * building that's already sinking or gone in the last few seconds; null if it was never seen. */
  collapse(pid: number): CrashSite | null {
    const s = this.byPid.get(pid);
    if (s) {
      const site = { x: s.x, z: s.z, w: s.fw, d: s.fd, height: s.height, district: s.district };
      s.targetAppear = 0;
      s.appear = 0;
      this.heldLots.add(pid);
      return site;
    }
    // Already gone (a late report): its lots are free again, so just mark the spot.
    return this.recentlyGone.get(pid)?.site ?? null;
  }

  /** The rubble cleared: its lots can be built on again. */
  releaseLot(pid: number) {
    if (!this.heldLots.delete(pid)) return;
    if (!this.byPid.has(pid)) this.layout.remove(pid);
  }

  /** Where a building stands and how big it is right now (for construction sites), or null. */
  siteOf(pid: number): { x: number; z: number; w: number; d: number; height: number } | null {
    const s = this.byPid.get(pid);
    return s ? { x: s.x, z: s.z, w: s.fw, d: s.fd, height: s.height * s.appear } : null;
  }

  setHover(pid: number | null) {
    const s = pid == null ? null : this.byPid.get(pid);
    for (const dm of this.meshes.values())
      for (const mat of dm.materials) mat.uniforms.uHover.value = s && s.district === dm.district ? s.index : -1;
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
    // A pid reused while its old rubble holds lots: give those back first.
    if (this.heldLots.delete(p.pid)) this.layout.remove(p.pid);
    const lot = this.layout.place(p);
    const dm = this.meshes.get(p.district)!;
    const index = dm.alloc();
    const style = STYLES[p.district];
    const seed = hash01(p.pid);
    const slot: Slot = {
      pid: p.pid,
      district: p.district,
      index,
      x: lot.x,
      z: lot.z,
      // Covers its lots minus the district's usual gap between buildings; kiosks fill less.
      fw: (lot.w - (1 - style.footprint[0])) * LOT * lot.fill,
      fd: (lot.d - (1 - style.footprint[1])) * LOT * lot.fill,
      spanW: lot.w * LOT,
      spanD: lot.d * LOT,
      height: 0,
      targetHeight: 0,
      glow: 0,
      targetGlow: 0,
      appear: 0,
      targetAppear: 1,
      // First load: districts rise one after another, from downtown outwards.
      delay: this.firstLoad && !this.reduceMotion ? DISTRICTS.indexOf(p.district) * 0.22 + seed * 0.6 : 0,
      crown: Math.floor(hash01(p.pid * 7 + 3) * style.crowns.length),
      podiumH: 0.4 + 0.25 * hash01(p.pid * 13 + 1),
    };
    dm.slots[index] = slot;
    dm.seed[index] = seed;
    dm.dim[index] = p.restricted ? 1 : 0;
    dm.markAttr("aSeed");
    dm.markAttr("aDim");
    this.byPid.set(p.pid, slot);
  }

  frame(dt: number, time: number) {
    this.sync();
    for (const dm of this.meshes.values()) for (const mat of dm.materials) mat.uniforms.uTime.value = time;
    // ~0.5 s to settle (DESIGN-RULES "Motion"); shorter with Reduce Motion.
    const tau = this.reduceMotion ? 0.06 : 0.14;
    const a = 1 - Math.exp(-dt / tau);
    const appearA = 1 - Math.exp(-dt / (this.reduceMotion ? 0.05 : 0.22));

    for (const dm of this.meshes.values()) {
      const shaft = dm.shaft.instanceMatrix.array as Float32Array;
      const podium = dm.podium ? (dm.podium.instanceMatrix.array as Float32Array) : null;
      const crowns = dm.crowns.map((c) => c.instanceMatrix.array as Float32Array);
      let touched = false;
      for (let i = 0; i < dm.count; i++) {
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
          if (!this.heldLots.has(s.pid)) this.layout.remove(s.pid);
          this.remember(s);
          dm.release(i);
          touched = true;
          continue;
        }
        const h = Math.max(0.001, s.height * s.appear);
        // Podium: a wider, low base that grows in as the building gets tall; the shaft slims.
        const tall = podium ? smooth(PODIUM_FROM, PODIUM_FULL, s.height) : 0;
        const pH = s.podiumH * tall * s.appear;
        const slim = 1 - 0.24 * tall;
        if (podium) {
          const wide = Math.min(1 + 0.18 * tall, (s.spanW * 0.95) / s.fw, (s.spanD * 0.95) / s.fd);
          put(podium, i, s.fw * wide, Math.max(0.001, pH), s.fd * wide, s.x, 0, s.z);
        }
        put(shaft, i, s.fw * slim, Math.max(0.001, h - pH), s.fd * slim, s.x, pH, s.z);
        // Crown: real size, sitting on the roof; only its own variant is visible.
        // Square on the shorter side, so a spire on a long hall keeps its proportions.
        const c = smooth(CROWN_FROM, CROWN_FULL, s.height) * s.appear;
        const cw = Math.min(s.fw, s.fd) * slim;
        for (let k = 0; k < crowns.length; k++) {
          const on = k === s.crown && c > 0.001;
          put(crowns[k], i, on ? cw : 0, on ? c * Math.min(1, cw / 0.7) : 0, on ? cw : 0, s.x, h, s.z);
        }
        // Dying buildings lose their light as they sink.
        dm.glow[i] = s.glow * (s.targetAppear === 0 ? s.appear : 1);
        touched = true;
      }
      if (touched) {
        for (const m of dm.all) {
          m.instanceMatrix.needsUpdate = true;
          m.boundingSphere = null; // recomputed lazily for raycasts
        }
        dm.markAttr("aGlow");
      }
    }
  }

  private remember(s: Slot) {
    const now = performance.now();
    for (const [pid, g] of this.recentlyGone) if (now - g.at > GONE_KEEP_MS) this.recentlyGone.delete(pid);
    this.recentlyGone.set(s.pid, { at: now, site: { x: s.x, z: s.z, w: s.fw, d: s.fd, height: s.height, district: s.district } });
  }

  dispose() {
    for (const dm of this.meshes.values()) {
      for (const m of dm.all) m.geometry.dispose();
      for (const mat of dm.materials) mat.dispose();
    }
  }
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
