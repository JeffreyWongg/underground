import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { City } from "../world/City";
import { BusiestNote, Heading, JustNow, Switches } from "../ui/Sheet";
import { OpeningName } from "../ui/OpeningName";
import { Busiest } from "./data/busiest";
import { HoverCard, type Hover } from "../ui/HoverCard";
import { CableCard } from "../ui/CableCard";
import type { CableHit } from "../world/board/Cables";
import { cameraBus } from "../world/camera/camera";
import { InspectPanel } from "../ui/InspectPanel";
import { NoticeCard } from "../ui/NoticeCard";
import { Timeline } from "../ui/Timeline";
import { WatchesPanel } from "../ui/WatchesPanel";
import type { Selection } from "./data/selection";
import { CityStore } from "./data/cityStore";
import { FIXTURES, playFixture, type FixtureName } from "./dev/fixturePlayer";
import { canGoLive, connectLive } from "./data/liveSource";
import { macHistory, Rewind } from "./data/rewind";
import { recordDay } from "./data/clip";
import { drawPicture } from "./data/picture";
import { fakeDay } from "./dev/fakeDay";
import { perfMode, runPerf } from "./dev/perfRun";

/** Where the city's data comes from: the real Mac, or a fixture (dev). */
type Source = "live" | FixtureName;

// The app shows the real Mac. In a plain browser (no collector) or with VITE_FIXTURE=<name>
// set, it starts on a fixture. Dev: keys 0 (live), 1-5 (fixtures) switch.
const envFixture = import.meta.env.VITE_FIXTURE as string | undefined;
const START: Source = envFixture && envFixture in FIXTURES ? (envFixture as FixtureName) : canGoLive() ? "live" : "calm";

/** A past moment is taken as it is, not averaged with where the city was before. */
const JUMP_S = 60;

export function App() {
  const [source, setSource] = useState<Source>(START);
  // A fresh store per source: switching is a full resync, like a new snapshot.
  const store = useMemo(() => new CityStore(), [source]);
  useEffect(() => (source === "live" ? connectLive(store) : playFixture(store, source)), [store, source]);

  // The past: this Mac's own, or a made-up day in a plain browser.
  const rewind = useMemo(() => {
    const mac = source === "live" ? macHistory() : null;
    const made = mac ? null : fakeDay(source === "large");
    return new Rewind(store, mac ?? { range: async () => (await made!).range(), frame: async (t) => (await made!).frame(t), frames: async (a, b, n) => (await made!).frames(a, b, n), wipe: async () => (await made!).wipe() });
  }, [store, source]);
  const [past, setPast] = useState(false);
  useEffect(() => {
    setPast(false);
    return rewind.subscribe(() => setPast(rewind.at != null));
  }, [rewind]);

  const busiest = useMemo(() => new Busiest(), [store]);
  useEffect(() => {
    const id = window.setInterval(() => busiest.update(store.processes, store.pastAt == null ? 0.5 : JUMP_S), 500);
    return () => clearInterval(id);
  }, [store, busiest]);

  // Dev: UNDERGROUND_PERF=1 runs the performance measurements and prints them.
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
    if (import.meta.env.DEV) (window as unknown as { __source: typeof setSource }).__source = setSource;
    if (import.meta.env.DEV) (window as unknown as { __select: typeof setSelected }).__select = setSelected;
  }, []);
  // Dev: window.__picture(labels) gives the picture as a data URL.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __picture: (l: boolean) => Promise<string> }).__picture = async (l) => (await drawPicture(l)).toDataURL();
  }, []);
  // Dev: window.__clip() records the day and gives the file.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __clip: () => Promise<Blob | null> }).__clip = () => recordDay(store, rewind);
  }, [store, rewind]);
  // Dev: window.__notice({...}) shows a notice as if Rust had sent it.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __notice: CityStore["applyNotice"] }).__notice = (n) => store.applyNotice(n);
  }, [store]);

  const [hover, setHover] = useState<Hover | null>(null);
  const onHover = useCallback((pid: number | null, x: number, y: number) => {
    setHover((h) => (pid == null ? null : h && h.pid === pid && Math.abs(h.x - x) < 2 && Math.abs(h.y - y) < 2 ? h : { pid, x, y }));
  }, []);

  const [labels, setLabels] = useState(true);
  const [cable, setCable] = useState<{ hit: CableHit; x: number; y: number } | null>(null);
  const onCable = useCallback((hit: CableHit | null, x: number, y: number) => setCable(hit && { hit, x, y }), []);
  // The card points at a spot on screen, so it goes when the camera flies off.
  useEffect(() => cameraBus.subscribe(() => setCable(null)), []);
  // Paper by day, blueprint by night: the panels follow the drawing.
  const onNight = useCallback((night: boolean) => {
    document.documentElement.dataset.night = String(night);
  }, []);
  const toggleWatches = useCallback(() => {
    setSelected(null);
    setWatching((w) => !w);
  }, []);

  return (
      <main className="sheet">
        <City key={source} store={store} onHover={onHover} onSelect={setSelected} selected={selected} labels={labels} onCable={onCable} onNight={onNight} busiest={busiest} />
        <Heading store={store} />
        <OpeningName key={`name-${source}`} />
        <Switches store={store} rewind={rewind} labels={labels} onLabels={() => setLabels((l) => !l)} watching={watching} onWatches={toggleWatches} />
        <BusiestNote store={store} busiest={busiest} selected={selected} onSelect={setSelected} />
        {/* An open panel needs its corner. */}
        {!selected && !watching && <JustNow store={store} onSelect={setSelected} />}
        <Timeline key={`timeline-${source}`} store={store} rewind={rewind} />
        {/* Notices are about now; they wait until you're back. */}
        {!past && <NoticeCard key={`notice-${source}`} store={store} />}
        <InspectPanel store={store} selected={selected} onClose={close} />
        {watching && !selected && <WatchesPanel key={`watches-${source}`} store={store} onClose={closeWatches} />}
        {import.meta.env.DEV && (
          <div className="fixtures">
            <select
              aria-label="Data source (development)"
              value={source}
              onChange={(e) => {
                setSource(e.target.value as Source);
                e.target.blur();
              }}
            >
              {canGoLive() && <option value="live">This Mac</option>}
              {(Object.keys(FIXTURES) as FixtureName[]).map((name) => (
                <option key={name} value={name}>
                  {FIXTURES[name].label}
                </option>
              ))}
            </select>
          </div>
        )}
        <HoverCard store={store} hover={hover} />
        <CableCard store={store} cable={cable} />
      </main>
  );
}
