import { describe, expect, it } from "vitest";
import { ROW, arrange, type Anchor } from "./labelPlan";

const at = (key: string, x: number, y: number): Anchor => ({ key, x, y, seen: true });

describe("labels", () => {
  it("stand beside the drawing, in order, without overlapping", () => {
    const a = Array.from({ length: 13 }, (_, i) => at(`l${i}`, 400 + i * 50, 250 + (i % 3) * 5));
    const s = arrange(a, 1440, 570, [300, 1140]);
    for (const side of ["left", "right"] as const) {
      const ys = s.filter((x) => x.side === side).map((x) => x.y);
      expect(ys.length).toBeGreaterThanOrEqual(5);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(ROW - 1e-6);
      expect(Math.min(...ys)).toBeGreaterThan(10);
      expect(Math.max(...ys)).toBeLessThan(560);
    }
  });
  it("sit on their places when the camera is close", () => {
    expect(arrange([at("a", 10, 20)], 1000, 600, [-2000, 3000])[0]).toMatchObject({ side: "over", x: 10, y: 20 });
  });
});
