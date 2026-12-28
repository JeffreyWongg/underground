// Camera fly-to (M4): one smooth curve to a target, ending slightly above and to the side of it
// (DESIGN-RULES.md "Motion": about 1.5 seconds), and tours that stop at several targets in turn.
// The user can always grab the camera back: any drag cancels the tour.

import * as THREE from "three";

/** What the camera can go to (CONTRACTS.md: the same targets as a why-chain stop,
 * plus the board's parts). */
export interface FocusTarget {
  target: "building" | "destination" | "event" | "district" | "part";
  id: number | string;
}

/** Where a target is right now: ground position, height, and footprint size (for framing). */
export interface Site {
  x: number;
  z: number;
  height: number;
  size: number;
}

export const FLY_S = 1.5;
export const FLY_S_REDUCED = 0.35;
/** How long a tour waits at each stop before flying on. */
export const HOLD_S = 3;

/** Where the camera ends up for a site: a few sizes back along the way it's already looking from
 * (so it turns as little as possible), raised so the site sits a little below the middle. */
export function framing(site: Site, cameraFrom: THREE.Vector3): { position: THREE.Vector3; target: THREE.Vector3 } {
  const target = new THREE.Vector3(site.x, Math.max(0.6, site.height * 0.45), site.z);
  let dx = cameraFrom.x - site.x;
  let dz = cameraFrom.z - site.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-3) {
    // Straight above: back off toward the south-east, the opening shot's side.
    dx = 0.62;
    dz = 1;
  }
  const n = Math.hypot(dx, dz);
  dx /= n;
  dz /= n;
  // Long lens (see City.tsx), so it stands well back.
  const dist = Math.min(140, Math.max(15, site.size * 3.8 + site.height * 2));
  const position = new THREE.Vector3(site.x + dx * dist * 0.82, target.y + dist * 0.58, site.z + dz * dist * 0.82);
  return { position, target };
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** A point on the flight: a curve that lifts in the middle (more for longer flights), eased. */
export function flyPoint(from: THREE.Vector3, to: THREE.Vector3, t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const k = smoothstep(Math.min(1, Math.max(0, t)));
  const lift = Math.min(40, from.distanceTo(to) * 0.22);
  // Quadratic Bezier with its control point above the midpoint.
  const cx = (from.x + to.x) / 2;
  const cy = Math.max(from.y, to.y) + lift;
  const cz = (from.z + to.z) / 2;
  const a = (1 - k) * (1 - k);
  const b = 2 * (1 - k) * k;
  const c = k * k;
  return out.set(a * from.x + b * cx + c * to.x, a * from.y + b * cy + c * to.y, a * from.z + b * cz + c * to.z);
}

export type Locate = (t: FocusTarget) => Site | null;

/** Runs tours. Pure state: `update` returns where the camera and its look-at point should be. */
export class CameraDirector {
  private stops: FocusTarget[] = [];
  private idx = 0;
  private t = 0; // seconds into the current leg (flight, then hold)
  private fromPos = new THREE.Vector3();
  private fromTarget = new THREE.Vector3();
  private flyS: number;
  /** Bumps on every new tour (the UI can tell a tour started or ended). */
  version = 0;
  active = false;

  constructor(
    private locate: Locate,
    reduceMotion = false,
  ) {
    this.flyS = reduceMotion ? FLY_S_REDUCED : FLY_S;
  }

  /** Starts a tour from wherever the camera is now. Stops that can't be found are skipped. */
  fly(stops: FocusTarget[]) {
    this.stops = stops.slice();
    this.idx = 0;
    this.t = 0;
    this.active = stops.length > 0;
    this.started = false;
    this.arrived = null;
    this.version++;
  }

  cancel() {
    this.arrived = null;
    if (!this.active) return;
    this.active = false;
    this.version++;
  }

  /** Index of the stop the camera is at or flying to, or null when no tour is running. */
  get index(): number | null {
    return this.active ? this.idx : null;
  }

  /** The stop the camera is at or flying to. */
  get current(): FocusTarget | null {
    return this.active ? (this.stops[this.idx] ?? null) : null;
  }

  /** What the camera is showing: the current stop, or the last one it arrived at (until the user
   * moves the camera or another tour starts). */
  get shown(): FocusTarget | null {
    return this.current ?? this.arrived;
  }
  private arrived: FocusTarget | null = null;

  private started = false;

  /** Advances by dt. Returns the camera position and look-at point, or null when idle. */
  update(dt: number, camPos: THREE.Vector3, camTarget: THREE.Vector3): { position: THREE.Vector3; target: THREE.Vector3 } | null {
    if (!this.active) return null;
    // Skip stops that can't be found (gone, never placed).
    let site: Site | null = null;
    while (this.idx < this.stops.length && !(site = this.locate(this.stops[this.idx]))) {
      this.idx++;
      this.started = false;
    }
    if (!site) {
      this.active = false;
      this.version++;
      return null;
    }
    if (!this.started) {
      // A leg starts from wherever the camera is (the user may have moved, or a stop may follow).
      this.fromPos.copy(camPos);
      this.fromTarget.copy(camTarget);
      this.t = 0;
      this.started = true;
    }
    this.t += dt;
    // The end is recomputed every frame: buildings grow and shrink while we fly.
    const end = framing(site, this.fromPos);
    const k = this.t / this.flyS;
    const position = flyPoint(this.fromPos, end.position, k);
    const target = this.fromTarget.clone().lerp(end.target, smoothstep(Math.min(1, k)));
    const last = this.idx === this.stops.length - 1;
    if (this.t >= this.flyS + (last ? 0 : HOLD_S)) {
      if (last) {
        // Arrived: leave the camera there; the user (or the next tour) takes it from here.
        this.arrived = this.stops[this.idx];
        this.active = false;
        this.version++;
      } else {
        this.idx++;
        this.started = false;
      }
    }
    return { position, target };
  }
}

type BusListener = (stops: FocusTarget[] | null) => void;
type StopListener = (index: number | null) => void;

/** How the rest of the app moves the camera: `fly` starts a tour, `cancel` stops it. The scene's
 * camera rig listens. (One city is on screen at a time, so one bus is enough.) */
export const cameraBus = {
  listeners: new Set<BusListener>(),
  fly(stops: FocusTarget[]) {
    for (const l of this.listeners) l(stops);
  },
  cancel() {
    for (const l of this.listeners) l(null);
  },
  subscribe(l: BusListener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  },
  /** Which stop of the running tour the camera is at (null: no tour), for panels that follow along. */
  stopListeners: new Set<StopListener>(),
  stop: null as number | null,
  setStop(i: number | null) {
    if (i === this.stop) return;
    this.stop = i;
    for (const l of this.stopListeners) l(i);
  },
  onStop(l: StopListener) {
    this.stopListeners.add(l);
    return () => void this.stopListeners.delete(l);
  },
};
