import { describe, expect, it } from "vitest";
import { placeholderLayout } from "./placeholderLayout";

describe("placeholderLayout", () => {
  it("returns one lot per building", () => {
    expect(placeholderLayout(49)).toHaveLength(49);
  });

  it("is deterministic", () => {
    expect(placeholderLayout(30)).toEqual(placeholderLayout(30));
  });

  it("keeps lots apart", () => {
    const lots = placeholderLayout(16);
    const keys = new Set(lots.map((l) => `${l.x},${l.z}`));
    expect(keys.size).toBe(16);
  });
});
