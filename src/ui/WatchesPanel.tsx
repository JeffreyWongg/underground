// Watches (PLAN.md Part 3): a small form ("tell me when...") and the list of what's being watched.
// Opens on the right, where the inspect panel goes; only one of the two is open at a time.

import { useEffect, useState } from "react";
import type { CityStore } from "../app/data/cityStore";
import type { Watch } from "../app/data/contracts";
import { createWatch, EVENTS, KINDS, listWatches, newDraft, removeWatch, takesApp, toLabel, windowWords, type Draft, type Kind } from "../app/data/watches";
import { formatDuration } from "./format";

const say = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "That didn't work.");

export function WatchesPanel({ store, onClose }: { store: CityStore; onClose: () => void }) {
  const [watches, setWatches] = useState<Watch[] | null>(null);
  const [draft, setDraft] = useState<Draft>(() => newDraft("upload"));
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setN] = useState(0);
  // Read once on opening; apps that start later can still be typed.
  const [apps] = useState(() => {
    const names = new Set<string>();
    for (const p of store.processes.values()) if (p.pid === p.group_id && p.kind !== "system" && p.kind !== "restricted") names.add(p.name);
    return [...names].sort((a, b) => a.localeCompare(b));
  });

  useEffect(() => {
    listWatches().then(setWatches, (e) => setProblem(say(e)));
    const id = window.setInterval(() => setN((n) => n + 1), 1000); // "last fired ... ago"
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      clearInterval(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const change = (d: Partial<Draft>) => {
    setDraft({ ...draft, ...d });
    setProblem(null);
  };
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await f();
      setWatches(await listWatches());
    } catch (e) {
      setProblem(say(e));
    }
    setBusy(false);
  };

  const k = KINDS[draft.kind];
  const units = Object.keys(k.units);
  const valid = draft.kind === "event" || draft.amount > 0;
  return (
    <div className="panel inspect watches">
      <button className="inspect-close" onClick={onClose} aria-label="Close">
        ×
      </button>
      <div className="inspect-name">Watches</div>
      <div className="inspect-sub">Pick something and the city tells you when it happens.</div>
      <form
        className="watch-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) run(() => createWatch(draft));
        }}
      >
        <label>
          <span className="label">What</span>
          <select value={draft.kind} onChange={(e) => (setDraft(newDraft(e.target.value as Kind, draft.app)), setProblem(null))}>
            {(Object.keys(KINDS) as Kind[]).map((id) => (
              <option key={id} value={id}>
                {KINDS[id].label}
              </option>
            ))}
          </select>
        </label>
        {draft.kind === "event" && (
          <label>
            <span className="label">Which</span>
            <select value={draft.event} onChange={(e) => change({ event: e.target.value })}>
              {Object.entries(EVENTS).map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        )}
        {takesApp(draft) && (
          <label>
            <span className="label">App</span>
            <input list="watch-apps" value={draft.app} placeholder="Any app" onChange={(e) => change({ app: e.target.value })} />
            <datalist id="watch-apps">
              {apps.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </label>
        )}
        {units.length > 0 && (
          <label>
            <span className="label">{draft.kind === "battery" ? "Below" : "More than"}</span>
            <span className="watch-amount">
              <input
                className="num"
                type="number"
                min="0"
                step="any"
                value={Number.isFinite(draft.amount) ? draft.amount : ""}
                onChange={(e) => change({ amount: e.target.valueAsNumber })}
              />
              {units.length > 1 ? (
                <select aria-label="Unit" value={draft.unit} onChange={(e) => change({ unit: e.target.value })}>
                  {units.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              ) : (
                <span className="watch-unit">{units[0]}</span>
              )}
            </span>
          </label>
        )}
        {k.windows.length > 1 && (
          <label>
            <span className="label">Over</span>
            <select value={draft.window_s ?? "now"} onChange={(e) => change({ window_s: e.target.value === "now" ? null : Number(e.target.value) })}>
              {k.windows.map((w) => (
                <option key={w ?? "now"} value={w ?? "now"}>
                  {w == null ? "Right now" : windowWords(w)}
                </option>
              ))}
            </select>
          </label>
        )}
        {valid && <div className="watch-label">{toLabel(draft)}</div>}
        {problem && <div className="inspect-note heat">{problem}</div>}
        <button className="why-button" type="submit" disabled={!valid || busy}>
          Watch for this
        </button>
      </form>
      {watches && watches.length > 0 && (
        <ul className="watch-list">
          {watches.map((w) => {
            const at = store.watchFiredAt.get(w.watch_id);
            return (
              <li key={w.watch_id}>
                <div>
                  {w.label}
                  {at != null && <div className="inspect-sub">Happened {formatDuration((Date.now() - at) / 1000)} ago</div>}
                </div>
                <button disabled={busy} onClick={() => run(() => removeWatch(w.watch_id))} aria-label={`Remove: ${w.label}`}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {watches?.length === 0 && <div className="inspect-sub watch-empty">Nothing is being watched yet.</div>}
    </div>
  );
}
