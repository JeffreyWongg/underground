// Going back in time: dragging to a moment, playing the day back, and returning to now. Rust
// keeps the history; this asks for moments and hands them to the store. Only one question is out
// at a time, so a fast drag shows the newest place asked for, never a queue of old ones.

import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CityStore } from "./cityStore";
import type { HistoryFrame, HistoryRange } from "./contracts";

/** Playing the whole day takes about this long (less if the Mac slept: gaps are skipped). */
const PLAY_S = 20;
/** Moments shown a second; the city eases between them. */
const PER_SECOND = 10;
/** Moments asked for at a time. */
const BATCH = 10;

export interface HistorySource {
  range(): Promise<HistoryRange>;
  frame(at: number): Promise<HistoryFrame>;
  frames(from: number, to: number, max: number): Promise<HistoryFrame[]>;
  wipe(): Promise<unknown>;
}

/** This Mac's history, or null in a plain browser. */
export const macHistory = (): HistorySource | null =>
  isTauri()
    ? {
        range: () => invoke("history_range"),
        frame: (at) => invoke("history_frame", { at_unix_ms: Math.round(at) }),
        frames: (from, to, max) => invoke("history_frames", { from_unix_ms: Math.round(from), to_unix_ms: Math.round(to), max_frames: max }),
        wipe: () => invoke("wipe_history"),
      }
    : null;

export class Rewind {
  range: HistoryRange = { from_unix_ms: null, to_unix_ms: null, saved: [], events: [] };
  /** Where the handle is (unix ms), or null: now. */
  at: number | null = null;
  playing = false;
  /** Bumps when a play or a drag replaces what was going on. */
  private turn = 0;
  private asking = false;
  private listeners = new Set<() => void>();

  constructor(
    private store: CityStore,
    private source: HistorySource,
    private sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {}

  async refresh() {
    try {
      this.range = await this.source.range();
      this.changed();
    } catch (e) {
      console.error("history_range failed", e);
    }
  }

  /** Shows the saved moment nearest to `t`. */
  async seek(t: number) {
    const turn = ++this.turn;
    this.playing = false;
    this.at = this.within(t);
    this.changed();
    if (this.asking) return; // the question on its way asks again if the handle moved on
    this.asking = true;
    try {
      let asked: number | null = null;
      while (this.at != null && !this.playing && this.at !== asked) {
        asked = this.at;
        const f = await this.source.frame(asked);
        if (this.at != null && !this.playing) this.store.showMoment(f, this.range.events);
      }
    } catch (e) {
      console.error("history_frame failed", e);
      if (turn === this.turn) this.now();
    } finally {
      this.asking = false;
    }
  }

  /** Plays from the handle, or the whole stretch when it's at now or at the end. True when it got
   * to the end without being stopped. */
  async play(fromStart = false): Promise<boolean> {
    const { from_unix_ms: from, to_unix_ms: to } = this.range;
    if (from == null || to == null || to <= from) return false;
    const turn = ++this.turn;
    const start = !fromStart && this.at != null && this.at < to - (to - from) * 0.01 ? this.at : from;
    const step = (to - from) / (PLAY_S * PER_SECOND);
    this.playing = true;
    this.at = start;
    this.changed();
    const fetch = (a: number) => {
      if (a > to) return Promise.resolve([]);
      const n = Math.min(BATCH, Math.floor((to - a) / step) + 1);
      return this.source.frames(a, a + step * (n - 1), n);
    };
    let after: number | null = null;
    let whole = true;
    try {
      let next = fetch(start);
      for (let a = start; a <= to; a += step * BATCH) {
        const frames = await next;
        next = fetch(a + step * BATCH);
        next.catch(() => {}); // heard when it's awaited
        for (const f of frames) {
          if (turn !== this.turn) return false;
          this.store.showMoment(f, this.range.events, after);
          after = this.at = f.at_unix_ms;
          this.changed();
          await this.sleep(1000 / PER_SECOND);
        }
      }
    } catch (e) {
      console.error("history_frames failed", e);
      whole = false;
    }
    if (turn !== this.turn) return false;
    this.playing = false;
    this.changed();
    return whole;
  }

  pause() {
    this.turn++;
    this.playing = false;
    this.changed();
  }

  /** Back to now. */
  now() {
    this.turn++;
    this.playing = false;
    this.at = null;
    this.store.backToNow(this.range.events);
    this.changed();
  }

  /** Deletes everything saved, for good. Ask first. */
  async wipe() {
    if (this.at != null) this.now();
    try {
      await this.source.wipe();
    } finally {
      this.range = { from_unix_ms: null, to_unix_ms: null, saved: [], events: [] };
      this.changed();
      await this.refresh();
    }
  }

  private within(t: number) {
    return Math.min(this.range.to_unix_ms ?? t, Math.max(this.range.from_unix_ms ?? t, t));
  }

  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  private changed() {
    for (const l of this.listeners) l();
  }
}
