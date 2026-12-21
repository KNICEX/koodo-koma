// koma-core returns a permutation of the original panel indices per direction.
export const panelsInReadingOrder = <T>(
  panels: T[],
  indices: number[] | undefined
): T[] => {
  if (
    !Array.isArray(indices) ||
    indices.length !== panels.length ||
    new Set(indices).size !== panels.length ||
    !indices.every((i) => Number.isInteger(i) && i >= 0 && i < panels.length)
  ) {
    return panels;
  }
  return indices.map((i) => panels[i]);
};
