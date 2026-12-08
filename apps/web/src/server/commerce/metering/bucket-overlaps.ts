/** The aligned intervals `[fromMs, toMs)` overlaps, with how many milliseconds it spends in each. */
export function bucketOverlaps(fromMs: number, toMs: number, intervalMs: number): Array<{ startMs: number; overlapMs: number }> {
  const overlaps: Array<{ startMs: number; overlapMs: number }> = [];
  for (let startMs = Math.floor(fromMs / intervalMs) * intervalMs; startMs < toMs; startMs += intervalMs) {
    const overlapMs = Math.min(toMs, startMs + intervalMs) - Math.max(fromMs, startMs);
    if (overlapMs > 0) overlaps.push({ startMs, overlapMs });
  }
  return overlaps;
}
