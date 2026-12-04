import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { CORE_SHOW_MORE_TOOL_ID } from "../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../../../runtime/llm/index.ts";

/**
 * `core.show_more`, the environment's only tool of its own: a range of a
 * collapsed run of the current view, or of the rows a read came back with. The environment's actions are not tools;
 * they are nodes of the library, run through Core's `core.run_node`.
 *
 * There is no tool to look: the view reaches the model before its first
 * decision as the opening answer of `core.show_more` (its `initialObservation`,
 * which only Core sends), and with every node's answer after that. A model
 * call of `core.show_more` must name a run and a range.
 */
export function environmentShowMoreTool(environment: Environment): AutomationStudioLlmEvidenceTool {
  return {
    toolId: CORE_SHOW_MORE_TOOL_ID,
    description: `Show a range of entries of one collapsed run in the current ${environment.words.view}, with their ids, or a range of the rows a read came back with. Copy the run id from the ${environment.words.view} or from the rows; the range is zero-based and half-open. It reads what was captured and changes nothing.`,
    inputSchema: {
      type: "object",
      properties: { run: { type: "string" }, startIndex: { type: "integer", minimum: 0 }, endIndexExclusive: { type: "integer", minimum: 1 } },
      required: ["run", "startIndex", "endIndexExclusive"],
      additionalProperties: false
    },
    effect: "observe",
    initialObservation: { input: {} }
  };
}
