/** Jaccard index of two sets from their sizes and how many items they share; 0 when either is empty. */
export function environmentNodeOverlapOfShared(shared: number, leftSize: number, rightSize: number): number {
  if (!leftSize || !rightSize) return 0;
  return shared / (leftSize + rightSize - shared);
}
