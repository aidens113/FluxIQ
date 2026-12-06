// One model decision of an attempt, as the template's (`../../../service.ts`'s evidence round) with
// four differences.
//
// **The role's guidance on the provider** (`../../../../../runtime/answer-first/guidance/`), through
// the seam the project supervisor's takes.
//
// **The run's inputs by name, first** (`./inputs-entry.ts`, t1144): constant for the attempt, so it
// changes no prefix; the model binds a step to an input by its name, never Core by an equal value.
//
// **A fresh round's note in front of the evidence.** It is constant for the round, so every
// request stays a byte prefix of the next, and being a `core.` entry it is read as Core's. From
// the second round on, what the earlier rounds did and found follows it, constant for the round
// as well (`../earlier-rounds/`, t1014).
//
// **The result's header in a fixed slot, as the current view is carried** (lane t905, design (b)1): Core's
// own entry, last in the window and worked out from the attempt's one result on every request
// (`../result-feed/`), so it cannot go stale. The draft is read into the result first, so the header is
// about the draft this request shows. What the decision says its call is (added, a rerun of a kept
// step, or a look) is told to the result before the call runs.
//
// **A silent model service is waited out in place.** A fault that came back as one is retried inside
// the call (`../../../../../runtime/models/retry/call.ts`); one that ran past its deadline comes back
// here. A new round could only look again at what this one already held, so the wait happens here,
// inside the decision, with nothing else changed: the same state, the same evidence, asked again (the
// keep-going table decides the wait, and an empty balance ends it). The wait costs nothing, the chat
// says it, and a Stop wakes it. The request that went unanswered may have been billed, so it was
// charged as it failed (`../../../../../runtime/llm/build-purse/call-admission.ts`), and the purse ends a
// model that keeps being paid for and never answers.

import { automationStudioAnswerFirstNext } from "../../../../../runtime/answer-first/keep-going/index.ts";
import { automationStudioActivityDecisionReason } from "../../../../../runtime/automation-activity/index.ts";
import { flowBootstrapHarnessFailure } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioLlmEvidenceLoopDecision, AutomationStudioLlmEvidenceLoopInput, AutomationStudioLlmProvider, AutomationStudioLlmTaskResult } from "../../../../../runtime/llm/index.ts";
import { automationStudioLlmProviderUnanswered, automationStudioLlmUnusableDecisionError } from "../../../../../runtime/llm/index.ts";
import { AutomationStudioLlmProviderError, type AutomationStudioLlmProviderErrorCode } from "../../../../../runtime/models/failures/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_COMPLETION_SCHEMA, automationStudioAnswerFirstUnboundInputs } from "../completion/index.ts";
import { automationStudioAnswerFirstResultIntermediate, type AutomationStudioAnswerFirstResultIntent } from "../result-feed/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioAnswerFirstInputsEntry } from "./inputs-entry.ts";
import { automationStudioAnswerFirstKeep } from "./keep.ts";
import { automationStudioAnswerFirstModelServiceWait } from "./say.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";

const BALANCE_CODE = "llm.provider_balance_exhausted";
const SERVER_ERROR_CODE = "llm.provider_http_error";
/** A throw nobody named (`../../../../../runtime/models/failures/contracts.ts`). */
const UNNAMED_CODE = "llm.provider_request_failed";
const NOTE_TOOL_ID = "core.attempt_note";
/** The fixed slot the result's header rides in (header). */
const RESULT_TOOL_ID = "core.result";

type Decide = AutomationStudioLlmEvidenceLoopInput["decide"];

