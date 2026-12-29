import type { District } from "../../app/data/contracts";

// Values from DESIGN-RULES.md ("Colors"). Change them there first.
// Everything has a day value (ink on paper) and a night value (chalk on blueprint); ink.ts blends
// them as the battery drains, and global.css carries the same values for the panels.

/** The computer's parts, drawn as places on the board (partPlan.ts). */
export type Part = "cpu" | "memory" | "storage" | "gpu" | "battery" | "network";
export type Tone = readonly [day: string, night: string];

export const theme = {
  paper: ["#F6F1E4", "#16243A"],
  board: ["#FDFAF1", "#1B2C49"],
  ink: ["#2B2A33", "#DFE8F2"],
  dots: ["#D9CFB8", "#35507A"],
  /** Lit windows and lamps. */
  lamp: ["#F5B82E", "#FFD76A"],
  heat: ["#E0701F", "#FFB067"],
  alarm: ["#D62F2F", "#FF7A70"],
  water: ["#6FA8D6", "#3F78B5"],
} as const satisfies Record<string, Tone>;

/** How thick the board is: the desk is this far below the streets. */
export const BOARD_H = 1.2;

export const DISTRICT_HUE: Record<District, Tone> = {
  system: ["#6B7486", "#A9B6CC"],
  browser: ["#2F6FC2", "#7FB8FF"],
  dev: ["#D9980F", "#FFD76A"],
  creative: ["#E07B2A", "#FFB07A"],
  communication: ["#C9508A", "#FFA3CB"],
  media: ["#7A55C0", "#C3A6FF"],
  other: ["#8A7A5C", "#D3C3A0"],
};

export const PART_HUE: Record<Part, Tone> = {
  cpu: ["#D8503F", "#FF8B7A"],
  memory: ["#55586A", "#C3CBDD"],
  storage: ["#1F8F88", "#6FE0D4"],
  gpu: ["#7F8A1E", "#D3DE78"],
  battery: ["#3C8F55", "#8FE0A0"],
  network: ["#3B4A8C", "#A5B4F5"],
};

export const DISTRICT_LABEL: Record<District, string> = {
  system: "macOS",
  browser: "Browsers",
  dev: "Developer",
  creative: "Creative",
  communication: "Chat",
  media: "Media",
  other: "Everything else",
};

export const PART_LABEL: Record<Part, string> = {
  cpu: "Processor",
  memory: "Memory",
  storage: "Storage",
  gpu: "Graphics",
  battery: "Battery",
  network: "Network",
};
