import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "./calibration.ts";
import { environmentNodeSetOverlap } from "./set-overlap.ts";

/** Two normalized texts and their words: 1 when the same, the containment constant when one holds the other, else word overlap. */
export function environmentNodeTextSimilarity(left: { normalized: string; words: ReadonlySet<string> }, right: { normalized: string; words: ReadonlySet<string> }): number {
  if (left.normalized === right.normalized) return 1;
  if (left.normalized.includes(right.normalized) || right.normalized.includes(left.normalized)) return CALIBRATION.text.containment;
  return environmentNodeSetOverlap(left.words, right.words);
}