/** The loop's `decide` for one round. */
export function automationStudioAnswerFirstDecide(run: AutomationStudioAnswerFirstAttemptRun, round: { ordinal: number; note: JsonObject | undefined; earlier?: { callId: string; toolId: string; value: JsonObject } | undefined; /** Ends the round where no client is connected (`../client-wait/round-watch.ts`): no model is asked then. */ clientHere(): void; provider: AutomationStudioLlmProvider; startLocation: string | undefined }): Decide {
  const { input } = run;
  const denied = input.binding?.deniedEvidenceKeys ?? [];
  // Read once, as the round starts: the run's inputs and the names of its secrets do not change within it.
  const inputs = automationStudioAnswerFirstInputsEntry(input.caller?.inputs, Object.keys(automationStudioRunSecrets() ?? {}));
  return input.routing.observing(async ({ iteration, tools, evidence, decisionSchema, canComplete, signal }) => {
    input.cancellation.checkpoint();
    input.creation.endIfReadingRefused();
    run.decidedAt = iteration;
    run.result.draft(run.steps);
    const unboundInputs = automationStudioAnswerFirstUnboundInputs(run);
    const slot = { callId: RESULT_TOOL_ID, toolId: RESULT_TOOL_ID, value: { result: run.result.slot(), processingMode: run.result.processingDeclaration() === undefined ? "legacy" : "automatic", ...(unboundInputs === undefined ? {} : { unboundInputs }) } };
    const window = [...(inputs ? [inputs] : []), ...(round.note ? [{ callId: `${NOTE_TOOL_ID}.${round.ordinal}`, toolId: NOTE_TOOL_ID, value: round.note }] : []), ...(round.earlier ? [round.earlier] : []), ...evidence, slot];
    const shown = input.routing.shown(window, denied);
    for (;;) {
      round.clientHere();
      const decision = await input.runHarness({
        taskKind: "evidence_tool_decision", projectId: input.projectId, flowId: input.flowId, ...input.promptInstructions,
        evidenceLoop: { iteration, tools, evidence: shown.evidence.map((item) => ({ ...item })), decisionSchema, completionSchema: AUTOMATION_STUDIO_ANSWER_FIRST_COMPLETION_SCHEMA, canComplete },
        flowBootstrap: { registry: input.registry, resolution: input.resolution, size: input.size, routing: shown.context, describedNodeIds: input.nodeDescriptions.ids(), ...(round.startLocation === undefined ? {} : { startLocation: round.startLocation }) },
        provider: round.provider,
        ...(input.provider.tokenLimits ? { tokenLimits: input.provider.tokenLimits } : {}),
        ...(input.provider.timeoutMs !== undefined ? { timeoutMs: input.provider.timeoutMs } : {}),
        expectedOutput: "evidence_tool_decision",
        ...(signal ? { signal } : {})
      });
      counted(run, decision);
      if (decision.ok && decision.response?.kind === "evidence_tool_decision") {
        run.backoffs = 0;
        run.decidedAfterRun = true;
        run.claim = decision.response.decision.kind === "tool_call" ? decision.response.decision.act : undefined;
        run.result.expect(intentOf(run, decision.response.decision));
        // What this spent is on the row before it can act, so a process that dies leaves it counted.
        await automationStudioAnswerFirstKeep(run);
        return automationStudioActivityDecisionReason.attach({ ...decision.response.decision, ...(decision.usage ? { usage: decision.usage } : {}) }, decision.response.summary);
      }
      const codes = decision.diagnostics.filter((diagnostic) => diagnostic.severity === "error").map((diagnostic) => diagnostic.code);
      if (codes.includes(BALANCE_CODE)) throw new AutomationStudioLlmProviderError(BALANCE_CODE, "The model service says the account has no balance left.");
      const silent = automationStudioLlmProviderUnanswered(codes) ? await waitedOut(run, decision, codes, signal) : false;
      if (!silent) throw automationStudioLlmUnusableDecisionError(decision) ?? flowBootstrapHarnessFailure(decision);
    }
  });
}

/**
 * The wait the table gives this silence, taken. False where the table says it is not one to wait for: a request the
 * provider refused (a 4xx) is no silence, and is thrown as the refusal it is (t1100). The table is handed the status the
 * provider answered with and its refusal; only a server error whose status went unrecorded is taken for a 5xx.
 */
async function waitedOut(run: AutomationStudioAnswerFirstAttemptRun, decision: AutomationStudioLlmTaskResult, codes: readonly string[], signal: AbortSignal | undefined): Promise<boolean> {
  // A Stop that ended the call's own retries: nothing more is waited for, or said to be.
  run.input.cancellation.checkpoint();
  const code = codes[0] as AutomationStudioLlmProviderErrorCode | typeof UNNAMED_CODE;
  const recorded = decision.diagnostics.find((diagnostic) => diagnostic.severity === "error" && diagnostic.code === code)?.metadata?.providerStatus;
  const status = typeof recorded === "number" ? recorded : code === SERVER_ERROR_CODE ? 503 : undefined;
  // A throw nobody named goes to the table as the failure it was kept as, which says what was thrown.
  const error = code === UNNAMED_CODE ? flowBootstrapHarnessFailure(decision) : new AutomationStudioLlmProviderError(code, "The model service gave no answer.", false, status, undefined, undefined, decision.providerRefusal);
  const next = automationStudioAnswerFirstNext({ end: { kind: "thrown", error }, aborted: false, purseRefused: false, achieved: false, backoffs: Math.max(run.backoffs, run.pacing.asks.unansweredInARow - 1) });
  if (next.kind !== "backoff") return false;
  run.backoffs += 1;
  run.waitedMs += next.waitMs;
  run.pacing.asks.waited();
  await automationStudioAnswerFirstModelServiceWait({ say: next.say, waitMs: next.waitMs, sleep: () => run.ports.sleep(next.waitMs, signal) });
  run.input.cancellation.checkpoint();
  return true;
}

function counted(run: AutomationStudioAnswerFirstAttemptRun, decision: AutomationStudioLlmTaskResult): void {
  run.usage.estimatedInputTokens += decision.request.estimatedInputTokens;
  run.usage.inputTokens += decision.usage?.inputTokens ?? 0;
  run.usage.outputTokens += decision.usage?.outputTokens ?? 0;
  run.usage.totalTokens += decision.usage?.totalTokens ?? 0;
}

/**
 * What a decision says its call is, for the result (header): a call that joins the draft as it runs, or a rerun of a
 * step in the Flow. The framework drafts the Flow from the calls that worked (t1037), so every call joins it, with or
 * without `add`: there is no read outside the draft, and so no look among the reads.
 */
function intentOf(run: AutomationStudioAnswerFirstAttemptRun, decision: AutomationStudioLlmEvidenceLoopDecision): AutomationStudioAnswerFirstResultIntent | undefined {
  if (decision.kind === "tool_call") return { kind: "add", position: run.steps.length + 1, intermediate: automationStudioAnswerFirstResultIntermediate(decision.input) };
  if (decision.kind !== "amend_draft") return undefined;
  const rerun = decision.amendments.find((amendment) => amendment.change === "rerun");
  const step = rerun ? run.steps.find((each) => each.position === rerun.step) : undefined;
  return step?.disposition === "kept" ? { kind: "rerun", step } : undefined;
}
