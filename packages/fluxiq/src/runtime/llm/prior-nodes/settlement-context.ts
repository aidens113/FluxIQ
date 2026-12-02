import type { AutomationStudioLlmEvidenceDecisionHandlerContext } from "../decision-handlers/index.ts";

/** Shared counters/history stay live; only authoring is disabled. */
export function automationStudioLlmPriorNodesSettlementContext(context: AutomationStudioLlmEvidenceDecisionHandlerContext): AutomationStudioLlmEvidenceDecisionHandlerContext {
  return {
    ...context, draftRecord: () => false, observeToolFailures: true,
    get lastAction() { return context.lastAction; },
    set lastAction(value) { context.lastAction = value; }
  };
}
