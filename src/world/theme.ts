// Values from DESIGN-RULES.md ("Colors"). Change them there first.
export const theme = {
  night: "#0B0D12",
  concrete: "#1A1E27",
  fog: "#8B93A3",
  signal: "#4FD1FF",
  heat: "#FFB547",
  alarm: "#FF5A4F",
  beam: "#9B7BFF",
} as const;

/** Night blended toward Concrete: the colour of the far distance, where ground meets sky. */
export const HAZE = "#11141B";

/** Board look (test): solder mask, Night with a trace of green. Not in DESIGN-RULES.md yet. */
export const BOARD_MASK = "#0C1613";
