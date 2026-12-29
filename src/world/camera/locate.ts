// Where a camera target is in the scene right now (buildings move as they grow; destination
// cities and compounds come and go), or null if it isn't there.

import type { CityStore } from "../../app/data/cityStore";
import type { Locate, Site } from "./camera";
import { PARTS } from "../plan/partPlan";
import type { Part } from "../draw/theme";
import type { CityRenderer } from "../board/cityRenderer";
import { crashSites } from "../events/Crashes";

export function makeLocate(renderer: CityRenderer, store: CityStore): Locate {
  const building = (pid: number): Site | null => {
    const s = renderer.siteOf(pid);
    return s ? { x: s.x, z: s.z, height: s.height, size: Math.max(s.w, s.d) } : null;
  };
  const mid = () => ({ x: (renderer.board.x0 + renderer.board.x1) / 2, z: (renderer.board.z0 + renderer.board.z1) / 2 });
  const wholeCity = (): Site => ({ ...mid(), height: 2, size: renderer.layout.cityRadius * 0.7 });

  return (t) => {
    if (!renderer.ready) return null;
    switch (t.target) {
      case "building":
        return typeof t.id === "number" ? building(t.id) : null;
      case "destination":
        return renderer.destinationSites.get(String(t.id)) ?? null;
      case "part": {
        const r = PARTS[t.id as Part];
        return r ? { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, height: 3, size: r.x1 - r.x0 } : null;
      }
      case "district": {
        const r = renderer.regions.find((q) => q.district === t.id);
        if (!r) return null;
        return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, height: 2, size: Math.max(r.x1 - r.x0, r.z1 - r.z0) * 0.8 };
      }
      case "event": {
        const id = String(t.id);
        const crash = crashSites.get(id);
        if (crash) return { x: crash.x, z: crash.z, height: 1.5, size: Math.max(crash.w, crash.d, 1.5) };
        const subject = store.eventSubjects.get(id);
        if (!subject) return null;
        if (subject.containerId) {
          const c = renderer.compoundSite(subject.containerId);
          return c ? { x: c.x, z: c.z, height: 1.5, size: 3.5 } : null;
        }
        if (subject.pid != null) return building(subject.pid);
        // Machine-wide events (memory pressure, disk, battery) are about the whole city.
        return wholeCity();
      }
    }
  };
}
