// Watches (CONTRACTS.md "Watches"): the form's choices, turned into a rule and a plain sentence,
// and the commands that keep them. In a plain browser (fixtures) they're only kept in memory and
// never fire. Lane: shell.

import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Watch, WatchRule } from "./contracts";

export type Kind = "upload" | "download" | "cpu" | "memory" | "temperature" | "battery" | "build" | "event";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

interface KindInfo {
  label: string;
  metric: WatchRule["metric"];
  /** Unit name -> how much one is in the rule's own unit. The first is the default. */
  units: Record<string, number>;
  amount: number;
  /** Time windows offered, in seconds; null is "right now". The first is the default. */
  windows: Array<number | null>;
  perApp: boolean;
}

export const KINDS: Record<Kind, KindInfo> = {
  upload: { label: "Uploads", metric: "upload_bytes_total", units: { MB, GB }, amount: 100, windows: [600, 60, 3600, 86400], perApp: true },
  download: { label: "Downloads", metric: "download_bytes_total", units: { GB, MB }, amount: 1, windows: [600, 60, 3600, 86400], perApp: true },
  cpu: { label: "CPU", metric: "cpu_percent", units: { "%": 1 }, amount: 100, windows: [300, null, 60, 1800], perApp: true },
  memory: { label: "Memory", metric: "memory_bytes", units: { GB, MB }, amount: 4, windows: [null, 300, 1800], perApp: true },
  temperature: { label: "Processor temperature", metric: "temperature_c", units: { "°C": 1 }, amount: 95, windows: [null, 60, 300], perApp: false },
  battery: { label: "Battery", metric: "battery_percent", units: { "%": 1 }, amount: 20, windows: [null], perApp: false },
  build: { label: "Build length", metric: "build_duration_s", units: { minutes: 60, seconds: 1 }, amount: 5, windows: [null], perApp: false },
  event: { label: "Something happens", metric: "event", units: {}, amount: 0, windows: [null], perApp: false },
};

/** What can happen, as the end of "Tell me when ...". */
export const EVENTS: Record<string, string> = {
  crash: "Something crashes",
  build_finished: "A build finishes",
  container_up: "A Docker container starts",
  container_down: "A Docker container stops",
  memory_pressure_changed: "Memory pressure changes",
  disk_low: "The disk is nearly full",
};

export interface Draft {
  kind: Kind;
  /** An app's name; empty for any. */
  app: string;
  amount: number;
  unit: string;
  window_s: number | null;
  event: string;
}

export function newDraft(kind: Kind, app = ""): Draft {
  const k = KINDS[kind];
  return { kind, app, amount: k.amount, unit: Object.keys(k.units)[0] ?? "", window_s: k.windows[0], event: "crash" };
}

export const takesApp = (d: Draft) => KINDS[d.kind].perApp || (d.kind === "event" && d.event === "crash");

export function windowWords(s: number): string {
  const [n, unit] = s >= 3600 ? [s / 3600, "hour"] : s >= 60 ? [s / 60, "minute"] : [s, "second"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export function toRule(d: Draft): WatchRule {
  const k = KINDS[d.kind];
  const app = takesApp(d) ? d.app.trim() : "";
  return {
    metric: k.metric,
    scope: { pid: null, process_name: app || null, district: null, destination_id: null },
    op: d.kind === "battery" ? "<" : ">",
    value: d.kind === "event" ? null : d.amount * (k.units[d.unit] ?? 1),
    window_s: d.window_s,
    event_type: d.kind === "event" ? d.event : null,
  };
}

/** The watch as one plain sentence. */
export function toLabel(d: Draft): string {
  const who = (takesApp(d) && d.app.trim()) || "Anything";
  const n = `${d.amount}${d.unit === "%" ? "%" : ` ${d.amount === 1 ? d.unit.replace(/s$/, "") : d.unit}`}`;
  const w = d.window_s == null ? null : windowWords(d.window_s);
  switch (d.kind) {
    case "upload":
      return `${who} uploads more than ${n} in ${w}`;
    case "download":
      return `${who} downloads more than ${n} in ${w}`;
    case "cpu":
      return w ? `${who} averages more than ${n} CPU for ${w}` : `${who} goes over ${n} CPU`;
    case "memory":
      return w ? `${who} averages more than ${n} of memory for ${w}` : `${who} uses more than ${n} of memory`;
    case "temperature":
      return w ? `The processor averages more than ${n} for ${w}` : `The processor gets hotter than ${n}`;
    case "battery":
      return `The battery drops below ${n}`;
    case "build":
      return `A build takes longer than ${n}`;
    case "event":
      return d.event === "crash" && d.app.trim() ? `${d.app.trim()} crashes` : EVENTS[d.event];
  }
}

/** Before the same watch may speak again. */
const COOLDOWN_S = 900;
let inMemory: Watch[] = [];
let nextId = 1;

export async function listWatches(): Promise<Watch[]> {
  return isTauri() ? invoke<Watch[]>("list_watches") : [...inMemory];
}

export async function createWatch(d: Draft): Promise<Watch> {
  const args = { label: toLabel(d), rule: toRule(d), cooldown_s: COOLDOWN_S };
  if (isTauri()) return invoke<Watch>("create_watch", args);
  const w = { watch_id: `w${nextId++}`, enabled: true, ...args };
  inMemory.push(w);
  return w;
}

export async function removeWatch(id: string): Promise<void> {
  if (isTauri()) await invoke("remove_watch", { watch_id: id });
  else inMemory = inMemory.filter((w) => w.watch_id !== id);
}
