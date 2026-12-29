// Spikes: an inked exclamation mark hops above each process under strain, Alarm for the one that
// matters most (the newest, unless a crash's Alarm is up) and Heat for the others. The building
// itself is coloured in and beats with it (ink.ts).

import { useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import type { CityRenderer } from "../board/cityRenderer";
import { ALARM, HEAT } from "../draw/ink";
import { Pieces } from "../draw/pieces";

export function SpikeBeacons({ renderer, reduceMotion }: { renderer: CityRenderer; reduceMotion: boolean }) {
  const pieces = useMemo(() => {
    const p = new Pieces(64);
    p.mesh.raycast = () => {}; // never steals the hover from the building
    return p;
  }, []);
  useEffect(() => () => pieces.dispose(), [pieces]);
  useFrame(({ clock }) => {
    pieces.begin();
    for (const [pid, lvl] of renderer.spikeLevels()) {
      const site = renderer.siteOf(pid);
      if (!site) continue;
      const hop = reduceMotion ? 0 : Math.abs(Math.sin(clock.elapsedTime * 2.5)) * 0.4;
      const y = site.height + renderer.crownHeight(pid) + 0.5 + hop;
      const hue = lvl > 0.75 ? ALARM : HEAT;
      pieces.add(site.x, y, site.z, 0.42, 0.42, 0.42, hue, 1);
      pieces.add(site.x, y + 0.7, site.z, 0.46, 1.5, 0.46, hue, 1);
    }
    pieces.end();
  });
  return <primitive object={pieces.mesh} />;
}
