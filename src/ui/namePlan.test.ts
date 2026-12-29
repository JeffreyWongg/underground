import { describe, expect, it } from "vitest";
import { nameAt } from "./namePlan";

const from = { left: 40, top: 640, height: 110 };
const to = { left: 24, top: 18, height: 30.8 };
const win = { width: 1280, height: 800 };
const edge = (clip: string) => Number(clip.split(", ")[1].split("px")[0]);

describe("the name in the opening", () => {
  it("isn't there before the pen, and is written from left to right as it passes", () => {
    const room = 22;
    expect(edge(nameAt(0, -1, from, to, win).clip)).toBe(-room);
    const a = edge(nameAt(0.55, -1, from, to, win).clip);
    const b = edge(nameAt(0.65, -1, from, to, win).clip);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(nameAt(1.1, -1, from, to, win).clip).toBe("none");
  });

  it("stays where it's written, then ends exactly on the heading", () => {
    expect(nameAt(1.1, 0, from, to, win).transform).toBe("translate(0px, 0px) scale(1)");
    const [x, y, s] = nameAt(9, 1, from, to, win).transform.match(/-?[\d.]+/g)!.map(Number);
    expect([from.left + x, from.top + y]).toEqual([to.left, to.top]);
    expect(s * from.height).toBeCloseTo(to.height, 6);
  });
});
