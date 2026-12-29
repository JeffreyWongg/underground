// What's written in the corners of the drawing. The city fills the window; the name and one
// sentence about the whole Mac sit top left, the switches top right, the busiest processes bottom
// left (numbered like their markers on the drawing) and what just happened bottom right. Numbers
// about one neighbourhood or part are on its own label instead (world/Labels.tsx).

import { useEffect, useReducer } from "react";
import type { CityStore } from "../app/data/cityStore";
import type { Busiest } from "../app/data/busiest";
import type { District, ProcessRecord } from "../app/data/contracts";
import type { Selection } from "../app/data/selection";
import { setNoticesOn, useNoticesOn } from "../app/data/settings";
import { cameraBus } from "../world/camera/camera";
import { formatBytes } from "./format";
import type { Rewind } from "../app/data/rewind";
import { Share } from "./Share";
import { clockLabel } from "./timelinePlan";
import { useEvery } from "./useEvery";

const LINES = 5;

export function Heading({ store }: { store: CityStore }) {
  useEvery(500);
  let cpu = 0;
  for (const p of store.processes.values()) cpu += p.cpu_percent ?? 0;
  const v = store.vitals;
  const cores = v?.cpu_cores?.length;
  const busy = (cpu / 100).toFixed(1);
  const memory = v?.memory_used_bytes != null && v.memory_total_bytes ? ` and ${formatBytes(v.memory_used_bytes)} of ${Math.round(v.memory_total_bytes / 1024 ** 3)} GB of memory` : "";
  const pressure = store.memoryPressure;
  const past = store.pastAt;
  return (
    <header className="heading">
      <h1>underground</h1>
      {past != null && <p className="then">{clockLabel(past, Date.now())}</p>}
      <p>
        {store.processes.size.toLocaleString()} processes {past == null ? "are" : "were"} using {busy}
        {cores ? ` of ${cores}` : ""} cores{memory}.
        {pressure !== "normal" && <strong className={pressure}> {pressure === "warn" ? "Memory is getting tight." : "Memory is nearly full."}</strong>}
      </p>
      <p className="quiet">Taller means more memory, wider more threads, more coloured in more CPU.</p>
    </header>
  );
}

export function Switches({ store, rewind, labels, onLabels, watching, onWatches }: { store: CityStore; rewind: Rewind; labels: boolean; onLabels: () => void; watching: boolean; onWatches: () => void }) {
  const noticesOn = useNoticesOn();
  return (
    <nav className="switches">
      <button aria-pressed={labels} onClick={onLabels}>
        Labels
      </button>
      <button aria-pressed={noticesOn} onClick={() => setNoticesOn(!noticesOn)}>
        Notices
      </button>
      <button aria-pressed={watching} onClick={onWatches}>
        Watches
      </button>
      <Share store={store} rewind={rewind} labelsShown={labels} />
    </nav>
  );
}

const ink = (d: District | null) => (d ? `var(--hue-${d})` : "var(--ink)");

export function BusiestNote({ store, busiest, selected, onSelect }: { store: CityStore; busiest: Busiest; selected: Selection | null; onSelect: (s: Selection) => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => busiest.subscribe(redraw), [busiest]);
  return (
    <section className="note busiest">
      <h2>Busiest</h2>
      <ol>
        {busiest.list.map(({ pid, cpu }, i) => {
          const p = store.processes.get(pid);
          if (!p) return null;
          return (
            <li key={pid}>
              <button
                className={selected?.kind === "building" && selected.pid === pid ? "on" : ""}
                onClick={() => {
                  onSelect({ kind: "building", pid });
                  cameraBus.fly([{ target: "building", id: pid }]);
                }}
              >
                <span className="marker" style={{ borderColor: ink(p.district) }}>
                  {i + 1}
                </span>
                <span className="name">
                  {p.name}
                  {owner(p, store) && <span className="quiet"> in {owner(p, store)}</span>}
                </span>
                <span className="num">{cpu < 10 ? cpu.toFixed(1) : Math.round(cpu)}%</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The app a process works for, when its own name doesn't already say so: "node in Code". */
function owner(p: ProcessRecord, store: CityStore): string | null {
  const app = p.group_id !== p.pid ? store.processes.get(p.group_id)?.name : undefined;
  return app && app !== p.name && !p.name.startsWith(app) ? app : null;
}

export function JustNow({ store, onSelect }: { store: CityStore; onSelect: (s: Selection) => void }) {
  useEvery(500);
  const now = store.log.now();
  const lines = store.log.lines.slice(0, LINES);
  if (!lines.length) return null;
  return (
    <section className="note just-now">
      <h2>{store.pastAt == null ? "Just now" : "Just before"}</h2>
      <ul>
        {lines.map((l) => {
          const live = l.pid != null && store.processes.has(l.pid);
          const inside = (
            <>
              <span className="name" style={{ fontWeight: l.serious ? 600 : undefined }}>
                {l.text}
                {l.times > 1 && ` ${l.times} times`}
              </span>
              <span className="num quiet">{ago(now - l.at)}</span>
            </>
          );
          return (
            <li key={l.id}>
              {live ? (
                <button
                  onClick={() => {
                    onSelect({ kind: "building", pid: l.pid! });
                    cameraBus.fly([{ target: "building", id: l.pid! }]);
                  }}
                >
                  {inside}
                </button>
              ) : (
                <div>{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ago(s: number): string {
  if (s < 5) return "now";
  if (s < 60) return `${Math.floor(s)} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}
