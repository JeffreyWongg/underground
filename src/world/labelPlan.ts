// Where the handwritten labels go (the pure part): beside the drawing, each with a pointer to its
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

/** `boardX`: where the drawing starts and ends on screen. Columns stand just outside it when there's room. */
export function arrange(anchors: Anchor[], width: number, height: number, boardX: [number, number], labelW = 170): Spot[] {
  const room = boardX[0] > -width * 0.25 && boardX[1] < width * 1.25 && boardX[1] - boardX[0] < width * 1.15;
  const max = Math.floor((height - 40) / ROW);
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
    for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i], i ? ys[i - 1] + ROW : 30);
    for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i], i === ys.length - 1 ? height - 34 : ys[i + 1] - ROW);
    const x = side === "left" ? Math.max(labelW, Math.min(width * 0.24, boardX[0] - 14)) : Math.min(width - labelW, Math.max(width * 0.76, boardX[1] + 14));
    return s.map((a, i) => ({ key: a.key, side, x, y: ys[i] }));
  };
  return [...column(byX.slice(0, cut), "left"), ...column(byX.slice(cut), "right")];
}
