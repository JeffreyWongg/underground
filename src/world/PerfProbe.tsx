// Dev-only: records frame times and tick-to-frame delay into perfSink during a perf run
// (app/perfRun.ts). Does nothing unless a run is active.

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { CityStore } from "../app/cityStore";
import { perfSink } from "../app/perfRun";

export function PerfProbe({ store }: { store: CityStore }) {
  const last = useRef(0);
  const seen = useRef(-1);
  useFrame(() => {
    const now = performance.now();
    if (perfSink.active && last.current) perfSink.frameMs.push(now - last.current);
    last.current = now;
    // The first frame that sees a new store version is the one that draws that tick.
    if (store.version !== seen.current) {
      seen.current = store.version;
      if (perfSink.active && store.lastAtMs > 0) perfSink.latencyMs.push(Date.now() - store.lastAtMs);
    }
  });
  return null;
}
