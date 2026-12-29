// The timeline along the bottom of the drawing: a ruler of the last 24 hours. Inked where
// something was saved, blank where the Mac slept or the app was closed, with a mark for each thing
// that happened. Drag it to go back, play it to watch the day go by, "Back to now" to return.

import { useEffect, useMemo, useReducer, useRef, useState, type PointerEvent } from "react";
import type { CityStore } from "../app/data/cityStore";
import { eventText } from "../app/data/cityLog";
import type { Rewind } from "../app/data/rewind";
import { clockLabel, gapText, hourMarks, notable } from "./timelinePlan";

const REFRESH_MS = 5000;
/** Arrow keys move by a minute, with Shift by ten. */
const KEY_MS = 60_000;

export function Timeline({ store, rewind }: { store: CityStore; rewind: Rewind }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => rewind.subscribe(redraw), [rewind]);
  useEffect(() => {
    rewind.refresh();
    const id = window.setInterval(() => rewind.at == null && rewind.refresh(), REFRESH_MS);
    return () => clearInterval(id);
  }, [rewind]);

  // Wiping can't be undone, so it's asked first.
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const id = window.setTimeout(() => setSaid(null), 6000);
    return () => clearTimeout(id);
  }, [said]);
  const wipe = async () => {
    setAsking(false);
    try {
      await rewind.wipe();
      setSaid("History deleted. The timeline starts again from now.");
    } catch (e) {
      setSaid(`Couldn't delete the history: ${e instanceof Error ? e.message : e}.`);
    }
  };
  const card = said ? (
    <div className="timeline-card" role="status">{said}</div>
  ) : null;

  const { from_unix_ms: from, to_unix_ms: to, saved, events } = rewind.range;
  const marks = useMemo(() => notable(events), [events]);
  const width = bar.current?.clientWidth ?? 640;
  if (from == null || to == null || to - from < 10_000) return card && <section className="timeline">{card}</section>;

  const share = (t: number) => `${((t - from) / (to - from)) * 100}%`;
  const timeAt = (e: PointerEvent) => {
    const b = bar.current!.getBoundingClientRect();
    return from + Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * (to - from);
  };
  const past = rewind.at != null;
  const showing = rewind.at ?? to;
  const looked = hover ?? null;
  const near = looked == null ? null : marks.filter((m) => Math.abs(m.at_unix_ms - looked) < ((to - from) / width) * 6).at(-1);
  const text = near ? eventText(near, (pid) => store.processes.get(pid)?.name)?.text : looked != null ? gapText(looked, saved) : null;

  return (
    <section className={`timeline${past ? " past" : ""}`} aria-label="Timeline">
      <button className="timeline-play" onClick={() => (rewind.playing ? rewind.pause() : rewind.play())} aria-label={rewind.playing ? "Pause" : "Play the day"}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          {rewind.playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4 2.5 13 8 4 13.5z" />}
        </svg>
      </button>
      <div
        className="timeline-bar"
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label="Go back in time"
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={showing}
        aria-valuetext={past ? clockLabel(showing, to) : "now"}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          rewind.seek(timeAt(e));
        }}
        onPointerMove={(e) => {
          setHover(timeAt(e));
          if (e.buttons & 1) rewind.seek(timeAt(e));
        }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          const way = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
          if (!way) return;
          e.preventDefault();
          rewind.seek(showing + way * KEY_MS * (e.shiftKey ? 10 : 1));
        }}
      >
        {saved.map(([a, b]) => (
          <i key={a} className="timeline-saved" style={{ left: share(a), right: `calc(100% - ${share(b)})` }} />
        ))}
        {hourMarks(from, to, width).map((h) => (
          <span key={h.at} className="timeline-hour" style={{ left: share(h.at) }}>
            {h.label}
          </span>
        ))}
        {marks.map((m) => (
          <i key={m.event_id} className={`timeline-mark ${m.type}`} style={{ left: share(m.at_unix_ms) }} />
        ))}
        <i className="timeline-handle" style={{ left: share(showing) }} />
        {looked != null && (
          <span className="timeline-tip" style={{ left: share(looked) }}>
            {clockLabel(near?.at_unix_ms ?? looked, to)}
            {text && <span className="quiet"> {text}</span>}
          </span>
        )}
      </div>
      <button className="timeline-now" disabled={!past} onClick={() => rewind.now()}>
        {past ? "Back to now" : "Now"}
      </button>
      <button className="timeline-wipe" onClick={() => setAsking((a) => !a)} aria-expanded={asking}>
        Wipe
      </button>
      {asking && (
        <div className="timeline-card" role="alertdialog" aria-label="Wipe history">
          Delete everything saved on this timeline, back to {clockLabel(from, to)}? It can't be undone. Pictures, clips and watches stay.
          <div>
            <button onClick={() => setAsking(false)}>Keep it</button>
            <button className="danger" onClick={wipe}>
              Delete history
            </button>
          </div>
        </div>
      )}
      {card}
    </section>
  );
}
