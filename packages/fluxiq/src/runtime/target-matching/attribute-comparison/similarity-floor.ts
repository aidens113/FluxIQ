import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "./calibration.ts";

/** A raw `text`, `path` or `set` similarity below its kind's floor counts against; any other kind's similarity is final as it is. */
export function floorEnvironmentNodeSimilarity(compare: EnvironmentNodeCompare, similarity: number): number {
  switch (compare) {
    case "text":
      return similarity >= CALIBRATION.text.floor ? similarity : CALIBRATION.text.against;
    case "path":
      return similarity >= CALIBRATION.path.floor ? similarity : CALIBRATION.path.against;
    case "set":
      return similarity >= CALIBRATION.set.floor ? similarity : CALIBRATION.set.against;
    default:
      return similarity;
  }
}
