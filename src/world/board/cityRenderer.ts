// Turns the store's processes into instanced buildings. No React here: `sync` runs when the
// store changes, `frame` runs every frame and eases everything straight into typed arrays.

import type { Site } from "../camera/camera";
import * as THREE from "three";
import type { CityStore } from "../../app/data/cityStore";
import { DISTRICTS, type District, type ProcessRecord } from "../../app/data/contracts";
import { BOARD_MARGIN, CORE, CityLayout, LOT, countsOf, placementOrder, type Lot, type Region } from "../plan/layout";
import { STYLES, glowFor, heightFor } from "../draw/styles";
import { inkMaterial, tone } from "../draw/ink";
import type { DestSummary } from "../plan/netPlan";
import { opening } from "../draw/opening";
import { DISTRICT_HUE } from "../draw/theme";
import { RippleKind, type Ripples } from "../events/ripples";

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

/** A crash's Alarm ring lasts this long (Crashes.tsx RING_S); spikes stay Heat meanwhile, so
 * there's only one Alarm-coloured thing at a time. */
const CRASH_ALARM_S = 40;
/** At most this many birth rings per second, so a burst of new processes doesn't flood the board. */
const BIRTH_RINGS_PER_S = 6;
/** A Docker compound's footprint in lots. */
export const COMPOUND_SPAN = { w: 3, d: 2 };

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
  crown: number; // which crown variant
  podiumH: number; // podium height when the building is tall enough
  /** 1 when just born (after the first load), fading: its lights come on bright, then settle. */
  flash: number;
}

/** Tall buildings grow a podium between these heights (eased, so it never pops). */
const PODIUM_FROM = 1.5;
const PODIUM_FULL = 2.3;
/** Crowns fade in on buildings between these heights; stubs stay plain. */
const CROWN_FROM = 0.55;
const CROWN_FULL = 1.1;

