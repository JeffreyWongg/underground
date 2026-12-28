import type { District } from "../app/contracts";

// Values from DESIGN-RULES.md ("Colors"). Change them there first.
export const theme = {
  /** Void: sky, background, the darkest thing on screen. */
  night: "#07080B",
  /** Slate: idle structure (rails, building bodies, unlit wires). */
  concrete: "#1B2130",
  fog: "#9AA1AD",
  signal: "#58A6FF",
  heat: "#FFB547",
  alarm: "#FF4D42",
  beam: "#9B7BFF",
  text: "#ECEEF2",
} as const;

/** The far distance fades to the void. */
export const HAZE = "#07080B";

/** The slab the city stands on. */
export const DIE = "#0B0E14";
/** How thick the die is: roads out of town run this far below the streets. */
export const DIE_H = 0.9;

/** One hue per district: its lights, wires, outline, label, highways and table rows. */
export const DISTRICT_HUE: Record<District, string> = {
  system: "#45D9C8",
  browser: "#58A6FF",
  dev: "#7EE08A",
  creative: "#FF9A4A",
  communication: "#FF7EB6",
  media: "#F2D45C",
  other: "#A3ADBD",
};

export const DISTRICT_LABEL: Record<District, string> = {
  system: "System",
  browser: "Browsers",
  dev: "Developer",
  creative: "Creative",
  communication: "Communication",
  media: "Media",
  other: "Everything else",
};
