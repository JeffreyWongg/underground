// Top-left HUD: what the city is showing right now, in plain words. Re-renders 4 times a second.

import { useEffect, useState } from "react";
import type { CityStore } from "../app/cityStore";
import { setNoticesOn, useNoticesOn } from "../app/settings";
import { formatBytes } from "./format";

export function Hud({ store, onWatches }: { store: CityStore; onWatches: () => void }) {
  const [, setN] = useState(0);
  const noticesOn = useNoticesOn();
  useEffect(() => {
    const id = window.setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);

  let cpu = 0;
  let mem = 0;
  for (const p of store.processes.values()) {
    cpu += p.cpu_percent ?? 0;
    mem += p.memory_bytes ?? 0;
  }
  const pressure = store.memoryPressure;

  return (
    <div className="panel hud">
      <div className="hud-title">Underground</div>
      <div className="hud-stats">
        <Stat value={store.processes.size.toLocaleString()} label="processes" />
        <Stat value={(cpu / 100).toFixed(1)} label="cores busy" />
        <Stat value={formatBytes(mem)} label="in memory" />
      </div>
      {pressure !== "normal" && (
        <div className={`hud-pressure ${pressure}`}>
          {pressure === "warn" ? "Memory is getting tight." : "Memory is nearly full."}
        </div>
      )}
      <div className="hud-legend">Taller means more memory, wider means more threads. Brighter windows mean more CPU.</div>
      <div className="hud-links">
        <button className="hud-notices" aria-pressed={noticesOn} onClick={() => setNoticesOn(!noticesOn)}>
          {noticesOn ? "Notices are on. Mute" : "Notices are muted. Turn on"}
        </button>
        <button className="hud-notices" onClick={onWatches}>
          Watches
        </button>
      </div>
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="stat">
      <span className="num">{value}</span>
      <span className="label">{label}</span>
    </div>
  );
}
