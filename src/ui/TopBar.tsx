// The bar above the city: the name, the whole machine in four numbers, and the switches.
// Re-renders 4 times a second.

import type { CityStore } from "../app/cityStore";
import { setNoticesOn, useNoticesOn } from "../app/settings";
import { formatBytes } from "./format";
import { useEvery } from "./useEvery";

export function TopBar({ store, labels, onLabels, watching, onWatches }: { store: CityStore; labels: boolean; onLabels: () => void; watching: boolean; onWatches: () => void }) {
  useEvery(250);
  const noticesOn = useNoticesOn();
  let cpu = 0;
  let mem = 0;
  let threads = 0;
  for (const p of store.processes.values()) {
    cpu += p.cpu_percent ?? 0;
    mem += p.memory_bytes ?? 0;
    threads += p.threads ?? 0;
  }
  const pressure = store.memoryPressure;
  return (
    <header className="bar">
      <h1 className="mark">underground</h1>
      <div className="bar-stats">
        <Stat value={store.processes.size.toLocaleString()} label="processes" />
        <Stat value={threads.toLocaleString()} label="threads" />
        <Stat value={(cpu / 100).toFixed(1)} label="cores busy" />
        <Stat value={formatBytes(mem)} label="in memory" />
        {pressure !== "normal" && <span className={`bar-pressure ${pressure}`}>{pressure === "warn" ? "Memory is getting tight." : "Memory is nearly full."}</span>}
      </div>
      <nav className="bar-nav">
        <button aria-pressed={labels} onClick={onLabels}>
          Labels
        </button>
        <button aria-pressed={noticesOn} onClick={() => setNoticesOn(!noticesOn)}>
          Notices
        </button>
        <button aria-pressed={watching} onClick={onWatches}>
          Watches
        </button>
      </nav>
    </header>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <span className="bar-stat">
      <span className="num">{value}</span> {label}
    </span>
  );
}
