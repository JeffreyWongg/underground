// Labels with pointers (labelPlan.ts says where). Page elements over the canvas, so
// they're sharp at any zoom; their words are re-read twice a second and their places every frame
// the camera moves.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CityStore } from "../../app/data/cityStore";
import { DISTRICTS } from "../../app/data/contracts";
import type { Busiest } from "../../app/data/busiest";
import type { FocusTarget } from "../camera/camera";
import { cameraBus } from "../camera/camera";
import type { CityRenderer } from "./cityRenderer";
import { arrange, type Anchor } from "../plan/labelPlan";
import { PARTS, PART_LIST, coreLoads } from "../plan/partPlan";
import { DISTRICT_LABEL, PART_LABEL, type Part } from "../draw/theme";
import { formatBytes, formatCpu, formatRate } from "../../ui/format";
import { useEvery } from "../../ui/useEvery";

interface Item {
  key: string;
  title: string;
  sub: string;
  color: string;
  fly: FocusTarget;
}

/** One plain line for a part, from real readings only. */
export function partText(part: Part, store: CityStore): string {
  const v = store.vitals;
  switch (part) {
    case "cpu": {
      const c = coreLoads(v);
      if (!c) return `${((sum(store, "cpu_percent") || 0) / 100).toFixed(1)} cores' worth of work`;
      const all = [...c.performance, ...c.efficiency];
      const hard = all.filter((l) => l > 0.6).length;
      return `${all.length} cores, ${hard ? `${hard} working hard` : "taking it easy"}${v?.cpu_temp_c != null ? `, ${Math.round(v.cpu_temp_c)} °C` : ""}`;
    }
    case "memory":
      return v?.memory_used_bytes != null && v.memory_total_bytes ? `${formatBytes(v.memory_used_bytes)} of ${Math.round(v.memory_total_bytes / 1024 ** 3)} GB used` : `${formatBytes(sum(store, "memory_bytes"))} held by apps`;
    case "storage": {
      const io = sum(store, "disk_read_bytes_per_s") + sum(store, "disk_write_bytes_per_s");
      const busy = io > 256 * 1024 ? `moving ${formatRate(io)}` : "";
      const free = v?.disk_free_bytes != null ? `${formatBytes(v.disk_free_bytes)} free` : "";
      return [free, busy].filter(Boolean).join(", ") || "quiet";
    }
    case "gpu":
      return v?.gpu_power_w != null ? `using ${v.gpu_power_w.toFixed(1)} W` : "no reading";
    case "battery":
      return v?.battery_percent != null ? `${Math.round(v.battery_percent)}%${v.on_charger ? ", charging" : ""}` : "no reading";
    case "network": {
      const c = store.connections;
      if (!c) return "no traffic seen yet";
      const bps = c.connections.reduce((a, x) => a + (x.destination_id === "local" ? 0 : (x.bytes_per_s ?? 0)), 0);
      return bps > 1024 ? `moving ${formatRate(bps)}` : "quiet";
    }
  }
}

function sum(store: CityStore, k: "cpu_percent" | "memory_bytes" | "disk_read_bytes_per_s" | "disk_write_bytes_per_s"): number {
  let t = 0;
  for (const p of store.processes.values()) t += p[k] ?? 0;
  return t;
}

function itemsOf(store: CityStore): Item[] {
  const n = new Map<string, number>();
  const cpu = new Map<string, number>();
  const mem = new Map<string, number>();
  for (const p of store.processes.values()) {
    n.set(p.district, (n.get(p.district) ?? 0) + 1);
    cpu.set(p.district, (cpu.get(p.district) ?? 0) + (p.cpu_percent ?? 0));
    mem.set(p.district, (mem.get(p.district) ?? 0) + (p.memory_bytes ?? 0));
  }
  const building = new Map<string, string>();
  for (const b of store.builds.values()) {
    const d = store.processes.get(b.pid)?.district;
    if (b.finishedAt == null && d) building.set(d, b.tool);
  }
  return [
    ...DISTRICTS.filter((d) => n.has(d)).map((d) => ({
      key: d as string,
      title: DISTRICT_LABEL[d],
      sub: building.has(d) ? `${building.get(d)} is building` : `${n.get(d)} running, ${Math.round(cpu.get(d)!)}% CPU, ${formatBytes(mem.get(d)!)}`,
      color: `var(--hue-${d})`,
      fly: { target: "district", id: d } as FocusTarget,
    })),
    ...PART_LIST.map((k) => ({ key: k as string, title: PART_LABEL[k], sub: partText(k, store), color: `var(--part-${k})`, fly: { target: "part", id: k } as FocusTarget })),
  ];
}

