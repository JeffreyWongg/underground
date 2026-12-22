// Feeds the store from the real collector (CONTRACTS.md events from Rust). Lane: shell.
// Starts with a `resync`, so it never depends on having caught the startup snapshot, and asks
// for another whenever a delta shows a tick gap.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CityStore } from "./cityStore";
import { sendSettings } from "./settings";
import type { CityEvent, Delta, Snapshot, Vitals, Connections, Notice } from "./contracts";

export const canGoLive = () => isTauri();

/** Connects the store to the live collector; returns a function that disconnects. */
export function connectLive(store: CityStore): () => void {
  let stopped = false;
  let resyncing = false;
  const unlisten: UnlistenFn[] = [];
  const resync = () => {
    if (resyncing) return;
    resyncing = true;
    invoke("resync").catch((e) => console.error("resync failed", e));
  };

  (async () => {
    const subs = await Promise.all([
      listen<Snapshot>("snapshot", (e) => {
        resyncing = false;
        store.applySnapshot(e.payload);
      }),
      listen<Delta>("delta", (e) => {
        // Before the first snapshot there's nothing to apply a delta to.
        if (store.lastTick < 0) return resync();
        if (!store.applyDelta(e.payload)) resync();
      }),
      listen<Vitals>("vitals", (e) => store.applyVitals(e.payload)),
      listen<Connections>("connections", (e) => store.applyConnections(e.payload)),
      listen<CityEvent>("city_event", (e) => store.applyCityEvent(e.payload)),
      listen<Notice>("notice", (e) => store.applyNotice(e.payload)),
    ]);
    if (stopped) subs.forEach((u) => u());
    else {
      unlisten.push(...subs);
      resync();
      sendSettings();
    }
  })().catch((e) => console.error("could not connect to the collector", e));

  return () => {
    stopped = true;
    unlisten.forEach((u) => u());
  };
}
