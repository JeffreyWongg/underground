// What the user clicked in the city: a building, a crash's rubble, or a Docker compound.
// Build sites and spikes belong to their building, so they show in its panel.

export type Selection =
  | { kind: "building"; pid: number }
  | { kind: "crash"; eventId: string }
  | { kind: "compound"; id: string };

export const sameSelection = (a: Selection | null, b: Selection | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