export interface LabelEls {
  labels: Map<string, HTMLElement>;
  lines: Map<string, SVGPathElement>;
  dots: Map<string, SVGCircleElement>;
  clouds: Map<string, HTMLElement>;
  markers: Map<number, HTMLElement>;
  /** The name tag of the building that's open or being shown. */
  picked: Map<number, HTMLElement>;
}
export const emptyEls = (): LabelEls => ({ labels: new Map(), lines: new Map(), dots: new Map(), clouds: new Map(), markers: new Map(), picked: new Map() });

/** Inside the canvas: keeps the page elements where the camera sees their places. */
export function LabelRig({ renderer, els }: { renderer: CityRenderer; els: RefObject<LabelEls> }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    const e = els.current;
    if (!renderer.ready) return;
    const project = (x: number, y: number, z: number) => {
      v.set(x, y, z).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, seen: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 };
    };
    const b = renderer.board;
    const corners = [[b.x0, b.z0], [b.x1, b.z0], [b.x0, b.z1], [b.x1, b.z1]].map(([x, z]) => project(x, 0, z));
    const boardX: [number, number] = [Math.min(...corners.map((c) => c.x)), Math.max(...corners.map((c) => c.x))];
    // The city has reached the corner notes: they turn into cards so they stay readable.
    const close = String(boardX[0] < 60 || boardX[1] > size.width - 60 || Math.min(...corners.map((c) => c.y)) < 90);
    if (document.documentElement.dataset.close !== close) document.documentElement.dataset.close = close;
    if (!e.labels.size) return;
    const anchors: Anchor[] = [];
    for (const key of e.labels.keys()) {
      const part = PARTS[key as Part];
      if (part) anchors.push({ key, ...project((part.x0 + part.x1) / 2, key === "cpu" ? 5 : 2.4, (part.z0 + part.z1) / 2) });
      else {
        const r = renderer.regions.find((q) => q.district === key);
        if (r) anchors.push({ key, ...project((r.x0 + r.x1) / 2, 1.5, (r.z0 + r.z1) / 2) });
      }
    }
    const byKey = new Map(anchors.map((a) => [a.key, a]));
    for (const s of arrange(anchors, size.width, size.height, boardX, 118, 186)) {
      const el = e.labels.get(s.key)!;
      const a = byKey.get(s.key)!;
      const line = e.lines.get(s.key);
      const dot = e.dots.get(s.key);
      el.dataset.side = s.side;
      const show = s.side !== "over" || a.seen;
      el.style.visibility = show ? "visible" : "hidden";
      const [sx, sy] = s.side === "left" ? ["-100%", "-50%"] : s.side === "right" ? ["0", "-50%"] : ["-50%", "-100%"];
      el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(${sx}, ${sy})`;
      if (line && dot) {
        const on = s.side !== "over";
        line.style.display = dot.style.display = on ? "" : "none";
        if (on) {
          const x0 = s.x + (s.side === "left" ? 7 : -7);
          const y0 = s.y - 9;
          const mx = (x0 + a.x) / 2;
          line.setAttribute("d", `M${x0} ${y0} C${mx} ${y0 - 4} ${mx + (a.x - mx) * 0.3} ${a.y - 6} ${a.x} ${a.y}`);
          dot.setAttribute("cx", String(a.x));
          dot.setAttribute("cy", String(a.y));
        }
      }
    }
    for (const [pid, el] of [...e.markers, ...e.picked]) {
      const at = renderer.siteOf(pid);
      const p = at && project(at.x, at.height + renderer.crownHeight(pid) + 0.6, at.z);
      el.style.visibility = p?.seen ? "visible" : "hidden";
      if (p) el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    for (const [key, el] of e.clouds) {
      const c = renderer.clouds.find((q) => q.key === key);
      const p = c && project(c.at[0], 0.6, c.at[1]);
      el.style.visibility = c && c.scale > 0.4 && p?.seen ? "visible" : "hidden";
      if (p) el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
    }
  });
  return null;
}

/** Over the canvas: the labels themselves. */
export function Labels({ store, renderer, els, busiest, onOpen, picked }: { store: CityStore; renderer: CityRenderer; els: RefObject<LabelEls>; busiest: Busiest; onOpen: (pid: number) => void; picked: number | null }) {
  const [items, setItems] = useState<Item[]>([]);
  const [clouds, setClouds] = useState<Array<{ key: string; name: string }>>([]);
  const [marked, setMarked] = useState<Array<{ pid: number; district: string }>>([]);
  const last = useRef("");
  useEffect(() => {
    const read = () => {
      const next = itemsOf(store);
      const nc = renderer.clouds.map((c) => ({ key: c.key, name: shortName(c.summary.org ?? c.key) }));
      const nm = busiest.list.map(({ pid }) => ({ pid, district: store.processes.get(pid)?.district ?? "other" }));
      const sig = JSON.stringify([next, nc, nm]);
      if (sig === last.current) return;
      last.current = sig;
      setItems(next);
      setClouds(nc);
      setMarked(nm);
    };
    read();
    const id = window.setInterval(read, 500);
    const off = busiest.subscribe(read);
    return () => {
      clearInterval(id);
      off();
    };
  }, [store, renderer, busiest]);
  const ref = <K, T>(map: Map<K, T>, key: K) => (el: T | null) => void (el ? map.set(key, el) : map.delete(key));
  return (
    <div className="labels">
      <svg aria-hidden="true">
        {items.map((i) => (
          <g key={i.key}>
            <path ref={ref(els.current.lines, i.key)} />
            <circle r="2.6" ref={ref(els.current.dots, i.key)} />
          </g>
        ))}
      </svg>
      {items.map((i) => (
        <button key={i.key} className="label-note" ref={ref<string, HTMLElement>(els.current.labels, i.key)} onClick={() => cameraBus.fly([i.fly])}>
          <b style={{ color: i.color }}>{i.title}</b>
          <span>{i.sub}</span>
        </button>
      ))}
      {picked != null && <PickedTag key={picked} store={store} pid={picked} at={ref<number, HTMLElement>(els.current.picked, picked)} />}
      {marked.map((m, i) => m.pid !== picked && (
        <button key={m.pid} className="marker on-drawing" style={{ borderColor: `var(--hue-${m.district})` }} aria-label={`Busiest, number ${i + 1}`} ref={ref<number, HTMLElement>(els.current.markers, m.pid)} onClick={() => onOpen(m.pid)}>
          {i + 1}
        </button>
      ))}
      {clouds.map((c) => (
        <span key={c.key} className="label-cloud" ref={ref<string, HTMLElement>(els.current.clouds, c.key)}>
          {c.name}
        </span>
      ))}
    </div>
  );
}

/** Names the open building right above its roof, with the two numbers that shape it. */
function PickedTag({ store, pid, at }: { store: CityStore; pid: number; at: (el: HTMLElement | null) => void }) {
  useEvery(500);
  const p = store.processes.get(pid);
  if (!p) return null;
  return (
    <div className="picked" ref={at}>
      <b>{p.name}</b>
      <span>
        {formatBytes(p.memory_bytes)}, {formatCpu(p.cpu_percent)}
      </span>
    </div>
  );
}

/** "Amazon.com, Inc." is "Amazon" on a cloud. */
export function shortName(org: string): string {
  const s = org.replace(/,.*$/, "").replace(/\.com\b/i, "").replace(/\b(inc|llc|ltd|gmbh|corp|corporation|company|pbc|limited|online|technologies)\b\.?/gi, "").trim();
  return s.length > 14 ? `${s.slice(0, 13).trim()}…` : s || org;
}
