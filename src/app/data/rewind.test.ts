import { describe, expect, it } from "vitest";
import { CityStore } from "./cityStore";
import type { HistoryFrame } from "./contracts";
import { Rewind, type HistorySource } from "./rewind";

const frame = (at: number): HistoryFrame => ({ at_unix_ms: at, processes: [], vitals: null, connections: { at_unix_ms: at, destinations: [], connections: [] } });
const tick = () => new Promise((r) => setTimeout(r));

/** Saved from 0 to 20,000,000 with a hole in the middle. */
function setup(sleep: () => Promise<void> = () => Promise.resolve()) {
  const asked: number[] = [];
  const waiting: Array<() => void> = [];
  const source: HistorySource = {
    wipe: async () => void (wiped = true),
    range: async () => ({ from_unix_ms: 0, to_unix_ms: 20e6, saved: [[0, 8e6], [12e6, 20e6]], events: [] }),
    frame: (at) => new Promise((r) => (asked.push(at), waiting.push(() => r(frame(at))))),
    frames: async (from, to, max) => Array.from({ length: max }, (_, i) => from + ((to - from) * i) / Math.max(1, max - 1)).filter((t) => t <= 8e6 || t >= 12e6).map(frame),
  };
  let wiped = false;
  const range = source.range;
  source.range = async () => (wiped ? { from_unix_ms: null, to_unix_ms: null, saved: [], events: [] } : range());
  const store = new CityStore();
  const shown: number[] = [];
  const show = store.showMoment.bind(store);
  store.showMoment = (f, e, a) => (shown.push(f.at_unix_ms), show(f, e, a));
  return { asked, waiting, store, shown, r: new Rewind(store, source, sleep) };
}

describe("Rewind", () => {
  it("a fast drag asks only for the newest place", async () => {
    const { r, asked, waiting, store } = setup();
    await r.refresh();
    for (const t of [1, 2, 3, 4]) r.seek(t);
    expect(asked).toEqual([1]);
    waiting.shift()!();
    await tick();
    expect(asked).toEqual([1, 4]);
    waiting.shift()!();
    await tick();
    expect([store.pastAt, asked.length]).toEqual([4, 2]);
  });

  it("an answer that comes after going back to now is ignored", async () => {
    const { r, waiting, store } = setup();
    await r.refresh();
    r.seek(5);
    r.now();
    waiting.shift()!();
    await tick();
    expect([store.pastAt, r.at]).toEqual([null, null]);
  });

  it("plays the whole day in order, skipping the hole, and stops at the end", async () => {
    const { r, shown } = setup();
    await r.refresh();
    expect(await r.play()).toBe(true);
    expect(shown.length).toBeGreaterThan(155);
    expect(shown.length).toBeLessThan(165);
    expect(shown).toEqual([...shown].sort((a, b) => a - b));
    expect(shown.at(-1)! / 20e6).toBeCloseTo(1, 1);
    expect(r.playing).toBe(false);
  });

  it("a clip plays from the start, wherever the handle is", async () => {
    const { r, shown, waiting } = setup();
    await r.refresh();
    r.seek(15e6);
    waiting.shift()!();
    await tick();
    shown.length = 0;
    expect(await r.play(true)).toBe(true);
    expect(shown[0]).toBe(0);
  });

  it("wiping comes back to now and leaves an empty timeline", async () => {
    const { r, waiting, store } = setup();
    await r.refresh();
    r.seek(5);
    waiting.shift()!();
    await tick();
    await r.wipe();
    expect([r.at, store.pastAt, r.range.from_unix_ms, r.range.saved.length]).toEqual([null, null, null, 0]);
  });

  it("dragging stops the playing", async () => {
    // A real pause between moments, so the drag lands in the middle.
    const { r, shown, waiting } = setup(() => new Promise((done) => setTimeout(done)));
    await r.refresh();
    const playing = r.play();
    await tick();
    await tick();
    await tick();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(100);
    r.seek(7);
    const n = shown.length;
    expect(await playing).toBe(false);
    waiting.shift()?.();
    await tick();
    expect(r.playing).toBe(false);
    expect(shown.length - n).toBeLessThanOrEqual(1);
  });
});
