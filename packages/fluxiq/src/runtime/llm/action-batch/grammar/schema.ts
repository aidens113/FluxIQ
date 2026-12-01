import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop/index.ts";
import { automationStudioLlmActionBatchAdmits } from "../admission.ts";

/** A batch uses the ordinary exact call variants, with executable node inputs only. */
export function automationStudioLlmActionBatchSchema(tools: readonly AutomationStudioLlmEvidenceTool[], calls: readonly JsonObject[]): JsonObject[] {
  const actions = calls.flatMap((call, index) => {
    const tool = tools[index]!;
    if (!automationStudioLlmActionBatchAdmits(tool)) return [];
    const variant = structuredClone(call);
    // The call variants already explain add, act and place once; a batch offers them bare, as every other variant does (t235).
    const authoring = variant.properties as JsonObject;
    for (const key of ["add", "act"]) if (authoring[key] !== undefined) delete (authoring[key] as JsonObject).description;
    if (authoring.place !== undefined) authoring.place = { type: "string" };
    if (tool.toolId === "core.run_node") {
      const properties = variant.properties as JsonObject;
      const input = properties.input as JsonObject;
      const inputProperties = input.properties as JsonObject | undefined;
      if (inputProperties?.write !== undefined) inputProperties.write = { const: false };
      const initial = tool.initialObservation?.input.node;
      const node = inputProperties?.node as JsonObject | undefined;
      if (typeof initial === "string" && Array.isArray(node?.enum)) node.enum = node.enum.filter((id) => id !== initial);
      if (Array.isArray(node?.enum) && node.enum.length === 0) return [];
    }
    return [variant];
  });
  return actions.length ? [{
    type: "object", additionalProperties: false, required: ["kind", "actions"],
    description: "Run known executable actions in order. Each receives its own result and saved step. Stop at a failure, a permission or person question, or changed source/targets. Use one call when fresh evidence is needed before choosing the next action. This is new work; core.run_nodes only replays prior calls.",
    properties: {
      kind: { const: "action_batch" },
      actions: { type: "array", minItems: 1, items: { oneOf: actions } }
    }
  }] : [];
}
