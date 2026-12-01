import { environmentNodeSetOverlap } from "./set-overlap.ts";

/** Two structural paths: 1 when the same once trimmed, else the overlap of their case-folded segments. */
export function environmentNodePathSimilarity(left: { trimmed: string; segments: ReadonlySet<string> }, right: { trimmed: string; segments: ReadonlySet<string> }): number {
  if (left.trimmed === right.trimmed) return 1;
  return environmentNodeSetOverlap(left.segments, right.segments);
}
