// Who the Mac is talking to (the pure part): folds `connections` into one entry per company, drawn
// as a cloud in front of the board (Cables.tsx).

import type { Connections } from "../../app/data/contracts";

/** A destination nobody talks to any more stays this long before its cloud goes. */
export const DEST_KEEP_S = 12;

/** One cloud per organisation: Google's several ASNs are one cloud. Falls back to the id. */
export function destKey(d: { destination_id: string; org: string | null }): string {
  if (!d.org) return d.destination_id;
  return d.org
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .replace(/\b(inc|llc|ltd|gmbh|corp|corporation|co|company|pbc|limited|plc|sa|ag|bv)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface DestSummary {
  key: string;
  /** Every destination_id folded into this cloud (one organisation can have several ASNs). */
  ids: string[];
  /** For the label. */
  org: string | null;
  countryCode: string | null;
  connections: number;
  /** null when no connection to it has traffic data. */
  bytesPerS: number | null;
}

/** Folds one `connections` into clouds. Local and unknown destinations don't get one. */
export function summarise(c: Connections) {
  const info = new Map(c.destinations.map((d) => [d.destination_id, d]));
  const dests = new Map<string, DestSummary>();
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  for (const conn of c.connections) {
    const d = info.get(conn.destination_id);
    if (!d || d.destination_id === "local" || d.destination_id === "unknown") continue;
    const key = destKey(d);
    const s = dests.get(key) ?? { key, ids: [] as string[], org: d.org, countryCode: d.country_code, connections: 0, bytesPerS: null };
    if (!s.ids.includes(d.destination_id)) s.ids.push(d.destination_id);
    s.connections++;
    s.bytesPerS = add(s.bytesPerS, conn.bytes_per_s);
    dests.set(key, s);
  }
  return dests;
}

