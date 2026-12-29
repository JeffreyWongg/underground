// "Why?" in the inspect panel (PLAN.md Part 3): asks the guide for the chain of cause, flies the
// camera through its stops one by one and lists them here, the current one lit.

import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CityStore } from "../app/data/cityStore";
import type { WhyChain as Chain, WhyStop } from "../app/data/contracts";
import { fixtureWhy } from "../app/dev/whyFixture";
import { cameraBus } from "../world/camera/camera";

type State = { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; stops: WhyStop[] };

export function WhyChain({ store, target, id }: { store: CityStore; target: "building" | "event"; id: number | string }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [current, setCurrent] = useState<number | null>(null);
  const touring = useRef(false);

  useEffect(
    () =>
      cameraBus.onStop((i) => {
        if (!touring.current) return;
        setCurrent(i);
        if (i == null) touring.current = false;
      }),
    [],
  );
  // Closing the panel (or picking something else) ends the tour it started.
  useEffect(
    () => () => {
      if (touring.current) cameraBus.cancel();
    },
    [],
  );

  const tour = (stops: WhyStop[]) => {
    if (!stops.length) return;
    touring.current = true;
    setCurrent(0);
    cameraBus.fly(stops.map((s) => ({ target: s.target, id: s.id })));
  };

  const ask = async () => {
    setState({ kind: "loading" });
    try {
      const stops = isTauri() ? (await invoke<Chain>("why_chain", { target, id })).stops : fixtureWhy(store, target, id);
      setState({ kind: "ready", stops });
      tour(stops);
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  };

  if (state.kind === "idle" || state.kind === "loading")
    return (
      <button className="why-button" onClick={ask} disabled={state.kind === "loading"}>
        Why?
      </button>
    );
  if (state.kind === "error") return <div className="inspect-sub">Couldn't work out why: {state.message}</div>;
  if (!state.stops.length) return <div className="inspect-sub">Nothing is known about why yet.</div>;
  return (
    <div className="why">
      <div className="why-head">
        <span className="label">Why</span>
        <button className="why-again" onClick={() => tour(state.stops)}>
          {current == null ? "Show again" : `Stop ${current + 1} of ${state.stops.length}`}
        </button>
      </div>
      <ol className="why-stops">
        {state.stops.map((s, i) => (
          <li
            key={i}
            className={i === current ? "on" : ""}
            onClick={() => {
              touring.current = false;
              setCurrent(null);
              cameraBus.fly([{ target: s.target, id: s.id }]);
            }}
          >
            {s.text}.
          </li>
        ))}
      </ol>
    </div>
  );
}