/** A building lying flat on the plain motherboard. */
const CHIP_H = 0.22;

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
  readonly spike = new Float32Array(CAPACITY);
  readonly slots: Array<Slot | null> = [];
  private free: number[] = [];
  count = 0;

  constructor(readonly district: District) {
    const style = STYLES[district];
    const wallMat = inkMaterial(tone(DISTRICT_HUE[district]), { kind: "building", pattern: style.pattern });
    const crownMat = inkMaterial(tone(DISTRICT_HUE[district]), { kind: "crown", pattern: style.pattern });
    this.materials = [wallMat, crownMat];
    const make = (geom: THREE.BufferGeometry, mat: THREE.ShaderMaterial) => {
      geom.setAttribute("aGlow", new THREE.InstancedBufferAttribute(this.glow, 1).setUsage(THREE.DynamicDrawUsage));
      geom.setAttribute("aSeed", new THREE.InstancedBufferAttribute(this.seed, 1));
      geom.setAttribute("aDim", new THREE.InstancedBufferAttribute(this.dim, 1));
      geom.setAttribute("aSpike", new THREE.InstancedBufferAttribute(this.spike, 1).setUsage(THREE.DynamicDrawUsage));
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
    this.spike[i] = 0;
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
  /** Where each company's cloud is, by destination_id (kept by Cables). */
  readonly destinationSites = new Map<string, Site>();
  /** Each district's rectangle right now, and the board around them all. */
  regions: Region[] = [];
  board = { x0: -30, z0: -20, x1: 30, z1: 20 };
  /** The companies' clouds on show, and where (kept by Cables, read by the labels). */
  clouds: Array<{ key: string; summary: DestSummary; at: [number, number]; scale: number }> = [];
  private regionsFor = { layout: null as CityLayout | null, version: -1 };
  private meshes = new Map<District, DistrictMesh>();
  private byPid = new Map<number, Slot>();
  /** Crashed buildings whose lots stay taken while their rubble is up. */
  private heldLots = new Set<number>();
  private recentlyGone = new Map<number, { at: number; site: CrashSite }>();
  private seenVersion = -1;
  private firstLoad = true;
  /** The last picture shown was a past one. */
  private wasPast = false;
  private reduceMotion: boolean;
  private ripples: Ripples | null;
  private birthBudget = BIRTH_RINGS_PER_S;
  private compoundKeys = new Map<string, number>();
  private selected: number | null = null;
  private focused: number | null = null;
  private hovered: number | null = null;
  private nextCompoundKey = -1;

  constructor(private store: CityStore, opts: { reduceMotion?: boolean; ripples?: Ripples } = {}) {
    this.reduceMotion = !!opts.reduceMotion;
    this.ripples = opts.ripples ?? null;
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

  private updateRegions() {
    if (this.regionsFor.layout === this.layout && this.regionsFor.version === this.layout.version) return;
    this.regionsFor = { layout: this.layout, version: this.layout.version };
    this.regions = DISTRICTS.map((d) => this.layout.regionOf(d));
    this.board = {
      x0: Math.min(...this.regions.map((r) => r.x0)) - BOARD_MARGIN,
      z0: Math.min(...this.regions.map((r) => r.z0)) - BOARD_MARGIN,
      x1: Math.max(...this.regions.map((r) => r.x1)) + BOARD_MARGIN,
      z1: Math.max(...this.regions.map((r) => r.z1), CORE.south) + BOARD_MARGIN,
    };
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

  /** Lots for a Docker container's compound (3 x 2 in the dev district, next to Docker's own
   * buildings when Docker Desktop is there), or null before the first snapshot is laid out.
   * Compounds use negative keys in the layout, so they never clash with a pid. */
  placeCompound(id: string): Lot | null {
    if (!this.ready) return null;
    let key = this.compoundKeys.get(id);
    if (key == null) {
      key = this.nextCompoundKey--;
      this.compoundKeys.set(id, key);
    }
    let docker: ProcessRecord | undefined;
    for (const p of this.store.processes.values())
      if (p.district === "dev" && p.exe_path.includes("/Docker.app/")) {
        docker = p;
        break;
      }
    return this.layout.place({ pid: key, group_id: docker?.group_id ?? key, district: "dev", span: COMPOUND_SPAN });
  }

  /** Where a compound stands (for the dev follow camera), or null if it isn't placed. */
  compoundSite(id: string): { x: number; z: number; height: number } | null {
    const key = this.compoundKeys.get(id);
    const lot = key == null ? undefined : this.layout.get(key);
    return lot ? { x: lot.x, z: lot.z, height: 1 } : null;
  }

  /** The compound is gone: its lots can be built on again. */
  releaseCompound(id: string) {
    const key = this.compoundKeys.get(id);
    if (key == null) return;
    this.compoundKeys.delete(id);
    this.layout.remove(key);
  }

  /** A ring through the board (for things that aren't buildings, like compounds). */
  ripple(x: number, z: number, kind: RippleKind) {
    this.ripples?.emit(x, z, 1, kind);
  }

  /** The rubble cleared: its lots can be built on again. */
  releaseLot(pid: number) {
    if (!this.heldLots.delete(pid)) return;
    if (!this.byPid.has(pid)) this.layout.remove(pid);
  }

  /** How tall a building's crown is right now (0 for stubs), so things can sit on top of it. */
  crownHeight(pid: number): number {
    const s = this.byPid.get(pid);
    if (!s) return 0;
    const cw = Math.min(s.fw, s.fd) * (1 - 0.24 * (STYLES[s.district].podium ? smooth(PODIUM_FROM, PODIUM_FULL, s.height) : 0));
    return smooth(CROWN_FROM, CROWN_FULL, s.height) * s.appear * Math.min(1, cw / 0.7);
  }

  /** Where a building stands and how big it is right now (for construction sites), or null. */
  siteOf(pid: number): { x: number; z: number; w: number; d: number; height: number } | null {
    const s = this.byPid.get(pid);
    return s ? { x: s.x, z: s.z, w: s.fw, d: s.fd, height: s.height * s.appear } : null;
  }

  /** The clicked building stays highlighted (as if hovered) while its panel is open. */
  setSelected(pid: number | null) {
    this.selected = pid;
    this.setHover(this.hovered);
  }

  /** The building the camera is showing (a fly-to or tour stop) is highlighted too. */
  setFocused(pid: number | null) {
    if (pid === this.focused) return;
    this.focused = pid;
    this.setHover(this.hovered);
  }

  setHover(pid: number | null) {
    this.hovered = pid;
    pid = pid ?? this.selected ?? this.focused;
    const s = pid == null ? null : this.byPid.get(pid);
    for (const dm of this.meshes.values())
      for (const mat of dm.materials) mat.uniforms.uHover.value = s && s.district === dm.district ? s.index : -1;
  }

  /** Re-reads the store if it changed. Cheap when nothing changed. */
  sync() {
    if (this.store.version === this.seenVersion) return;
    this.seenVersion = this.store.version;
    const procs = this.store.processes;

    // A jump in time: whoever isn't there any more gives up their place at once, or every jump
    // would push the arrivals further out. (Rubble keeps its place.)
    const past = this.store.pastAt != null;
    const jump = past || this.wasPast;
    if (past) this.layout.remember();
    if (jump) {
      const fell = new Set([...this.store.crashes.values()].map((c) => c.pid));
      for (const [pid, slot] of this.byPid) {
        if (!procs.has(pid)) {
          if (!fell.has(pid) && !this.heldLots.has(pid)) this.layout.remove(pid);
        } else if (!this.layout.get(pid)) this.drop(slot);
      }
      // Back to now: everyone who had to stand elsewhere goes home.
      if (!past) {
        const away = [...this.byPid.values()].filter((s) => procs.has(s.pid) && this.layout.awayFromHome(s.pid));
        for (const s of away) {
          this.layout.remove(s.pid);
          this.drop(s);
        }
      }
    }

    // Exits: sink and fade, freed in `frame` once gone; a dim ring pulls in where they stood.
    for (const [pid, slot] of this.byPid)
      if (!procs.has(pid) && slot.targetAppear !== 0) {
        slot.targetAppear = 0;
        this.ripples?.emit(slot.x, slot.z, 1, RippleKind.Death);
      }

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
    const born = !this.firstLoad;
    const order = placementOrder(fresh);
    // Remembered places first, so nobody else is put on them.
    const queue = jump ? [...order.filter((p) => this.layout.hasHome(p.pid)), ...order.filter((p) => !this.layout.hasHome(p.pid))] : order;
    for (const p of queue) {
      const slot = this.spawn(p);
      // After the first load, a new building's lights come on bright and a ring goes out.
      if (born && !this.reduceMotion) slot.flash = 1;
      if (born && this.birthBudget >= 1) {
        this.birthBudget -= 1;
        this.ripples?.emit(slot.x, slot.z, 1, RippleKind.Birth);
      }
    }
    if (procs.size > 0) this.firstLoad = false;
    if (!past) this.layout.forget();
    this.wasPast = past;

    // Targets for everyone alive.
    for (const p of procs.values()) {
      const s = this.byPid.get(p.pid)!;
      s.targetHeight = heightFor(p.memory_bytes) * STYLES[p.district].heightScale;
      s.targetGlow = glowFor(p.cpu_percent);
    }
  }

  /** Takes a building off the board at once, to be put up again somewhere else. */
  private drop(s: Slot) {
    this.byPid.delete(s.pid);
    this.meshes.get(s.district)!.release(s.index);
  }

  private spawn(p: ProcessRecord): Slot {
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
      crown: Math.floor(hash01(p.pid * 7 + 3) * style.crowns.length),
      podiumH: 0.4 + 0.25 * hash01(p.pid * 13 + 1),
      flash: 0,
    };
    dm.slots[index] = slot;
    dm.seed[index] = seed;
    dm.dim[index] = p.restricted ? 1 : 0;
    dm.markAttr("aSeed");
    dm.markAttr("aDim");
    this.byPid.set(p.pid, slot);
    return slot;
  }

  /** Spike level per pid for this frame: 1 = Alarm (the newest spike, unless a crash's Alarm
   * ring is up), 0.5 = Heat. */
  spikeLevels(): Map<number, number> {
    const out = new Map<number, number>();
    const spikes = this.store.spikes;
    if (spikes.size === 0) return out;
    const now = performance.now() / 1000;
    let crashAlarm = false;
    for (const c of this.store.crashes.values()) if (c.pid != null && now - c.at < CRASH_ALARM_S) crashAlarm = true;
    let newest: number | null = null;
    let newestAt = -Infinity;
    for (const sp of spikes.values()) {
      out.set(sp.pid, 0.5);
      if (sp.at > newestAt) {
        newestAt = sp.at;
        newest = sp.pid;
      }
    }
    if (!crashAlarm && newest != null) out.set(newest, 1);
    return out;
  }

  frame(dt: number, time: number) {
    this.sync();
    this.updateRegions();
    this.birthBudget = Math.min(BIRTH_RINGS_PER_S, this.birthBudget + dt * BIRTH_RINGS_PER_S);
    const spikes = this.spikeLevels();
    const shaking = !this.reduceMotion && !!this.ripples?.shaking;
    // ~0.5 s to settle; shorter with Reduce Motion.
    const tau = this.reduceMotion ? 0.06 : 0.14;
    const a = 1 - Math.exp(-dt / tau);
    const appearA = 1 - Math.exp(-dt / (this.reduceMotion ? 0.05 : 0.22));

    for (const dm of this.meshes.values()) {
      const shaft = dm.shaft.instanceMatrix.array as Float32Array;
      const podium = dm.podium ? (dm.podium.instanceMatrix.array as Float32Array) : null;
      const crowns = dm.crowns.map((c) => c.instanceMatrix.array as Float32Array);
      let touched = false;
      let spikeChanged = false;
      for (let i = 0; i < dm.count; i++) {
        const s = dm.slots[i];
        if (!s) continue;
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
        // Spiking buildings breathe (a few percent wider and taller on each beat).
        const sp = spikes.get(s.pid) ?? 0;
        if (dm.spike[i] !== sp) {
          dm.spike[i] = sp;
          spikeChanged = true;
        }
        const beat = sp > 0 && !this.reduceMotion ? Math.pow(0.5 + 0.5 * Math.sin(time * 5), 2) : 0;
        // Heavy writes nearby: the wave lifts and rattles the building as it passes under.
        const quake = shaking ? this.ripples!.shakeAt(s.x, s.z) : 0;
        const jx = quake * 0.07 * Math.sin(time * 61 + s.x * 3);
        const jz = quake * 0.07 * Math.cos(time * 53 + s.z * 3);
        const lift = quake * 0.18;
        const grow = 1 + 0.035 * beat;
        // The opening: a flat chip until the pen has passed.
        const up = opening.risen(s.x, s.z);
        const full = s.height * s.appear * grow;
        const h = Math.max(0.001, up < 1 ? Math.min(full, CHIP_H + (full - CHIP_H) * up) : full);
        // Podium: a wider, low base that grows in as the building gets tall; the shaft slims.
        const tall = podium ? smooth(PODIUM_FROM, PODIUM_FULL, s.height) : 0;
        const pH = s.podiumH * tall * s.appear * up;
        const slim = 1 - 0.24 * tall;
        if (podium) {
          const wide = Math.min(1 + 0.18 * tall, (s.spanW * 0.95) / s.fw, (s.spanD * 0.95) / s.fd);
          put(podium, i, s.fw * wide, Math.max(0.001, pH), s.fd * wide, s.x + jx, lift, s.z + jz);
        }
        put(shaft, i, s.fw * slim * grow, Math.max(0.001, h - pH), s.fd * slim * grow, s.x + jx, pH + lift, s.z + jz);
        // Crown: real size, sitting on the roof; only its own variant is visible.
        // Square on the shorter side, so a spire on a long hall keeps its proportions.
        const c = smooth(CROWN_FROM, CROWN_FULL, s.height) * s.appear * up;
        const cw = Math.min(s.fw, s.fd) * slim;
        for (let k = 0; k < crowns.length; k++) {
          const on = k === s.crown && c > 0.001;
          put(crowns[k], i, on ? cw : 0, on ? c * Math.min(1, cw / 0.7) : 0, on ? cw : 0, s.x + jx, h + lift, s.z + jz);
        }
        // New buildings switch on bright and settle over about a second; dying ones lose their
        // light as they sink.
        if (s.flash > 0) s.flash = Math.max(0, s.flash - dt / 1.1);
        const lit = Math.max(s.glow, s.flash * s.flash * 0.95);
        dm.glow[i] = lit * (s.targetAppear === 0 ? s.appear : 1);
        touched = true;
      }
      if (touched) {
        for (const m of dm.all) {
          m.instanceMatrix.needsUpdate = true;
          m.boundingSphere = null; // recomputed lazily for raycasts
        }
        dm.markAttr("aGlow");
      }
      if (spikeChanged) dm.markAttr("aSpike");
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
