// A notice (PLAN.md Part 3): the city speaking up on its own, bottom left. It leaves after a
// while unless it's serious or being used; a newer one waits while this one is being used.

import { useEffect, useState } from "react";
import type { CityStore } from "../app/cityStore";
import type { Notice } from "../app/contracts";
import { setNoticesOn, useNoticesOn } from "../app/settings";
import { cameraBus } from "../world/camera";
import { WhyChain } from "./WhyChain";

const SHOW_MS = 14_000;
const POLL_MS = 250;

export function NoticeCard({ store }: { store: CityStore }) {
  const on = useNoticesOn();
  const [shown, setShown] = useState<Notice | null>(null);
  const [seen, setSeen] = useState<Notice | null>(null);
  /** Hovered, or a button was pressed: it stays until closed. */
  const [hover, setHover] = useState(false);
  const [used, setUsed] = useState(false);
  const held = hover || used;

  useEffect(() => {
    const id = window.setInterval(() => {
      const n = store.notice;
      if (!n || n === seen || (shown && held)) return;
      setSeen(n);
      if (!on) return; // muted: never shown later
      setShown(n);
      setUsed(false);
    }, POLL_MS);
    return () => clearInterval(id);
  }, [store, seen, shown, held, on]);

  // Muting closes the one on screen for good.
  useEffect(() => {
    if (!on) setShown(null);
  }, [on]);

  useEffect(() => {
    if (!shown || held || shown.severity === "serious") return;
    const id = window.setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(id);
  }, [shown, held]);

  if (!shown || !on) return null;
  const { focus } = shown;
  const close = () => {
    setShown(null);
    setHover(false);
    setUsed(false);
  };
  return (
    <div
      className={`panel notice ${shown.severity}`}
      key={shown.notice_id}
      role="status"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button className="inspect-close" onClick={close} aria-label="Dismiss">
        ×
      </button>
      <div className="notice-text">{shown.text}</div>
      <div className="notice-actions">
        {focus && (
          <button
            onClick={() => {
              setUsed(true);
              cameraBus.fly([focus]);
            }}
          >
            Show me
          </button>
        )}
        <button className="quiet" onClick={() => setNoticesOn(false)}>
          Mute notices
        </button>
      </div>
      {focus && (focus.target === "building" || focus.target === "event") && (
        <div onClickCapture={() => setUsed(true)}>
          <WhyChain store={store} target={focus.target} id={focus.id} />
        </div>
      )}
    </div>
  );
}
