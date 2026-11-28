import type { JsonObject } from "../../../../core/index.ts";
import type { ProcessingContext } from "../processing/index.ts";

/**
 * What a compiled pipeline node runs with when the engine runs it as an ordinary node: the node's own
 * inputs, with no I/O ports. Service orchestration remains outside components.
 */
export function pipelineNodeContext(inputs: JsonObject, signal?: AbortSignal): ProcessingContext {
  return { runId: "pipeline-node", inputs, ...(signal ? { signal } : {}) };
}
