// Inspect panel: slides in from the right when a building, a crash's rubble or a
// Docker compound is clicked, and explains it with live numbers. A building's panel also says if
// it's building something or working unusually hard. Esc, the close button or a click on empty
// ground closes it.

import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { CRASH_KEEP_S, type CityStore } from "../app/data/cityStore";
import type { ProcessDetails, ProcessRecord } from "../app/data/contracts";
import type { Selection } from "../app/data/selection";
import { DISTRICT_LABEL } from "../world/draw/theme";
import { formatBytes, formatCpu, formatDuration, formatRate } from "./format";
import { WhyChain } from "./WhyChain";

const REFRESH_MS = 250;
const DETAILS_EVERY_MS = 2000;
const nowS = () => performance.now() / 1000;

/** `shows`: which part of the building this number decides. */
function Row({ label, value, shows }: { label: string; value: string; shows?: string }) {
  return (
    <div className="inspect-row">
      <span className="label">
        {label}
        {shows && <span className="quiet"> ({shows})</span>}
      </span>
      <span className="num">{value}</span>
    </div>
  );
}

/** `process_details` from the collector (children, open files), every couple of seconds while open.
 * null in a plain browser (fixtures) or when the process has gone. */
function useDetails(pid: number | null): ProcessDetails | null {
  const [d, setD] = useState<ProcessDetails | null>(null);
  useEffect(() => {
    setD(null);
    if (pid == null || !isTauri()) return;
    let live = true;
    const get = () =>
      invoke<ProcessDetails>("process_details", { pid })
        .then((r) => live && setD(r))
        .catch(() => live && setD(null));
    get();
    const id = window.setInterval(get, DETAILS_EVERY_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [pid]);
  return d;
}

function BuildingPanel({ store, pid }: { store: CityStore; pid: number }) {
  // Keep the last record, so the panel can still say what it was after the app quits.
  const last = useRef<ProcessRecord | null>(null);
  const live = store.processes.get(pid);
  if (live) last.current = { ...live };
  const p = last.current;
  // Rust only knows about now.
  const now = store.pastAt == null;
  const details = useDetails(live && now ? pid : null);
  if (!p) return <div className="inspect-sub">This app isn't running any more.</div>;

  const parent = p.group_id !== p.pid ? store.processes.get(p.group_id) : undefined;
  let children = details?.children.length;
  if (children == null) {
    children = 0;
    for (const q of store.processes.values()) if (q.ppid === pid) children++;
  }
  const build = store.builds.get(pid);
  const spike = store.spikes.get(pid);
  const started = p.started_at_unix_s;

  return (
    <>
      <div className="inspect-name">{p.name}</div>
      <div className="inspect-sub">
        {DISTRICT_LABEL[p.district]}{parent ? ` · part of ${parent.name}` : ""}
      </div>
      {!live && <div className="inspect-note">{now ? "This app has quit." : "This app wasn't running at this moment."}</div>}
      {build && build.finishedAt == null && (
        <div className="inspect-note heat">Building with {build.tool}, {formatDuration(nowS() - build.startedAt)} so far.</div>
      )}
      {build && build.finishedAt != null && (
        <div className="inspect-note">
          {build.tool} finished{build.durationS != null ? ` in ${formatDuration(build.durationS)}` : ""}
          {build.exitStatus != null && build.exitStatus !== 0 ? `, and failed (exit status ${build.exitStatus})` : ""}.
        </div>
      )}
      {spike && (
        <div className="inspect-note heat">
          {spike.metric === "cpu"
            ? `Working hard: over 90% of a core for ${formatDuration(nowS() - spike.at + 10)}.`
            : `Using a lot of memory: grew past 2 GB ${formatDuration(nowS() - spike.at + 10)} ago.`}
        </div>
      )}
      {live && now && <WhyChain store={store} target="building" id={pid} />}
      <div className="inspect-rows">
        <Row label="Memory" shows="height" value={formatBytes(p.memory_bytes)} />
        <Row label="CPU" shows="colour" value={formatCpu(p.cpu_percent)} />
        <Row label="Threads" shows="width" value={p.threads == null ? "unknown" : String(p.threads)} />
        <Row label="Disk reads" value={formatRate(p.disk_read_bytes_per_s)} />
        <Row label="Disk writes" value={formatRate(p.disk_write_bytes_per_s)} />
        {started != null && <Row label="Running for" value={formatDuration(store.nowMs() / 1000 - started)} />}
        <Row label="Child processes" value={String(children)} />
        {details && <Row label="Open files" value={details.open_files_count == null ? "unknown" : String(details.open_files_count)} />}
        <Row label="Process ID" value={String(p.pid)} />
      </div>
      {p.exe_path && (
        <div className="inspect-path" title={p.exe_path}>
          {p.exe_path}
        </div>
      )}
      {p.restricted && <div className="inspect-sub">macOS keeps some details of this process private without admin rights.</div>}
    </>
  );
}

function CrashPanel({ store, eventId }: { store: CityStore; eventId: string }) {
  const c = store.crashes.get(eventId);
  if (!c) return <div className="inspect-sub">The rubble has been cleared.</div>;
  const ago = nowS() - c.at;
  return (
    <>
      <div className="inspect-name">{c.processName}</div>
      <div className="inspect-note heat">Crashed {formatDuration(ago)} ago.</div>
      <div className="inspect-sub">
        macOS wrote a crash report. The rubble clears in {formatDuration(Math.max(0, CRASH_KEEP_S - ago))}.
      </div>
      {store.pastAt == null && <WhyChain store={store} target="event" id={eventId} />}
      {c.reportPath && (
        <div className="inspect-path" title={c.reportPath}>
          {c.reportPath}
        </div>
      )}
    </>
  );
}

function CompoundPanel({ store, id }: { store: CityStore; id: string }) {
  const c = store.containers.get(id);
  if (!c) return <div className="inspect-sub">This container has stopped.</div>;
  // The newest container_up for it, so "Why?" can explain the compound.
  let upEvent: string | null = null;
  for (const [eid, sub] of store.eventSubjects) if (sub.type === "container_up" && sub.containerId === id) upEvent = eid;
  return (
    <>
      <div className="inspect-name">{c.name}</div>
      <div className="inspect-sub">Docker container</div>
      {c.downAt != null ? (
        <div className="inspect-note">Stopped.</div>
      ) : (
        <div className="inspect-rows">
          <Row label="Image" value={c.image || "unknown"} />
          <Row label="Up for" value={formatDuration(nowS() - c.upAt)} />
          <Row label="Container ID" value={c.id} />
        </div>
      )}
      <div className="inspect-sub">Its processes run inside Docker Desktop's Linux virtual machine, so they aren't buildings of their own.</div>
      {upEvent && store.pastAt == null && <WhyChain store={store} target="event" id={upEvent} />}
    </>
  );
}

export function InspectPanel({ store, selected, onClose }: { store: CityStore; selected: Selection | null; onClose: () => void }) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!selected) return;
    const id = window.setInterval(() => setN((n) => n + 1), REFRESH_MS);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      clearInterval(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [selected, onClose]);

  if (!selected) return null;
  const key = JSON.stringify(selected);
  return (
    <div className="panel inspect" key={key}>
      <button className="inspect-close" onClick={onClose} aria-label="Close">
        ×
      </button>
      {selected.kind === "building" && <BuildingPanel store={store} pid={selected.pid} />}
      {selected.kind === "crash" && <CrashPanel store={store} eventId={selected.eventId} />}
      {selected.kind === "compound" && <CompoundPanel store={store} id={selected.id} />}
    </div>
  );
}
