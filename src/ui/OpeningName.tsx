// The name in the opening: the pen writes it first, large in the corner where it starts, and once the city
// stands it shrinks up into its place in the heading.

import { useEffect, useRef } from "react";
import { END_S, WORDS_S, opening } from "../world/draw/opening";
import { nameAt } from "./namePlan";

export function OpeningName() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const home = document.querySelector<HTMLElement>(".heading h1");
    const name = el.current;
    if (!name || !home || opening.done) return;
    root.dataset.name = "opening"; // the heading's own name waits
    const box = name.getBoundingClientRect();
    let id = 0;
    const frame = () => {
      if (opening.done) {
        delete root.dataset.name;
        name.style.visibility = "hidden";
        return;
      }
      const to = home.getBoundingClientRect();
      const look = nameAt(opening.pen, (opening.t - WORDS_S) / (END_S - WORDS_S), box, { left: to.left, top: to.top, height: to.height }, { width: innerWidth, height: innerHeight });
      name.style.clipPath = look.clip;
      name.style.transform = look.transform;
      name.style.visibility = "visible";
      id = requestAnimationFrame(frame);
    };
    frame();
    return () => {
      cancelAnimationFrame(id);
      delete root.dataset.name;
    };
  }, []);
  return (
    <div ref={el} className="opening-name" aria-hidden>
      underground
    </div>
  );
}
