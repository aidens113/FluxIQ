import { automationStudioLlmEvidenceIsOpeningCallId } from "../../../../../runtime/agents/index.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, automationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentClientSession, environmentPassiveViewText, environmentViewDigest } from "../../../views/index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";
import { environmentRefusal } from "../../refusal.ts";

/**
 * The look Core takes itself, never the model: the before and after a judge is
 * shown, and the view a run ended on. Core sends the environment's opening tool
 * (`core.show_more`, or `core.run_node` with empty input when it carries the
 * opening arrival) as its own move (the evidence build scope's `move`), and is
 * answered with the newest view the client sent. It presents nothing: the model
 * was not shown this view, so what the model may name stays what it was shown
 * (`environmentPassiveViewText`). Nothing for any other call, a round's opening
 * call among them: that one the model reads, so it is presented.
 */
export function environmentCoreLook(context: EnvironmentCallContext, input: { callId: string; toolId: string; value?: unknown }): AutomationStudioLlmEvidenceToolExecutionResult | undefined {
  if (automationStudioEvidenceBuildScope()?.move !== "core" || automationStudioLlmEvidenceIsOpeningCallId(input.callId)) return undefined;
  const isShowMoreLook = input.toolId === CORE_SHOW_MORE_TOOL_ID;
  const isRunNodeLook = input.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID && isEmptyObject(input.value);
  if (!isShowMoreLook && !isRunNodeLook) return undefined;
  const session = environmentClientSession(context.environment, context.store);
  if (!session.ok) return environmentRefusal(session.code, session.message);
  const digest = environmentViewDigest(session.view);
  return {
    kind: "llm_evidence_tool_execution",
    evidence: { view: environmentPassiveViewText(session.view, context.environment.attributes), settled: session.view.settled },
    effectApplied: false,
    resultCode: "core.show_more.view",
    stateDigests: { before: digest, after: digest }
  };
}

function isEmptyObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;
}
