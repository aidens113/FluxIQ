// A paid decision stopped before tool execution still leaves a trace row,
// answered `not_offered`. Unknown tool names are never written as Core identifiers.
import type { AutomationStudioLlmUsageSummary } from "../harness/index.ts";
import type { AutomationStudioLlmEvidenceLoopTrace } from "./trace.ts";

/** A paid final decision withheld from execution. */
export function automationStudioLlmEvidenceFinalDecisionRow(
  iteration: number,
  decision: { toolId: string; usage?: AutomationStudioLlmUsageSummary | undefined },
  toolIds: ReadonlySet<string>
): AutomationStudioLlmEvidenceLoopTrace {
  const usage = decision.usage ? { usage: decision.usage } : {};
  const resultCode = "llm_evidence_loop.not_offered";
  return toolIds.has(decision.toolId)
    ? { iteration, decision: "tool_call", toolId: decision.toolId, resultCode, ...usage }
    : { iteration, decision: "unusable", resultCode, ...usage };
}
