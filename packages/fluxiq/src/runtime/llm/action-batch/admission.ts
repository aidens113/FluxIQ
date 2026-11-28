import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../evidence-loop/index.ts";

/** Only host executors participate. Model controls, prior-call replay and draft writing never do. */
export function automationStudioLlmActionBatchAdmits(tool: AutomationStudioLlmEvidenceTool, input?: JsonObject): boolean {
  if (tool.toolId.startsWith("core.") && tool.toolId !== "core.run_node") return false;
  if (tool.toolId !== "core.run_node" && tool.batchable !== true) return false;
  if (!input) return true;
  if (tool.toolId === "core.run_node") {
    if (Object.keys(input).some((key) => !["node", "parameters", "consequences", "write"].includes(key))) return false;
    if (input.write === true || typeof input.node !== "string") return false;
    // The caller's internal opening observation stays internal even if an older offer still names it.
    if (input.node === tool.initialObservation?.input.node) return false;
  }
  return true;
}
