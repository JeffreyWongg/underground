// Plays a fixture into the store as if it came from the collector. Sequences loop.

import type { CityStore } from "../data/cityStore";
import type { CityEvent, Connections, Delta, Notice, Snapshot, Vitals } from "../data/contracts";

export const FIXTURES = {
  calm: { label: "Calm", load: () => import("../../world/fixtures/calm.json") },
  large: { label: "1,000 processes", load: () => import("../../world/fixtures/snapshot-large.json") },
  "tab-storm": { label: "Tab storm", load: () => import("../../world/fixtures/tab-storm.json") },
  build: { label: "Build", load: () => import("../../world/fixtures/build.json") },
  crash: { label: "Crash", load: () => import("../../world/fixtures/crash.json") },
  activity: { label: "Activity", load: () => import("../../world/fixtures/activity.json") },
  containers: { label: "Containers", load: () => import("../../world/fixtures/containers.json") },
  weather: { label: "Weather", load: () => import("../../world/fixtures/weather.json") },
  roads: { label: "Roads", load: () => import("../../world/fixtures/roads-busy.json") },
  "busy-500": { label: "500 busy", load: () => import("../../world/fixtures/busy-500.json") },
  "busy-1000": { label: "1,000 busy", load: () => import("../../world/fixtures/busy-1000.json") },
} as const;
export type FixtureName = keyof typeof FIXTURES;

interface Sequence {
  snapshot: Snapshot;
  timeline: Array<{ at_offset_ms: number; event: "delta" | "city_event" | "vitals" | "connections" | "notice"; payload: unknown }>;
}

const LOOP_PAUSE_MS = 4000;

/** Starts playing; returns a function that stops it. */
export function playFixture(store: CityStore, name: FixtureName): () => void {
  let stopped = false;
  const timers: number[] = [];

  FIXTURES[name].load().then((mod) => {
    if (stopped) return;
    const data = mod.default as unknown as Snapshot | Sequence;
    if (!("timeline" in data)) {
      store.applySnapshot(data);
      store.clearConnections();
      return;
    }
    const run = () => {
      if (stopped) return;
      store.applySnapshot(data.snapshot);
      store.clearConnections();
      let last = 0;
      for (const entry of data.timeline) {
        last = Math.max(last, entry.at_offset_ms);
        timers.push(
          window.setTimeout(() => {
            if (stopped) return;
            if (entry.event === "delta") store.applyDelta(entry.payload as Delta);
            else if (entry.event === "vitals") store.applyVitals(entry.payload as Vitals);
            else if (entry.event === "connections") store.applyConnections(entry.payload as Connections);
            else if (entry.event === "notice") store.applyNotice(entry.payload as Notice);
            else store.applyCityEvent(entry.payload as CityEvent);
          }, entry.at_offset_ms),
        );
      }
      timers.push(window.setTimeout(run, last + LOOP_PAUSE_MS));
    };
    run();
  });

  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
  };
}
