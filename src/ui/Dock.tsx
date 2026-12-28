// The dock under the city: the same machine as flat, live tables, in the same colours. Districts,
// the busiest processes, what just happened, and the Mac itself. Every row that stands for
// something in the city takes you to it. Re-renders twice a second.

import type { ReactNode } from "react";
import type { CityStore } from "../app/cityStore";
import { DISTRICTS, type District } from "../app/contracts";
import type { Selection } from "../app/selection";
import { DISTRICT_HUE, DISTRICT_LABEL } from "../world/theme";
import { cameraBus } from "../world/camera";
import { formatBytes } from "./format";
import { useEvery } from "./useEvery";

const ROWS = 7;

export function Dock({ store, selected, onSelect }: { store: CityStore; selected: Selection | null; onSelect: (s: Selection) => void }) {
  useEvery(500);
  const totals = new Map(DISTRICTS.map((d) => [d, { n: 0, cpu: 0, mem: 0 }]));
  for (const p of store.processes.values()) {
    const t = totals.get(p.district)!;
    t.n++;
    t.cpu += p.cpu_percent ?? 0;
    t.mem += p.memory_bytes ?? 0;
  }
  const busiest = [...store.processes.values()].sort((a, b) => (b.cpu_percent ?? 0) - (a.cpu_percent ?? 0)).slice(0, ROWS);
  const now = performance.now() / 1000;
  const open = (pid: number) => {
    onSelect({ kind: "building", pid });
    cameraBus.fly([{ target: "building", id: pid }]);
  };

  return (
    <footer className="dock">
      <Pane title="Districts" note={["processes", "CPU", "memory"]} cols="districts">
        {DISTRICTS.map((d) => {
          const t = totals.get(d)!;
          return (
            <Row key={d} district={d} onClick={() => cameraBus.fly([{ target: "district", id: d }])}>
              <span>{DISTRICT_LABEL[d]}</span>
              <span className="num">{t.n}</span>
              <Load percent={t.cpu} of={400} hue={DISTRICT_HUE[d]} />
              <span className="num">{formatBytes(t.mem)}</span>
            </Row>
          );
        })}
      </Pane>
      <Pane title="Busiest" note={["CPU"]} cols="busiest">
        {busiest.map((p) => (
          <Row key={p.pid} district={p.district} on={selected?.kind === "building" && selected.pid === p.pid} onClick={() => open(p.pid)}>
            <span>{p.name}</span>
            <Load percent={p.cpu_percent ?? 0} of={100} hue={DISTRICT_HUE[p.district]} />
          </Row>
        ))}
      </Pane>
      <Pane title="Recent" note={[]} cols="recent">
        {store.log.lines.length === 0 && <p className="dock-empty">Nothing yet. Open an app and it shows up here.</p>}
        {store.log.lines.slice(0, ROWS).map((l) => (
          <Row key={l.id} district={l.district} onClick={l.pid != null && store.processes.has(l.pid) ? () => open(l.pid!) : undefined}>
            <span className={l.serious ? "strong" : ""}>
              {l.text}
              {l.times > 1 && <span className="num dim"> ×{l.times}</span>}
            </span>
            <span className="num dim">{ago(now - l.at)}</span>
          </Row>
        ))}
      </Pane>
      <Mac store={store} />
    </footer>
  );
}

function Pane({ title, note, cols, children }: { title: string; note: string[]; cols: string; children: ReactNode }) {
  return (
    <section className={`pane ${cols}`}>
      <div className="pane-row pane-head">
        <h2>{title}</h2>
        {note.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      {children}
    </section>
  );
}

function Row({ district, on, onClick, children }: { district: District | null; on?: boolean; onClick?: () => void; children: ReactNode }) {
  const style = { borderLeftColor: district ? DISTRICT_HUE[district] : "var(--muted)" };
  return onClick ? (
    <button className={`pane-row${on ? " on" : ""}`} style={style} onClick={onClick}>
      {children}
    </button>
  ) : (
    <div className="pane-row" style={style}>
      {children}
    </div>
  );
}

/** A CPU figure with a thin bar in its district's hue. */
function Load({ percent, of, hue }: { percent: number; of: number; hue: string }) {
  return (
    <span className="load">
      <span className="load-bar">
        <span style={{ width: `${Math.min(100, (percent / of) * 100)}%`, background: hue }} />
      </span>
      <span className="num">{percent < 10 ? percent.toFixed(1) : Math.round(percent)}%</span>
    </span>
  );
}

/** The machine itself. Rows macOS (or a fixture) gives no number for are left out. */
function Mac({ store }: { store: CityStore }) {
  const v = store.vitals;
  const cores = v?.cpu_cores ?? [];
  const facts: Array<[string, string]> = [];
  if (v?.cpu_temp_c != null) facts.push(["Processor", `${Math.round(v.cpu_temp_c)} °C`]);
  if (v?.cpu_power_w != null) facts.push(["Power", `${(v.cpu_power_w + (v.gpu_power_w ?? 0)).toFixed(1)} W`]);
  if (v?.memory_used_bytes != null && v.memory_total_bytes != null) facts.push(["Memory", `${formatBytes(v.memory_used_bytes)} of ${formatBytes(v.memory_total_bytes)}`]);
  if (v?.disk_free_bytes != null) facts.push(["Disk free", formatBytes(v.disk_free_bytes)]);
  if (v?.battery_percent != null) facts.push(["Battery", `${v.battery_percent}%${v.on_charger ? ", charging" : ""}`]);
  return (
    <section className="pane mac">
      <div className="pane-row pane-head">
        <h2>This Mac</h2>
      </div>
      {cores.length > 0 && (
        <div className="cores" title="Each processor core's load. Efficiency cores are the short ones.">
          {cores.map((c, i) => (
            <span key={i} className={`core ${c.kind}`}>
              <span style={{ height: `${Math.max(3, c.percent)}%` }} />
            </span>
          ))}
        </div>
      )}
      {facts.map(([k, val]) => (
        <div key={k} className="pane-row">
          <span>{k}</span>
          <span className="num">{val}</span>
        </div>
      ))}
      {!v && <p className="dock-empty">Sample data: no sensors.</p>}
    </section>
  );
}

function ago(s: number): string {
  if (s < 2) return "now";
  if (s < 60) return `${Math.floor(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}
