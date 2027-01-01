// Fixtures only: a plain browser has no collector to ask for `why_chain`, so the fixtures get a
// short chain from what the store knows (what it's doing, a build it's part of, who started it).
// The real chains are built in Rust by the guide (src-tauri/src/guide/why.rs).

import type { CityStore } from "../data/cityStore";
import type { WhyStop } from "../data/contracts";
import { formatBytes, formatCpu, formatDuration } from "../../ui/format";

export function fixtureWhy(store: CityStore, target: "building" | "event", id: number | string): WhyStop[] {
  if (target === "event") {
    const s = store.eventSubjects.get(String(id));
    if (!s) return [];
    const first: WhyStop = { target: "event", id, text: s.type === "crash" ? "It crashed and macOS wrote a crash report" : `A ${s.type.replace(/_/g, " ")} happened here` };
    return s.pid != null && store.processes.has(s.pid) ? [first, ...fixtureWhy(store, "building", s.pid)] : [first];
  }
  const pid = Number(id);
  const p = store.processes.get(pid);
  if (!p) return [];
  const facts: string[] = [];
  if (p.cpu_percent != null && p.cpu_percent >= 1) facts.push(`using ${formatCpu(p.cpu_percent)}`);
  if (p.memory_bytes != null) facts.push(`holding ${formatBytes(p.memory_bytes)} of memory`);
  const stops: WhyStop[] = [{ target: "building", id: pid, text: facts.length ? `${p.name} is ${facts.join(" and ")}` : `${p.name} is idle right now` }];
  const rest = [...store.processes.values()].filter((q) => q.group_id === pid && q.pid !== pid && q.memory_bytes != null);
  const sum = rest.reduce((a, q) => a + q.memory_bytes!, 0);
  if (p.group_id === pid && rest.length && p.memory_bytes != null && sum >= p.memory_bytes)
    stops.push({ target: "building", id: pid, text: `With its ${rest.length} other process${rest.length === 1 ? "" : "es"}, it holds ${formatBytes(p.memory_bytes + sum)} of memory` });
  // A build it's part of (itself or an ancestor).
  for (let cur: number | undefined = pid, n = 0; cur != null && n < 32; cur = store.processes.get(cur)?.ppid, n++) {
    const b = store.builds.get(cur);
    if (b && b.finishedAt == null) {
      stops.push({ target: "building", id: cur, text: cur === pid ? `This is a ${b.tool} build` : `Part of a ${b.tool} build` });
      break;
    }
    if (cur <= 1) break;
  }
  const parent = p.ppid > 1 ? store.processes.get(p.ppid) : undefined;
  if (parent) stops.push({ target: "building", id: parent.pid, text: `Started by ${parent.name}` });
  const app = store.processes.get(p.group_id);
  if (app && app.pid !== pid && app.pid !== parent?.pid) stops.push({ target: "building", id: app.pid, text: `Part of ${app.name}` });
  // As the real one says it: every app is started by launchd, so that explains nothing.
  if (!parent && p.kind === "app") stops.push({ target: "building", id: pid, text: p.started_at_unix_s ? `Opened ${formatDuration(Date.now() / 1000 - p.started_at_unix_s)} ago` : "Opened as an app of its own" });
  else if (!parent) stops.push({ target: "district", id: p.district, text: `Started by launchd; it lives in the ${p.district} district` });
  return stops;
}
