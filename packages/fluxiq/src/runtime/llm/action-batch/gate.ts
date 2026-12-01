import type { AutomationStudioLlmEvidenceDecisionHandlerContext } from "../decision-handlers/index.ts";
import type { AutomationStudioLlmEvidenceLoopDecision, AutomationStudioLlmEvidenceTool } from "../evidence-loop/index.ts";
import type { automationStudioLlmEvidenceToolAdmission } from "../prior-nodes/index.ts";
import { automationStudioLlmActionBatchAdmits } from "./admission.ts";
import type { AutomationStudioLlmActionBatchControls } from "./controls.ts";

type Call = Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "tool_call" }>;
type Next = ReturnType<AutomationStudioLlmActionBatchControls["refused"]> | ReturnType<AutomationStudioLlmActionBatchControls["answered"]>;
type Gate =
  | { allowed: true; tool: AutomationStudioLlmEvidenceTool; signature: string }
  | { allowed: false; reason: "budget_exhausted" | "not_offered" | "action_not_executable" | "repeat_refused"; next?: Next };

/** The ordinary offering, loop-check and refusal handling apply before every new batch member. */
export function automationStudioLlmActionBatchGate(ctx: AutomationStudioLlmEvidenceDecisionHandlerContext, iteration: number, call: Call, read: ReturnType<typeof automationStudioLlmEvidenceToolAdmission> & { deadline: boolean }, controls: AutomationStudioLlmActionBatchControls): Gate {
  ctx.counters.unusableInARow = 0;
  if (read.deadline || read.final) return { allowed: false, reason: "budget_exhausted" };
  const unavailable = !read.tool || read.withheld || read.nodeOffered === false;
  const unexecutable = read.tool !== undefined && !automationStudioLlmActionBatchAdmits(read.tool, call.input);
  const tried = unavailable || unexecutable ? undefined : read.triedHere ?? (read.answered ? undefined : controls.check(ctx, call));
  if (!unavailable && !unexecutable && !tried && !read.answered && read.tool && read.signature) return { allowed: true, tool: read.tool, signature: read.signature };
  const handled = tried ? controls.refused(ctx, iteration, call, tried)
    : controls.answered(ctx, iteration, call, unavailable || unexecutable ? "llm_evidence_loop.not_offered" : read.code ?? "llm_evidence_loop.not_offered", read.by ?? "", read.signature ?? JSON.stringify([call.toolId, call.input]));
  const steer = handled.kind === "continue" ? ctx.loops.steerOwed() : undefined;
  if (steer) controls.caught(ctx, iteration, steer);
  const next = !tried && handled.kind === "continue" && !steer ? ctx.loopOverdue(iteration) ?? handled : handled;
  return { allowed: false, reason: unavailable ? "not_offered" : unexecutable ? "action_not_executable" : "repeat_refused", next };
}
