import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceIsOpeningCallId } from "../../../../runtime/agents/index.ts";
import { automationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentRowsRange } from "../../data/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentStartReached } from "../../permission/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import { environmentStateDigest } from "../run-node/index.ts";

/**
 * `core.show_more`. Core's own opening call (never the model's) answers with
 * the current view, rendered with the run's ids, so the model has the view
 * before its first decision without a tool to look. A model call answers a
 * range of a collapsed run, and its ids become ones the model may name, or a
 * range of the rows a read came back with (`environmentRowsRange`).
 */
export function runEnvironmentShowMore(context: EnvironmentCallContext, input: { projectId: string; flowId: string; callId: string; value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult {
  const scope = { projectId: input.projectId, flowId: input.flowId };
  if (automationStudioLlmEvidenceIsOpeningCallId(input.callId)) {
    const session = environmentClientSession(context.environment, context.store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const rendering = context.views.present(scope, session.view);
    // A round that continues an attempt already got past its start.
    if (automationStudioEvidenceBuildScope()?.opening === "continuing") environmentStartReached.note(context.views, scope);
    const digest = environmentStateDigest(context, session.sessionId, session.view);
    return { kind: "llm_evidence_tool_execution", evidence: { view: rendering.text, settled: rendering.settled }, effectApplied: false, resultCode: "core.show_more.view", stateDigests: { before: digest, after: digest }, routeState: environmentRouteState(context.rules, session.view) };
  }
  const rows = environmentRowsRange(context.views.rows, scope, input.value);
  if (rows?.ok === false) return environmentRefusal(rows.code, rows.message);
  if (rows !== undefined) return { kind: "llm_evidence_tool_execution", evidence: rows.evidence, effectApplied: false, resultCode: "core.show_more.shown" };
  const more = context.views.showMore(scope, input.value);
  if (!more.ok) return environmentRefusal(more.code, more.message);
  return { kind: "llm_evidence_tool_execution", evidence: { more: more.text, range: more.range, total: more.total }, effectApplied: false, resultCode: "core.show_more.shown" };
}
