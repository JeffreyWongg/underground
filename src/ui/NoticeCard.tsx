// A notice (PLAN.md Part 3): the city speaking up on its own, top centre. It leaves after a
// while unless it's serious or being used; a newer one waits while this one is being used. Watches
// the user set show even when the city's own notices are muted, one after another.

import { useEffect, useState } from "react";
import type { CityStore } from "../app/data/cityStore";
import type { Notice } from "../app/data/contracts";
import { setNoticesOn, useNoticesOn } from "../app/data/settings";
import { cameraBus } from "../world/camera/camera";
import { WhyChain } from "./WhyChain";

const SHOW_MS = 14_000;
const POLL_MS = 250;

export function NoticeCard({ store }: { store: CityStore }) {
  const on = useNoticesOn();
  const [shown, setShown] = useState<Notice | null>(null);
  /** Hovered, or a button was pressed: it stays until closed. */
  const [hover, setHover] = useState(false);
  const [used, setUsed] = useState(false);
  const held = hover || used;

  useEffect(() => {
    const id = window.setInterval(() => {
      if (shown && (held || shown.source === "watch")) return;
      const n = store.takeNotice(!on); // muted: the city's own are never shown later
      if (!n) return;
      setShown(n);
      setUsed(false);
    }, POLL_MS);
    return () => clearInterval(id);
  }, [store, shown, held, on]);

  // Muting closes the one on screen for good, unless it's a watch.
  useEffect(() => {
    if (!on) setShown((s) => (s?.source === "watch" ? s : null));
  }, [on]);

  useEffect(() => {
    if (!shown || held || shown.severity === "serious") return;
    const id = window.setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(id);
  }, [shown, held]);

  if (!shown) return null;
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
      {shown.source === "watch" && <div className="label">Your watch</div>}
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
        {shown.source === "event" && (
          <button className="quiet" onClick={() => setNoticesOn(false)}>
            Mute notices
          </button>
        )}
      </div>
      {focus && (focus.target === "building" || focus.target === "event") && (
        <div onClickCapture={() => setUsed(true)}>
          <WhyChain store={store} target={focus.target} id={focus.id} />
        </div>
      )}
    </div>
  );
}
