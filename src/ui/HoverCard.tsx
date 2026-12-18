// Small card next to the cursor for the building under it: name, district, memory, CPU.

import { useEffect, useState } from "react";
import type { CityStore } from "../app/cityStore";
import { DISTRICT_LABEL } from "../world/Ground";
import { formatBytes, formatCpu } from "./format";

export interface Hover {
  pid: number;
  x: number;
  y: number;
}

export function HoverCard({ store, hover }: { store: CityStore; hover: Hover | null }) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!hover) return;
    const id = window.setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [hover]);

  const p = hover ? store.processes.get(hover.pid) : undefined;
  if (!hover || !p) return null;
  const left = Math.min(hover.x + 16, window.innerWidth - 280);
  const top = Math.min(hover.y + 16, window.innerHeight - 120);
  const district = DISTRICT_LABEL[p.district].toLowerCase();

  return (
    <div className="panel hover-card" style={{ left, top }}>
      <div className="hover-name">{p.name}</div>
      <div className="hover-sub">
        {district} district{p.group_id !== p.pid && store.processes.get(p.group_id) ? ` · part of ${store.processes.get(p.group_id)!.name}` : ""}
      </div>
      {(p.memory_bytes != null || p.cpu_percent != null) && (
        <div className="hover-nums num">
          {p.memory_bytes != null && <span>{formatBytes(p.memory_bytes)}</span>}
          {p.cpu_percent != null && <span>{formatCpu(p.cpu_percent)}</span>}
        </div>
      )}
      {p.restricted && <div className="hover-sub">Some details need admin rights to read.</div>}
    </div>
  );
}
