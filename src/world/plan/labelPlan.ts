// Where the labels go (the pure part): beside the drawing, each with a pointer to its
// place, sorted so the pointers don't cross; or right over their places once the camera is close.

export interface Anchor {
  key: string;
  /** Where its place is on screen (px), and whether that's in view. */
  x: number;
  y: number;
  seen: boolean;
}
export interface Spot {
  key: string;
  side: "left" | "right" | "over";
  /** Left labels: their right edge. Right labels: their left edge. Over: their middle. */
  x: number;
  y: number;
}

/** Room per label in a column. */
export const ROW = 46;

/** Room a label needs beside the drawing. */
export const LABEL_W = 176;

/** `boardX`: where the drawing starts and ends on screen. Columns stand just outside it, between
 * `top` and `bottom` px of the edges (the corner notes are there). No room beside it, or the camera
 * is close: labels sit on their places instead, never half over the drawing. */
export function arrange(anchors: Anchor[], width: number, height: number, boardX: [number, number], top = 20, bottom = 20): Spot[] {
  const room = boardX[0] >= LABEL_W - 20 && boardX[1] <= width - LABEL_W + 20;
  const max = Math.floor((height - top - bottom) / ROW);
  if (!room || anchors.length > max * 2) return anchors.map((a) => ({ key: a.key, side: "over", x: a.x, y: a.y }));
  // Split by where they are, evenly enough that neither column overflows.
  const byX = [...anchors].sort((a, b) => a.x - b.x);
  const mid = (boardX[0] + boardX[1]) / 2;
  let cut = byX.filter((a) => a.x < mid).length;
  const most = Math.min(max, Math.ceil(anchors.length / 2) + 1);
  cut = Math.min(most, Math.max(byX.length - most, cut));
  const column = (list: Anchor[], side: "left" | "right"): Spot[] => {
    const s = [...list].sort((a, b) => a.y - b.y);
    const ys = s.map((a) => a.y);
    // Push down until nothing overlaps, then back up off the bottom.
    for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i], i ? ys[i - 1] + ROW : top + ROW / 2);
    for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i], i === ys.length - 1 ? height - bottom - ROW / 2 : ys[i + 1] - ROW);
    const x = side === "left" ? boardX[0] - 14 : boardX[1] + 14;
    // Two pointers that cross get shorter when their labels trade places.
    for (let again = true, n = 0; again && n < 20; n++) {
      again = false;
      for (let i = 0; i < s.length; i++)
        for (let j = i + 1; j < s.length; j++) {
          const len = (a: Anchor, y: number) => Math.hypot(a.x - x, a.y - y);
          if (len(s[i], ys[j]) + len(s[j], ys[i]) < len(s[i], ys[i]) + len(s[j], ys[j]) - 0.5) {
            [s[i], s[j]] = [s[j], s[i]];
            again = true;
          }
        }
    }
    return s.map((a, i) => ({ key: a.key, side, x, y: ys[i] }));
  };
  return [...column(byX.slice(0, cut), "left"), ...column(byX.slice(cut), "right")];
}
