import { describe, expect, it } from "vitest";
import { sortPanels } from "./readingOrder";

const panel = (
  id: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
) => ({
  id,
  points: [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ],
});

const ids = (panels: Array<{ id: string }>) => panels.map(({ id }) => id);

describe("sortPanels", () => {
  it("keeps rows before lower rows and RTL order within each row", () => {
    const panels = [
      panel("bottom-left", 0, 60, 40, 100),
      panel("top-right", 60, 0, 100, 40),
      panel("bottom-right", 60, 60, 100, 100),
      panel("top-left", 0, 0, 40, 40),
    ];

    expect(ids(sortPanels(panels, "rtl"))).toEqual([
      "top-right",
      "top-left",
      "bottom-right",
      "bottom-left",
    ]);
  });

  it("uses columns when a tall panel blocks the row separator", () => {
    const panels = [
      panel("bottom-left", 0, 60, 40, 100),
      panel("right-spanning", 60, 0, 100, 100),
      panel("top-left", 0, 0, 40, 40),
    ];

    expect(ids(sortPanels(panels, "rtl"))).toEqual([
      "right-spanning",
      "top-left",
      "bottom-left",
    ]);
  });

  it("mirrors the column order for LTR", () => {
    const panels = [
      panel("bottom-left", 0, 60, 40, 100),
      panel("right-spanning", 60, 0, 100, 100),
      panel("top-left", 0, 0, 40, 40),
    ];

    expect(ids(sortPanels(panels, "ltr"))).toEqual([
      "top-left",
      "bottom-left",
      "right-spanning",
    ]);
  });

  it("treats panels that meet at their borders as separate reading groups", () => {
    const panels = [
      panel("top-left", 50, 70, 224, 388),
      panel("top-right", 224, 40, 815, 388),
      panel("middle", 50, 388, 815, 603),
      panel("bottom-left", 50, 603, 623, 1278),
      panel("bottom-right-top", 623, 603, 892, 895),
      panel("bottom-right-bottom", 623, 895, 892, 1278),
    ];

    expect(ids(sortPanels(panels, "rtl"))).toEqual([
      "top-right",
      "top-left",
      "middle",
      "bottom-right-top",
      "bottom-right-bottom",
      "bottom-left",
    ]);
  });
});
