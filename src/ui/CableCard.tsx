// The card by the pointer for a cable or a company's cloud: what's moving, in one sentence.

import type { CityStore } from "../app/data/cityStore";
import type { CableHit } from "../world/board/Cables";
import type { Flow } from "../world/plan/partPlan";
import { DISTRICT_LABEL } from "../world/draw/theme";
import { formatRate } from "./format";

export function flowText(f: Flow, nameOf: (pid: number) => string | undefined): { title: string; sub: string } {
  const who = f.district ? DISTRICT_LABEL[f.district] : "";
  const top = f.topPid != null ? nameOf(f.topPid) : undefined;
  const mostly = top ? `Mostly ${top}. Click to see it.` : "";
  const still = f.level === 0;
  switch (f.kind) {
    case "cpu":
      return { title: `${who} to the processor`, sub: still ? "Hardly any work right now." : `Using ${f.amount < 10 ? "under 0.1" : (f.amount / 100).toFixed(1)} cores. ${mostly}` };
    case "disk":
      return { title: f.back ? `Storage to ${who}` : `${who} to storage`, sub: still ? "Nothing being read or written." : `${f.back ? "Reading" : "Writing"} ${formatRate(f.amount)}. ${mostly}` };
    case "network":
      return { title: `${who} and the network`, sub: still ? "Nothing being sent or received." : `Moving ${formatRate(f.amount)}. ${mostly}` };
    case "power":
      return { title: `Power for the ${f.to === "cpu" ? "processor" : "graphics"}`, sub: f.amount > 0 ? `${f.amount.toFixed(1)} W` : "No reading." };
  }
}

export function CableCard({ store, cable }: { store: CityStore; cable: { hit: CableHit; x: number; y: number } | null }) {
  if (!cable) return null;
  const { hit, x, y } = cable;
  const { title, sub } =
    hit.kind === "flow"
      ? flowText(hit.flow, (pid) => store.processes.get(pid)?.name)
      : {
          title: hit.summary.org ?? hit.summary.key,
          sub: `${hit.summary.connections} connection${hit.summary.connections === 1 ? "" : "s"}${hit.summary.countryCode ? `, in ${country(hit.summary.countryCode)}` : ""}${hit.summary.bytesPerS ? `, moving ${formatRate(hit.summary.bytesPerS)}` : ""}.`,
        };
  return (
    <div className="panel hover-card" style={{ left: Math.min(x + 16, window.innerWidth - 280), top: Math.min(y + 16, window.innerHeight - 90) }}>
      <div className="hover-name">{title}</div>
      <div className="hover-sub">{sub}</div>
    </div>
  );
}

function country(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
