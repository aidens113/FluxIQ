import { environmentNodeBoundsCloseness } from "./bounds-closeness.ts";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "./calibration.ts";
import { environmentNodePairsShare } from "./pairs-share.ts";
import { environmentNodePathSimilarity } from "./path-similarity.ts";
import type { PreparedEnvironmentNodeAttribute } from "./prepared-attribute.ts";
import { environmentNodeSetOverlap } from "./set-overlap.ts";
import { floorEnvironmentNodeSimilarity } from "./similarity-floor.ts";
import { environmentNodeTextSimilarity } from "./text-similarity.ts";

/** `compareEnvironmentNodeAttribute` over two prepared values of the same kind; `null` when their kinds differ. */
export function comparePreparedEnvironmentNodeAttributes(saved: PreparedEnvironmentNodeAttribute, candidate: PreparedEnvironmentNodeAttribute): number | null {
  switch (saved.compare) {
    case "exact":
      if (candidate.compare !== "exact") return null;
      return saved.normalized === candidate.normalized ? 1 : CALIBRATION.exact.contradicted;
    case "loose":
      if (candidate.compare !== "loose") return null;
      return saved.normalized === candidate.normalized ? 1 : CALIBRATION.loose.against;
    case "text":
      return candidate.compare === "text" ? floorEnvironmentNodeSimilarity("text", environmentNodeTextSimilarity(saved, candidate)) : null;
    case "path":
      return candidate.compare === "path" ? floorEnvironmentNodeSimilarity("path", environmentNodePathSimilarity(saved, candidate)) : null;
    case "set":
      return candidate.compare === "set" ? floorEnvironmentNodeSimilarity("set", environmentNodeSetOverlap(saved.items, candidate.items)) : null;
    case "pairs":
      return candidate.compare === "pairs" ? environmentNodePairsShare(saved.asked, candidate.held) : null;
    case "bounds":
      return candidate.compare === "bounds" ? environmentNodeBoundsCloseness(saved.bounds, candidate.bounds).similarity : null;
  }
}
