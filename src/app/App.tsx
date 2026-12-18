import { useCallback, useEffect, useMemo, useState } from "react";
import { City } from "../world/City";
import { Hud } from "../ui/Hud";
import { HoverCard, type Hover } from "../ui/HoverCard";
import { CityStore } from "./cityStore";
import { FIXTURES, playFixture, type FixtureName } from "./fixturePlayer";

export function App() {
  const [fixture, setFixture] = useState<FixtureName>("calm");
  // A fresh store per fixture: switching is a full resync, like a new snapshot.
  const store = useMemo(() => new CityStore(), [fixture]);
  useEffect(() => playFixture(store, fixture), [store, fixture]);

  // Dev: keys 1, 2, 3 switch fixtures.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const names = Object.keys(FIXTURES) as FixtureName[];
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key) - 1;
      if (n >= 0 && n < names.length) setFixture(names[n]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [hover, setHover] = useState<Hover | null>(null);
  const onHover = useCallback((pid: number | null, x: number, y: number) => {
    setHover((h) => (pid == null ? null : h && h.pid === pid && Math.abs(h.x - x) < 2 && Math.abs(h.y - y) < 2 ? h : { pid, x, y }));
  }, []);

  return (
    <>
      <City key={fixture} store={store} onHover={onHover} />
      <Hud store={store} />
      <HoverCard store={store} hover={hover} />
      {import.meta.env.DEV && (
        <div className="panel fixtures">
          <span className="label">Fixture</span>
          {(Object.keys(FIXTURES) as FixtureName[]).map((name) => (
            <button key={name} className={name === fixture ? "on" : ""} onClick={() => setFixture(name)}>
              {FIXTURES[name].label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
