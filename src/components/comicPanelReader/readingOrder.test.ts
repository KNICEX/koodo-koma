import { describe, expect, it } from "vitest";
import { panelsInReadingOrder } from "./readingOrder";

describe("panelsInReadingOrder", () => {
  const panels = ["top", "left", "right-top", "right-bottom"];

  it("applies each worker permutation to the original panel array", () => {
    const reading_order = { rtl: [0, 2, 3, 1], ltr: [0, 1, 2, 3] };
    expect(panelsInReadingOrder(panels, reading_order.rtl)).toEqual([
      "top",
      "right-top",
      "right-bottom",
      "left",
    ]);
    expect(panelsInReadingOrder(panels, reading_order.ltr)).toEqual([
      "top",
      "left",
      "right-top",
      "right-bottom",
    ]);
  });

  it("keeps every panel in its original position for missing or invalid orders", () => {
    for (const order of [
      undefined,
      [0, 1],
      [0, 1, 2, 2],
      [-1, 0, 1, 2],
      [0, 1, 2, 4],
      [0, 1, 2, 2.5],
    ]) {
      expect(panelsInReadingOrder(panels, order)).toBe(panels);
    }
  });
});
