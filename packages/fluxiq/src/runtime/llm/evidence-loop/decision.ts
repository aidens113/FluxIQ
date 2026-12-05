// What one provider call may come back as: run a tool, edit the draft, or
// finish. The grammar that parses a reply into one of these, and the schema the
// model is shown, are in `../evidence-loop-decision.ts`; this is only the shape
// the loop then acts on.

import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioFlowDraftAmendment } from "../../flow-authoring/draft/index.ts";
import type { AutomationStudioLlmUsageSummary } from "../harness/index.ts";

/**
 * `bound` is a call that runs now with a binding in its parameters (t1144): the
 * call as the model wrote it, each binding in place, which its step keeps;
 * `input` is the same call with each binding resolved against this run, which
 * is what runs (`../../flow-authoring/draft/run-now-bindings.ts`).
 */
type ToolCall = { kind: "tool_call"; callId: string; toolId: string; input: JsonObject; bound?: JsonObject; add?: true; act?: string; place?: string; usage?: AutomationStudioLlmUsageSummary };

export type AutomationStudioLlmEvidenceLoopDecision =
  /**
   * Run one tool. `add` puts the step it takes into the Flow if it works, and
   * `act` names the instructed act that step does, and `place` the places on
   * the route the person named it is on (D phase 2); all only where the model
   * authors its draft (`../../flow-draft/step.ts`, `taken`).
   */
  | ToolCall
  /** New executable calls, settled separately in order. Usage belongs to the one model response. */
  | { kind: "action_batch"; actions: readonly Omit<ToolCall, "usage">[]; usage?: AutomationStudioLlmUsageSummary }
  /** An edit to the draft the loop is accruing. Offered only once there is a step to edit. */
  | { kind: "amend_draft"; amendments: readonly AutomationStudioFlowDraftAmendment[]; usage?: AutomationStudioLlmUsageSummary }
  /** `processing` is the task's result processing declared with the completion itself (`../evidence-loop-decision.ts`, `COMPLETION_PROCESSING_SCHEMA`). */
  | { kind: "complete"; result: JsonObject; processing?: JsonObject; usage?: AutomationStudioLlmUsageSummary };
