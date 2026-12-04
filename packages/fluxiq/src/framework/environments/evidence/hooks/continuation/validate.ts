import { environmentNodeParamSites } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceRuntimeBinding } from "../../../../../runtime/llm/index.ts";
import { environmentClientSession } from "../../../views/index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";
import { readEnvironmentNodeCall } from "../../run-node/index.ts";
import { environmentLineOfNode } from "./line-of-node.ts";

type Continue = NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["validateActionContinuation"]>;

/**
 * Whether the calls left of an ordered batch still stand on what the model wrote
 * them on. The model chose every target from the view before the batch's last
 * call (`before`) and has not read the one after it (`after`), so each target is
 * held against both: the line it stood on must read the same in each, and its id
 * must still be a shown, current node of the newest view that reads as it was
 * shown. Anything else stops the batch and the model decides again from the view
 * as it stands. A node the model was shown only as part of a range is in neither
 * view, so it stops the batch too. A call that names no node (a read of the whole
 * environment) stands on nothing a view could change. `shown` says whether what
 * the model was shown may be looked up now; without it nothing can be checked.
 */
export function validateEnvironmentContinuation(context: EnvironmentCallContext, input: Parameters<Continue>[0], shown: boolean): ReturnType<Continue> {
  const { environment, names, store, views } = context;
  const before = viewText(input.before);
  const after = viewText(input.after);
  const session = environmentClientSession(environment, store);
  if (before === undefined || after === undefined || !shown || !session.ok) return { ok: false, reason: "source_unavailable" };
  const scope = { projectId: input.projectId, flowId: input.flowId };
  for (const { toolId, input: value } of input.remaining) {
    if (toolId !== AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) continue;
    const node = typeof value.node === "string" ? value.node : "";
    const actionName = names.actionOf(node);
    const action = actionName === undefined ? undefined : environment.actions[actionName];
    const reading = actionName === undefined || action === undefined ? undefined : readEnvironmentNodeCall(actionName, node, action, value);
    if (action === undefined || reading === undefined || !reading.ok) return { ok: false, reason: "target_unavailable" };
    for (const { value: id, above } of environmentNodeParamSites(action, reading.call.params)) {
      if (above || typeof id !== "string") return { ok: false, reason: "target_unavailable" };
      const chosen = environmentLineOfNode(before, id);
      const stands = environmentLineOfNode(after, id);
      if (chosen === undefined || stands === undefined) return { ok: false, reason: "target_unavailable" };
      const current = views.resolve(scope, session.view, id);
      if (!current.ok) return { ok: false, reason: current.code === "environment.node.changed" ? "target_changed" : "target_unavailable" };
      if (chosen !== stands) return { ok: false, reason: "target_changed" };
    }
  }
  return { ok: true };
}

/** The view an answer carries, as the model reads it. */
function viewText(value: JsonValue): string | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) && typeof value.view === "string" ? value.view : undefined;
}
