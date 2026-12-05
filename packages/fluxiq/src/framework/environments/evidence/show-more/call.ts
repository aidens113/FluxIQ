import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceIsOpeningCallId } from "../../../../runtime/agents/index.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "../../../../runtime/environment-nodes/index.ts";
import { automationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentRowsRange } from "../../data/index.ts";
import { environmentRouteState } from "../../host-runtime/index.ts";
import { environmentStartReached } from "../../permission/index.ts";
import { environmentClientSession } from "../../views/index.ts";
import type { EnvironmentCallContext } from "../call-context.ts";
import { environmentRefusal } from "../refusal.ts";
import { environmentStateDigest } from "../run-node/index.ts";

/**
 * `core.show_more`. Core's own look the model reads answers with the current
 * view, rendered with the run's ids, so the model has the view without a tool
 * to look: the loop's opening call, before the first decision, and the look a
 * forward run of the draft ends with (`core.run_flow`,
 * `runtime/llm/node-tools/run/flow-part.ts`), which Core frames `look: "shown"`
 * (`runtime/llm/harness-options/shown-core-look.ts`). That look goes under the
 * run's own call id, not an opening one, and was refused `core.show_more.invalid`
 * while only an opening id was answered (t1147). Both are said by Core, never by
 * the call's input: a model's call with no range is still refused, as the tool's
 * schema requires a run and a range. A look Core takes for itself, which the
 * model is not shown, is `../hooks/look/` and never reaches here. A model call
 * answers a range of a collapsed run, and its ids become ones the model may
 * name, or a range of the rows a read came back with (`environmentRowsRange`).
 */
export function runEnvironmentShowMore(context: EnvironmentCallContext, input: { projectId: string; flowId: string; callId: string; value: JsonObject }): AutomationStudioLlmEvidenceToolExecutionResult {
  const scope = { projectId: input.projectId, flowId: input.flowId };
  const frame = automationStudioEvidenceBuildScope();
  if (automationStudioLlmEvidenceIsOpeningCallId(input.callId) || frame?.look === "shown") {
    const session = environmentClientSession(context.environment, context.store);
    if (!session.ok) return environmentRefusal(session.code, session.message);
    const rendering = context.views.present(scope, session.view);
    // A round that continues an attempt already got past its start (only an opening call is framed `opening`).
    if (frame?.opening === "continuing") environmentStartReached.note(context.views, scope);
    const digest = environmentStateDigest(context, session.sessionId, session.view);
    return { kind: "llm_evidence_tool_execution", evidence: { view: rendering.text, settled: rendering.settled }, effectApplied: false, resultCode: "core.show_more.view", stateDigests: { before: digest, after: digest }, routeState: environmentRouteState(context.rules, session.view) };
  }
  const rows = environmentRowsRange(context.views.rows, scope, input.value);
  if (rows?.ok === false) return environmentRefusal(rows.code, rows.message);
  if (rows !== undefined) return { kind: "llm_evidence_tool_execution", evidence: rows.evidence, effectApplied: false, resultCode: "core.show_more.shown" };
  const more = context.views.showMore(scope, input.value);
  if (!more.ok) {
    if (more.code === `${CORE_SHOW_MORE_TOOL_ID}.unknown_run`) {
      const viewWord = context.environment.words.view;
      return environmentRefusal(
        more.code,
        `${more.message} ${CORE_SHOW_MORE_TOOL_ID} only pages captured data runs ("rows-N" or "rows-N-left-out") or a collapsed run id shown in the current ${viewWord}, never a ${viewWord} group like "top".`
      );
    }
    return environmentRefusal(more.code, more.message);
  }
  return { kind: "llm_evidence_tool_execution", evidence: { more: more.text, range: more.range, total: more.total }, effectApplied: false, resultCode: "core.show_more.shown" };
}
