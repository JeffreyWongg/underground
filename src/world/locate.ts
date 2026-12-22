// Where a camera target is in the scene right now (buildings move as they grow; destination
// cities and compounds come and go), or null if it isn't there.

import type { CityStore } from "../app/cityStore";
import type { Locate, Site } from "./camera";
import type { CityRenderer } from "./cityRenderer";
import { crashSites } from "./Crashes";

export function makeLocate(renderer: CityRenderer, store: CityStore): Locate {
  const building = (pid: number): Site | null => {
    const s = renderer.siteOf(pid);
    return s ? { x: s.x, z: s.z, height: s.height, size: Math.max(s.w, s.d) } : null;
  };
  const wholeCity = (): Site => ({ x: 0, z: 0, height: 2, size: renderer.layout.cityRadius * 0.7 });

  return (t) => {
    if (!renderer.ready) return null;
    switch (t.target) {
      case "building":
        return typeof t.id === "number" ? building(t.id) : null;
      case "destination":
        return renderer.destinationSites.get(String(t.id)) ?? null;
      case "district": {
        const layout = renderer.layout;
        if (t.id === "system") return { x: 0, z: 0, height: 3, size: layout.territory.rSys * 1.4 };
        const sec = layout.territory.sectors.find((s) => s.district === t.id);
        if (!sec) return null;
        const a = sec.start + sec.width / 2;
        const r = (layout.territory.ringOuter + layout.cityRadius) / 2;
        return { x: Math.cos(a) * r, z: Math.sin(a) * r, height: 2, size: (layout.cityRadius - layout.territory.ringOuter) * 1.1 };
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
