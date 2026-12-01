import type { ExecutableGraph } from "../graph/index.ts";
import type { ResultDataGraphSourceBinding } from "./source-binding.ts";

/** A separately executed pure result graph, without persisted source IDs or host authority. */
export type ResultDataGraphV1 = {
  version: 1;
  graph: ExecutableGraph;
  sources: Record<string, ResultDataGraphSourceBinding>;
  output: { nodeId: string; portId: string };
};
