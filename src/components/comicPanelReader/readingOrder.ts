export type PanelPoint = { x: number; y: number };

type PanelLayout<T extends { points: PanelPoint[] }> = {
  panel: T;
  index: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centerX: number;
  centerY: number;
  height: number;
};

type LayoutAxis = "x" | "y";

type IntervalGroup<T extends { points: PanelPoint[] }> = {
  min: number;
  max: number;
  panels: Array<PanelLayout<T>>;
};

type PanelReadingDirection = "rtl" | "ltr";

const AXIS_OVERLAP_TOLERANCE = 4;
const ROW_OVERLAP_RATIO = 0.35;

const getPanelBounds = (points: PanelPoint[]) => {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  let minX = points[0].x;
  let minY = points[0].y;
  let maxX = points[0].x;
  let maxY = points[0].y;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, maxX, maxY };
};

const getPanelLayout = <T extends { points: PanelPoint[] }>(
  panel: T,
  index: number,
): PanelLayout<T> => {
  const bounds = getPanelBounds(panel.points);
  return {
    panel,
    index,
    ...bounds,
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerY: (bounds.minY + bounds.maxY) / 2,
    height: Math.max(1, bounds.maxY - bounds.minY + 1),
  };
};

const panelAxisRange = <T extends { points: PanelPoint[] }>(
  panel: PanelLayout<T>,
  axis: LayoutAxis,
) =>
  axis === "x"
    ? ([panel.minX, panel.maxX] as const)
    : ([panel.minY, panel.maxY] as const);

const splitPanelsByAxis = <T extends { points: PanelPoint[] }>(
  panels: Array<PanelLayout<T>>,
  axis: LayoutAxis,
): Array<IntervalGroup<T>> => {
  const intervals = panels
    .map((panel) => {
      const [min, max] = panelAxisRange(panel, axis);
      return { min, max, panels: [panel] };
    })
    .sort((left, right) => left.min - right.min || left.max - right.max);

  const groups: Array<IntervalGroup<T>> = [];
  for (const interval of intervals) {
    const last = groups[groups.length - 1];
    if (!last || last.max - interval.min <= AXIS_OVERLAP_TOLERANCE) {
      groups.push(interval);
      continue;
    }
    last.max = Math.max(last.max, interval.max);
    last.panels.push(...interval.panels);
  }
  return groups.length > 1 ? groups : [];
};

const intervalOverlapRatio = (
  minA: number,
  maxA: number,
  minB: number,
  maxB: number,
) => {
  const overlap = Math.min(maxA, maxB) - Math.max(minA, minB) + 1;
  if (overlap <= 0) return 0;
  return overlap / Math.max(1, Math.min(maxA - minA + 1, maxB - minB + 1));
};

const panelsShareRowBand = <T extends { points: PanelPoint[] }>(
  left: PanelLayout<T>,
  right: PanelLayout<T>,
) => {
  const topDelta = Math.abs(left.minY - right.minY);
  const topOffsetRatio = topDelta / Math.max(1, Math.min(left.height, right.height));
  if (topOffsetRatio <= 0.12) return true;

  const overlapRatio = intervalOverlapRatio(
    left.minY,
    left.maxY,
    right.minY,
    right.maxY,
  );
  return overlapRatio >= ROW_OVERLAP_RATIO && topOffsetRatio <= 0.5;
};

const compareHorizontalPosition = <T extends { points: PanelPoint[] }>(
  left: PanelLayout<T>,
  right: PanelLayout<T>,
  direction: PanelReadingDirection,
) => {
  if (direction === "rtl") {
    return right.maxX - left.maxX || right.centerX - left.centerX;
  }
  return left.minX - right.minX || left.centerX - right.centerX;
};

const sortPanelsFallback = <T extends { points: PanelPoint[] }>(
  panels: Array<PanelLayout<T>>,
  direction: PanelReadingDirection,
) =>
  [...panels].sort((left, right) => {
    if (panelsShareRowBand(left, right)) {
      const horizontal = compareHorizontalPosition(left, right, direction);
      if (horizontal !== 0) return horizontal;
    }
    return (
      left.minY - right.minY ||
      left.centerY - right.centerY ||
      compareHorizontalPosition(left, right, direction) ||
      left.index - right.index
    );
  });

const sortPanelsRecursive = <T extends { points: PanelPoint[] }>(
  panels: Array<PanelLayout<T>>,
  direction: PanelReadingDirection,
): Array<PanelLayout<T>> => {
  if (panels.length <= 1) return [...panels];

  // Rows have priority whenever a clean Y-axis separator exists. A panel
  // spanning the separator blocks this split, so the recursion can fall back
  // to columns and continue inside the remaining groups.
  const rows = splitPanelsByAxis(panels, "y");
  if (rows.length > 1) {
    return rows.flatMap((group) => sortPanelsRecursive(group.panels, direction));
  }

  const columns = splitPanelsByAxis(panels, "x");
  if (columns.length > 1) {
    const orderedColumns =
      direction === "rtl" ? [...columns].reverse() : columns;
    return orderedColumns.flatMap((group) =>
      sortPanelsRecursive(group.panels, direction),
    );
  }

  return sortPanelsFallback(panels, direction);
};

export const sortPanels = <T extends { points: PanelPoint[] }>(
  panels: T[],
  direction: PanelReadingDirection,
): T[] => {
  if (panels.length <= 1) return [...panels];

  return sortPanelsRecursive(
    panels.map((panel, index) => getPanelLayout(panel, index)),
    direction,
  ).map((layout) => layout.panel);
};
