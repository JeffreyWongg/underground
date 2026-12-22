import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { City } from "../world/City";
import { Hud } from "../ui/Hud";
import { HoverCard, type Hover } from "../ui/HoverCard";
import { InspectPanel } from "../ui/InspectPanel";
import { NoticeCard } from "../ui/NoticeCard";
import { WatchesPanel } from "../ui/WatchesPanel";
import type { Selection } from "./selection";
import { CityStore } from "./cityStore";
import { FIXTURES, playFixture, type FixtureName } from "./fixturePlayer";
import { canGoLive, connectLive } from "./liveSource";
import { perfMode, runPerf } from "./perfRun";

/** Where the city's data comes from: the real Mac, or a fixture (dev). */
type Source = "live" | FixtureName;

// The app shows the real Mac. In a plain browser (no collector) or with VITE_FIXTURE=<name>
// set, it starts on a fixture. Dev: keys 0 (live), 1-5 (fixtures) switch.
const envFixture = import.meta.env.VITE_FIXTURE as string | undefined;
const START: Source = envFixture && envFixture in FIXTURES ? (envFixture as FixtureName) : canGoLive() ? "live" : "calm";

export function App() {
  const [source, setSource] = useState<Source>(START);
  // A fresh store per source: switching is a full resync, like a new snapshot.
  const store = useMemo(() => new CityStore(), [source]);
  useEffect(() => (source === "live" ? connectLive(store) : playFixture(store, source)), [store, source]);

  // Dev: UNDERGROUND_PERF=1 runs the performance measurements (M1 step 6) and prints them.
  const storeRef = useRef(store);
  storeRef.current = store;
  useEffect(() => {
    perfMode().then((on) => {
      if (on) runPerf<Source>(["live", "busy-500", "large", "busy-1000"], setSource, () => storeRef.current.processes.size);
    });
  }, []);

    // Dev: keys 0 (this Mac) and 1-5 switch sources.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const names = Object.keys(FIXTURES) as FixtureName[];
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "0" && canGoLive()) return setSource("live");
      const n = Number(e.key) - 1;
      if (n >= 0 && n < names.length) setSource(names[n]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What's open in the inspect panel; a new source starts with nothing selected.
  const [selected, setSelected] = useState<Selection | null>(null);
  useEffect(() => setSelected(null), [source]);
  const close = useCallback(() => setSelected(null), []);
  // The watches panel shares the inspect panel's place: opening one closes the other.
  const [watching, setWatching] = useState(false);
  const closeWatches = useCallback(() => setWatching(false), []);
  useEffect(() => {
    if (selected) setWatching(false);
  }, [selected]);
  // Dev: window.__select({ kind: "building", pid }) opens the panel from a test script.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __select: typeof setSelected }).__select = setSelected;
  }, []);
  // Dev: window.__notice({...}) shows a notice as if Rust had sent it.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __notice: CityStore["applyNotice"] }).__notice = (n) => store.applyNotice(n);
  }, [store]);

  const [hover, setHover] = useState<Hover | null>(null);
  const onHover = useCallback((pid: number | null, x: number, y: number) => {
    setHover((h) => (pid == null ? null : h && h.pid === pid && Math.abs(h.x - x) < 2 && Math.abs(h.y - y) < 2 ? h : { pid, x, y }));
  }, []);

  return (
    <>
      <City key={source} store={store} onHover={onHover} onSelect={setSelected} selected={selected} />
      <Hud
        store={store}
        onWatches={() => {
          setSelected(null);
          setWatching((w) => !w);
        }}
      />
      <HoverCard store={store} hover={hover} />
      <NoticeCard key={`notice-${source}`} store={store} />
      <InspectPanel store={store} selected={selected} onClose={close} />
      {watching && !selected && <WatchesPanel key={`watches-${source}`} store={store} onClose={closeWatches} />}
      {import.meta.env.DEV && (
        <div className="panel fixtures">
          <span className="label">Source</span>
          {canGoLive() && (
            <button className={source === "live" ? "on" : ""} onClick={() => setSource("live")}>
              This Mac
            </button>
          )}
          {(Object.keys(FIXTURES) as FixtureName[]).map((name) => (
            <button key={name} className={name === source ? "on" : ""} onClick={() => setSource(name)}>
              {FIXTURES[name].label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
