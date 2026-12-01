import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceIsOpeningCallId } from "../../../../runtime/agents/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentClientSession, environmentViewDigest } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";

/**
 * `core.show_more`. Core's own opening call (never the model's) answers with
 * the current view, rendered with the run's ids, so the model has the view
 * before its first decision without a tool to look. A model call answers a
 * range of a collapsed run, and its ids become ones the model may name.
 */
export function runEnvironmentShowMore(context: EnvironmentCallContext, input: { projectId: string; flowId: string; callId: string; value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult {
  const scope = { projectId: input.projectId, flowId: input.flowId };
  if (automationStudioLlmEvidenceIsOpeningCallId(input.callId)) {
    const session = environmentClientSession(context.environment, context.store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const rendering = context.views.present(scope, session.view);
    const digest = environmentViewDigest(session.view);
    return { kind: "llm_evidence_tool_execution", evidence: { view: rendering.text, settled: rendering.settled }, effectApplied: false, resultCode: "core.show_more.view", stateDigests: { before: digest, after: digest } };
  }
  const more = context.views.showMore(scope, input.value);
  if (!more.ok) return environmentRefusal(more.code, more.message);
  return { kind: "llm_evidence_tool_execution", evidence: { more: more.text, range: more.range, total: more.total }, effectApplied: false, resultCode: "core.show_more.shown" };
}
