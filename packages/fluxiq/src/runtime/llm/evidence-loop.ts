import { runAgentIterations, type AgentIterationResult } from "../agents/iteration/index.ts";
import type { JsonObject, JsonValue } from "../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_REDIRECT_AT_STEPS_WITHOUT_PROGRESS } from "../loop-limits/index.ts";
import {
  AUTOMATION_STUDIO_FLOW_DRAFT_DRY_RUN_TOOL_ID,
  automationStudioFlowDraftComposeInPlace, automationStudioFlowDraftSettleLoopCovered,
  automationStudioFlowDraftReplaySignature, automationStudioFlowDraftStepCopy,
  automationStudioFlowDraftStepIsAction,
  automationStudioFlowDraftStepIsProposable, automationStudioFlowDraftStepWordsOf, automationStudioFlowDraftSetRoutePlaces,
  type AutomationStudioFlowDraftStep
} from "../flow-authoring/draft/index.ts";
import {
  AutomationStudioLlmDecisionContextRecorder,
  automationStudioLlmDecisionContextShown,
  automationStudioLlmDecisionContextSignature,
  automationStudioLlmDecisionContextSupersede, automationStudioLlmEvidenceViewGroups
} from "./decision-context/index.ts";
// What the loop does with each kind of answer it gives the model, handed the loop's state as one context object (`decision-handlers/`).
import {
  automationStudioLlmEvidenceAnswerCheck,
  automationStudioLlmEvidenceClaimWrittenAct,
  automationStudioLlmEvidenceHandleAmendment, automationStudioLlmEvidenceSettleHeldAmendments,
  automationStudioLlmEvidenceHandleAnsweredRequest, automationStudioLlmEvidenceLoopCaught, automationStudioLlmEvidenceLoopCheck, automationStudioLlmEvidenceLoopOverdue, automationStudioLlmEvidenceLoopRaise, automationStudioLlmEvidenceLoopRan,
  automationStudioLlmEvidenceHandleRefusedRepeat, automationStudioLlmEvidenceRefusedCallRun, automationStudioLlmEvidenceRerunChangedNothing, automationStudioLlmEvidenceSearchingWithoutActing,
  automationStudioLlmEvidenceHandleCompletion, automationStudioLlmEvidenceHandleLoopDecision, automationStudioLlmEvidenceStallNow, AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID,
  automationStudioLlmEvidenceHandleFailedCall,
  automationStudioLlmEvidenceReaskOutcome,
  automationStudioLlmEvidenceShowVerifiedRepeat,
  type AutomationStudioLlmEvidenceAnswerCheckOutcome,
  type AutomationStudioLlmEvidenceDecisionHandlerContext,
  type AutomationStudioLlmEvidenceLoopCounters, type AutomationStudioLlmEvidenceRerunHeld,
  type AutomationStudioLlmEvidenceRowTransition as RowTransition
} from "./decision-handlers/index.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_NO_PROGRESS_TOOL_ID,
  AUTOMATION_STUDIO_LLM_EVIDENCE_REQUEST_CHECK_TOOL_ID,
  automationStudioLlmEvidenceAmendmentMemory,
  automationStudioLlmEvidenceDecisionRefusal, automationStudioLlmEvidenceReadTests, automationStudioLlmEvidenceCarriedSteps,
  automationStudioLlmEvidenceCallDiagnostic as callDiagnostic,
  automationStudioLlmEvidenceCallRecord as callRecord,
  automationStudioLlmEvidenceResumeEntry,
  automationStudioLlmEvidenceLoopAddUsage,
  automationStudioLlmEvidenceLoopEmptyAccounting,
  automationStudioLlmEvidenceRedirectFacts,
  automationStudioLlmEvidenceLoopFailure as failure, automationStudioLlmEvidenceLoopToolSetIssue,
  automationStudioLlmEvidenceNoProgress, automationStudioLlmEvidenceRefusalRun, automationStudioLlmEvidenceRefusedAgainEnds, automationStudioLlmEvidenceUnreadableReplies,
  automationStudioLlmEvidenceUnusedCallId, automationStudioLlmEvidenceOpeningCallId, automationStudioLlmEvidenceLoopProgressTrace, automationStudioLlmEvidenceFinalDecisionRow, automationStudioLlmEvidenceLoopPurse,
  type AutomationStudioLlmEvidenceLoopDecision, type AutomationStudioLlmEvidenceTool,
  type AutomationStudioLlmEvidenceLoopExhaustedBound,
  type AutomationStudioLlmEvidenceLoopResult,
  automationStudioLlmEvidenceRerunReplaced,
  automationStudioLlmEvidenceAuthoredProgress, automationStudioLlmEvidenceLoopTraceRecorder, automationStudioLlmEvidenceLoopExhaustion,
  type AutomationStudioLlmEvidenceLoopTrace,
  type AutomationStudioLlmEvidenceLoopProgress
} from "./evidence-loop/index.ts";
import { automationStudioLlmFailedDecisionFeedback, automationStudioLlmFailedDecisionUsage } from "./failed-decision/index.ts";
import { automationStudioLlmEvidenceLoopInAttempt } from "./attempt-loop/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID, AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID, automationStudioFlowDraftDryRunGate, automationStudioLlmEvidenceLoopToolSet, automationStudioLlmEvidenceRerunCheckedRows, automationStudioNodeRerunAnswer, automationStudioNodeRerunFromItsPlace, automationStudioNodeRerunPlaceOfStep } from "./node-tools/index.ts";
import type { AutomationStudioLlmBuildPurseRefusal } from "./build-purse/index.ts";
import type { AutomationStudioLlmEvidenceEntry } from "./context-window.ts";
import {
  automationStudioLlmEvidenceCanonicalJson,
  automationStudioLlmEvidenceParseDecision,
  automationStudioLlmEvidenceParseToolExecutionResult,
  automationStudioLlmEvidenceToolResultInvalidCode,
  buildAutomationStudioLlmEvidenceLoopDecisionSchema
} from "./evidence-loop-decision.ts";
import { automationStudioLlmEvidenceLookNeedsAttempt, automationStudioLlmEvidenceLookWasRefused, automationStudioLlmEvidenceNothingHappened, automationStudioLlmEvidenceRequestSignature } from "./repeat-policy.ts";
import { automationStudioLlmEvidenceRefusedActionRetest } from "./refused-action-retest.ts";
// Configuration stays re-exported below for existing callers.
import { automationStudioLlmEvidenceLoopSeedSteps, resolveLimits, type AutomationStudioLlmEvidenceLoopInput } from "./loop-configuration.ts";
import { automationStudioLlmEvidenceBudgetEntry, automationStudioLlmEvidenceLoopBudgetValid, automationStudioLlmEvidenceLoopRemaining, automationStudioLlmEvidenceLoopWrapUp, type AutomationStudioLlmEvidenceLoopBudget, type AutomationStudioLlmEvidenceLoopRemaining } from "./loop-budget.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID, AutomationStudioLlmUnusableDecisionError,
  automationStudioLlmUnusableDecisionFeedback,
  automationStudioLlmUnusableDecisionIssueSet,
  type AutomationStudioLlmUnusableDecisionOffers, type AutomationStudioLlmUnusableDecisionUnknownTool,
  type AutomationStudioLlmUnusableDecisionFieldIssue
} from "./unusable-decision.ts";
import { automationStudioLlmReplyUnreadable } from "../models/failures/index.ts";
import { automationStudioLlmProviderUnanswered, automationStudioLlmProviderUnansweredCount } from "../models/failures/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_CHECK_TOOL_ID, automationStudioLlmEvidenceDraftKey, automationStudioLlmEvidenceRepeatGuard, automationStudioLlmEvidenceTimingOfNodes, automationStudioLlmLoopWatch } from "./repeat-guard/index.ts";
import { createAutomationStudioLlmRerunProvenance, type AutomationStudioLlmRerunScope } from "./rerun-provenance/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODES_TOOL_ID } from "./node-reruns/index.ts";
import { automationStudioLlmEvidenceBatchMember, automationStudioLlmEvidenceToolAdmission, automationStudioLlmPriorNodesLoop, automationStudioLlmPriorNodesSettlementContext, automationStudioLlmPriorNodesUnsettled } from "./prior-nodes/index.ts";
import { automationStudioLlmActionBatchAdmissionContext, automationStudioLlmActionBatchRun } from "./action-batch/index.ts";
export * from "./repeat-guard/loop-detection/index.ts"; // Loop detection's facts, its replay over a saved log (the Lab's `loop-replay/`) and the attempt's record.
/** What a loop may be configured with, in `loop-configuration.ts` with the arithmetic that reads it. */
export type { AutomationStudioLlmEvidenceLoopInput } from "./loop-configuration.ts";
export { automationStudioLlmEvidenceLoopRouteChecked } from "./loop-configuration.ts"; // The build composes it before it observes the loop (D phase 2).
// The decision grammar stays re-exported from its established path.
export { buildAutomationStudioLlmEvidenceLoopDecisionSchema } from "./evidence-loop-decision.ts";
/** The draft a loop accrues while it explores, and how the model edits it. */
export { AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID, type AutomationStudioFlowDraftAmendment, type AutomationStudioFlowDraftStep } from "../flow-authoring/draft/index.ts";
// Public decision-refusal controls.
export {
  AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID,
  AutomationStudioLlmUnusableDecisionError,
  automationStudioLlmTaskResultSpentWithoutDecision,
  automationStudioLlmUnusableDecisionError
} from "./unusable-decision.ts";
/** The codes a failed tool call is recorded and shown under; see `toolFailures`. */
export type { AutomationStudioLlmEvidenceToolFailureCode } from "./tool-failure.ts";
/** The entry every earlier decision, and what the loop answered it, is shown under. */
export { AUTOMATION_STUDIO_LLM_EVIDENCE_HISTORY_TOOL_ID } from "./decision-context/index.ts";
/** The bounds a loop may be given (`budget`), and the entry it shows the model what is left under. */
export { AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID, AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_CANDIDATE_WRAP_UP_DECISIONS, type AutomationStudioLlmEvidenceLoopBudget } from "./loop-budget.ts";

export { AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION } from "./evidence-loop-decision.ts";

/** Established public loop contracts. */
export type {
  AutomationStudioLlmEvidenceCompletionCheck,
  AutomationStudioLlmEvidenceLoopAccounting,
  AutomationStudioLlmEvidenceLoopAnswerability,
  AutomationStudioLlmEvidenceLoopDecision,
  AutomationStudioLlmEvidenceLoopDraftChange,
  AutomationStudioLlmEvidenceLoopDraftShown,
  AutomationStudioLlmEvidenceLoopExhaustedBound,
  AutomationStudioLlmEvidenceLoopExhaustion,
  AutomationStudioLlmEvidenceLoopFailureCode,
  AutomationStudioLlmEvidenceLoopResult,
  AutomationStudioLlmEvidenceLoopTrace,
  AutomationStudioLlmEvidenceLoopProgress,
  AutomationStudioLlmEvidenceTool,
  AutomationStudioLlmEvidenceToolExecutionResult
} from "./evidence-loop/index.ts";
/** The evidence entry a refused completion's feedback arrives under. */
export { AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_FEEDBACK_TOOL_ID, type AutomationStudioLlmEvidenceRestoredStep } from "./evidence-loop/index.ts";

/** Coordinates an allowlisted, bounded evidence-gathering loop, as one part of its attempt: on its model ladder, offered the model's own decision about a caught repeat (`./attempt-loop/`, t962). Provider grants, request budgets, and final artifact validation remain authoritative in the callbacks that already own those responsibilities. */
export async function runAutomationStudioLlmEvidenceLoop(untraced: AutomationStudioLlmEvidenceLoopInput): Promise<AutomationStudioLlmEvidenceLoopResult> { return await automationStudioLlmEvidenceLoopInAttempt(untraced, evidenceLoop); }
async function evidenceLoop(untraced: AutomationStudioLlmEvidenceLoopInput): Promise<AutomationStudioLlmEvidenceLoopResult> {
  if (untraced.discoveryOnly && untraced.draft !== false) throw new Error("Discovery-only loops require draft:false.");
  const traced = automationStudioLlmEvidenceLoopProgressTrace(untraced), loop = {};
  const currentScope = (): AutomationStudioLlmRerunScope | undefined => {
    const scope = traced.rerunAuthority?.currentScope();
    return scope ? { ...scope, loop } : undefined;
  };
  const provenance = createAutomationStudioLlmRerunProvenance({ currentScope });
  const input = { ...traced, tools: Array.isArray(traced.tools) ? traced.tools.filter((tool) => tool?.toolId !== AUTOMATION_STUDIO_LLM_RUN_NODES_TOOL_ID) : traced.tools, executeTool: ((request) => provenance.capture(request, traced.executeTool)) as AutomationStudioLlmEvidenceLoopInput["executeTool"] };
  const limits = resolveLimits(input);
  try {
  const trace: AutomationStudioLlmEvidenceLoopTrace[] = [];
  // The one door every row enters the record through: it stamps each with the
  // draft its decision was shown, its progress and its moment, and remembers the
  // draft's revision and the last answerability between rows (`./evidence-loop/trace.ts`).
  const rows = automationStudioLlmEvidenceLoopTraceRecorder(trace, process.env, () => evidence); // `evidence` is declared below; read only once rows are recorded.
  const recordRow = rows.record;
  // The draft (`runtime/flow-draft/`): every action appended as it happens, so
  // a result is written from what the loop did rather than from what is still
  // in front of the model. Kept whether or not it is shown.
  const draftSteps: AutomationStudioFlowDraftStep[] = automationStudioLlmEvidenceLoopSeedSteps(input.draft);
  const drafting = input.draft !== false;
  // Steps carried from a saved Flow or an earlier attempt are the model's word, never decided again (`./loop-configuration.ts`, `carried`).
  const carried = automationStudioLlmEvidenceCarriedSteps(draftSteps, input.draft === false ? undefined : input.draft?.carried);
  const resultRead = input.draft === false ? undefined : input.draft?.resultRead; // Which reads the caller's answer is made of, where it says.
  // The framework drafts the Flow from the calls that worked and the model edits it (user, 2026-11-25).
  // Whether the draft has advanced toward the acts: progress (`./evidence-progress/authored-progress.ts`).
  const authored = drafting ?automationStudioLlmEvidenceAuthoredProgress({ steps: draftSteps, actsMissing: input.draft ? input.draft.actsMissing : undefined }) : undefined;
  // The numbers the loop and its handlers both move (`decision-handlers/types.ts` says what each counts).
  const counters: AutomationStudioLlmEvidenceLoopCounters = { draftAmendments: 0, unusableInARow: 0, completionAttempts: 0, failedToolCalls: 0, mutationEpoch: 0, attemptEpoch: 0 };
  // Refusals already given, and drafts already stood at (`./evidence-loop/amendment-memory.ts`).
  const amendmentMemory = automationStudioLlmEvidenceAmendmentMemory();
  // Steps appended so far, ever, including any since withdrawn: the source of
  // the id below, so no two steps of one build ever share one.
  let draftAppended = draftSteps.reduce((largest, step) => {
    const match = /^d([0-9]+)$/.exec(step.id ?? "");
    return match ? Math.max(largest, Number(match[1])) : largest;
  }, 0);
  // The framework's draft, composed again in place over the steps the loop and its handlers hold (`../flow-authoring/draft/compose/in-place.ts`),
  // then a step a loop before it already does taken out, as an edit's settling does (`../flow-authoring/draft/loop-covered/`). `readTests` is below.
  const composeDraft = (): void => { automationStudioFlowDraftComposeInPlace(draftSteps, { ...readTests, ...(resultRead ? { isResult: resultRead } : {}), isRuled: (step) => carried.has(step.id ?? "") }); automationStudioFlowDraftSettleLoopCovered(draftSteps); };
  const draftRecord = (step: Omit<AutomationStudioFlowDraftStep, "position" | "disposition" | "id">, authored?: { add?: true | undefined; act?: string | undefined; place?: string | undefined }): boolean => {
    if (input.discoveryOnly) return false; draftAppended += 1;
    // The step's own name, which a position stops being the moment the draft is
    // reordered. Routing statements are kept under it (`../flow-draft/routing.ts`).
    // A step that ran is appended `taken`, and the framework then drafts the Flow over every step: one that worked is in, in run order, and one that
    // only looked, failed, copied a step in, was undone or led nowhere is out, with why (`../flow-authoring/draft/compose/`). `add` changes nothing.
    const appended: AutomationStudioFlowDraftStep = { ...step, position: draftSteps.length + 1, id: `d${draftAppended}`, disposition: "taken" };
    draftSteps.push(appended);
    composeDraft();
    // `act` and `place` claim on the step when it is in, and it stays the framework's: a claimed act is lasting, so no detour or after-result rule takes it
    // out, and a later press undoing it takes both out with the act (run `run-musp8nz1`). One out only for leading nowhere is claimed and comes back in.
    if (authored?.act !== undefined && (appended.disposition === "kept" || appended.drafted === "dead_end")) {
      automationStudioLlmEvidenceClaimWrittenAct(handling, appended, authored.act); // One act, one step, and a step it leaves is told; a read does no act, and is told so (`./decision-handlers/amendment.ts`, `act_on_a_read`).
      if (appended.disposition !== "kept") composeDraft();
    }
    if (appended.disposition === "kept" && authored?.place !== undefined) automationStudioFlowDraftSetRoutePlaces(appended, authored.place); // The places on the named route it is on; a read may be on one too (`../flow-draft/route-places/set.ts`).
    return drafting && automationStudioFlowDraftStepIsAction(appended);
  };
  // A digest of the whole state, when the caller offered to take one. It is
  // taken inside the same attempt as the call it brackets, so a hook that
  // throws makes the step a recorded failure the model and the reader can both
  // see, rather than a step that quietly has no digests.
  const hook = input.captureStateDigest;
  const digest = async (callId: string, toolId: string): Promise<string | undefined> =>
    hook ? hook({ callId, toolId, ...(input.signal ? { signal: input.signal } : {}) }) : undefined;
  // The states either side of a call: the hook's, when the caller offered one,
  // otherwise the ones the call reported from its own captures -- never both at
  // one point (`loop-configuration.ts`, `captureStateDigest`). Reading them off
  // the result is what keeps a look at one capture rather than three.
  const statesOf = (execution: { stateDigests?: { before?: string; after?: string } }, before: string | undefined, after: string | undefined): { before: string | undefined; after: string | undefined } =>
    hook ? { before, after } : { before: execution.stateDigests?.before, after: execution.stateDigests?.after };
  const accounting = automationStudioLlmEvidenceLoopEmptyAccounting(); const purse = automationStudioLlmEvidenceLoopPurse(input.budget, accounting, input.purse); // Each decision's worst case held against the build's purse, or the loop's own at its cost budget, before it is sent: the only cost authority (`./evidence-loop/cost-purse.ts`).
  let lasting: Promise<ReadonlySet<string>> | undefined; const readLasting = input.lastingActs; const lastingActs = readLasting ? () => (lasting ??= readLasting()) : undefined;
  const toolSet = automationStudioLlmEvidenceLoopToolSet({ tools: input.tools, executeTool: input.executeTool, steps: draftSteps, enabled: drafting && (input.dryRun !== false || input.forwardRun !== undefined), ...(input.forwardRun ? { forward: input.forwardRun, ...(input.observedStateKeys ? { observedStateKeys: input.observedStateKeys } : {}) } : {}), ...(lastingActs ? { lastingActs } : {}), ...(input.nodeOf ? { nodeOf: input.nodeOf } : {}), ...(input.definitionOf ? { definitionOf: input.definitionOf } : {}), ...(input.partOf ? { partOf: input.partOf } : {}), ...(input.namedColumns ? { namedColumns: input.namedColumns } : {}) });
  if ("issue" in limits || !toolSet) return failure(draftSteps, "llm_evidence_loop.invalid_configuration", trace, accounting, undefined, undefined, undefined, "issue" in limits ? limits.issue : automationStudioLlmEvidenceLoopToolSetIssue(input.tools)); // Named: the limits' check or the tool set's (`./configuration-issue/`, t584).
  const { runFlow, tools, toolIds, toolsById, mutableTools } = toolSet;
  const callIds = new Set<string>();
  // Each request that ran, by what it asked in which epoch (`repeat-policy.ts`), and the call that answered it; a refused action only until the next call runs (`./refused-action-retest.ts`).
  const answeredRequests = new Map<string, string>();
  const retest = automationStudioLlmEvidenceRefusedActionRetest(answeredRequests);
  const observationEpochs = new Map<string, number>();
  // The call that made each protected tool's latest observation.
  const latestObservations = new Map<string, string>();
  // Everything gathered, whatever its size: each decision is shown all of it
  // (`context-window.ts`), and the total is only counted. A Core note leaves
  // it when a newer note of its kind arrives (`decision-context/supersede.ts`);
  // a tool's result never does.
  const evidence: AutomationStudioLlmEvidenceEntry[] = [];
  // Which steps read a list, and which read the table the instruction names, for the framework's choice of the result's read (`./evidence-loop/read-tests.ts`).
  const readTests = automationStudioLlmEvidenceReadTests({ namedColumns: input.namedColumns, readRowsKey: input.readRowsKey, evidence });
  // Every decision and what the loop answered it, one row per place the loop
  // answers the model, shown beside the window (`decision-context/`).
  const history = new AutomationStudioLlmDecisionContextRecorder();
  const observeToolFailures = (input.toolFailures ?? (input.unusableDecisions ? "observe" : "end")) === "observe";
  // The latest unusable decision's issues, beside the count of them in a row.
  let lastIssueCodes: readonly string[] = [];
  // The budget's clock, else the environment's, and the decisions whose usage it could count.
  const clock = input.budget?.now ?? input.environment?.now ?? Date.now;
  const startedAtMs = clock();
  let reportedDecisions = 0;
  let finalDecision = false;
  // What the budget left last: which bound an exhausted loop ran out of.
  let lastRemaining: AutomationStudioLlmEvidenceLoopRemaining | undefined;
  // Whether this iteration offered the model the chance to finish. Read by the
  // redirection rather than passed to it: it is pushed from five places, only
  // two of them inside the iteration that worked this out, and telling a model
  // to finish when finishing is not on offer is what that entry must never do.
  let offeredCompletion = false;
  // Everything the loop remembers in order to tell working from repeating, and
  // what it says when the answer is repeating (`./evidence-progress/no-progress.ts`
  // states the whole rule and the run it was measured on). It steers and never
  // stops (t1049): from the redirect it tells the model plainly that it already
  // holds what it keeps asking for, at no cost in calls or iterations, on every
  // further step without progress; a repeat is loop detection's to decide.
  const noProgress = automationStudioLlmEvidenceNoProgress({
    redirectAt: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_REDIRECT_AT_STEPS_WITHOUT_PROGRESS,
    facts: () => automationStudioLlmEvidenceRedirectFacts({
      config: input, steps: draftSteps, evidence, completionAttempts: counters.completionAttempts,
      canComplete: offeredCompletion, answerability: rows.answerability
    }),
    show: (iteration: number, note: JsonObject) => {
      accountEvidence(note);
      automationStudioLlmDecisionContextSupersede(evidence, AUTOMATION_STUDIO_LLM_EVIDENCE_NO_PROGRESS_TOOL_ID);
      evidence.push({ callId: `${AUTOMATION_STUDIO_LLM_EVIDENCE_NO_PROGRESS_TOOL_ID}.${iteration}`, toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_NO_PROGRESS_TOOL_ID, value: note });
      history.record(iteration, { kind: "redirect", ...(typeof note.code === "string" ? { code: note.code } : {}) });
    }
  });
  // Counts evidence the loop itself adds in `accounting` and returns its
  // bytes. It is a count, never a limit: nothing the loop gathers is refused
  // for its size (`context-window.ts`).
  const accountEvidence = (value: JsonValue): number => {
    const bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
    accounting.evidenceBytes += bytes;
    return bytes;
  };
  // One more unusable decision. Returns the error that ends the loop where a
  // caller that takes loop detection's signal ends the round on a completion
  // refused again, or nothing when the loop should ask again. No count of them in
  // a row ends anything (t1056). Refused for the same issues again, it is a step
  // without progress, which steers and ends nothing (t1049).
  /** The same decision refused the same way, with nothing between: how many in a row (t1056). */
  let sameRefusalInARow = 0;
  const unusable = (step: AutomationStudioLlmEvidenceLoopTrace, issueCodes: readonly string[], transition?: RowTransition): { error: unknown } | undefined => {
    counters.unusableInARow += 1;
    lastIssueCodes = issueCodes;
    if (transition) noProgress.completionRefused(issueCodes);
    const issueSet = automationStudioLlmUnusableDecisionIssueSet(issueCodes);
    // A refused completion also counts when the same draft was refused the same way before, whatever ran between (`./evidence-progress/no-progress.ts`).
    const sameDraftRefusedAgain = transition !== undefined && noProgress.refusedAgain(automationStudioFlowDraftReplaySignature(draftSteps), issueSet);
    const sameIssues = noProgress.sameIssuesAgain(issueSet);
    if (sameIssues || sameDraftRefusedAgain) noProgress.stepped();
    else noProgress.restarted();
    // The same decision refused the same way, nothing between: one more in a row (t1056).
    sameRefusalInARow = counters.unusableInARow > 1 && sameIssues ? sameRefusalInARow + 1 : 1;
    recordRow(step, transition);
    // It is also one more repeat refused in a row, beside the identical part runs it sat between (`repeat-guard/outcomes.ts`, run-musr9pv3-f4bf6256); with a loop signal, loop detection's ladder decides (`./evidence-loop/refused-again.ts`, t1014).
    const ladder = { caught: automationStudioLlmEvidenceLoopCaught, raise: automationStudioLlmEvidenceLoopRaise };
    // A decision refused the same way again and again, before it is acted on, climbs the same ladder (`./evidence-loop/refused-again.ts`, t1056).
    const repeatsStall = sameDraftRefusedAgain
      ? automationStudioLlmEvidenceRefusedAgainEnds(handling, step.iteration, handling.repeats.refusedAgain(step.iteration), ladder)
      : transition === undefined && automationStudioLlmEvidenceRefusedAgainEnds(handling, step.iteration, sameRefusalInARow, ladder, AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID);
    if (!repeatsStall) {
      // A refused completion is the one stall the redirection has something
      // specific to say about: its issue codes are what stand between the
      // draft and a Flow.
      noProgress.redirect(step.iteration);
      return undefined;
    }
    return { error: input.unusableDecisions!.stalled({ issueCodes, trace: [...trace], accounting: { ...accounting }, steps: draftSteps.map((draftStep) => automationStudioFlowDraftStepCopy(draftStep)) }) };
  };
  // An unusable decision, answered: recorded, then either told to the model as
  // evidence before it is asked again, or the error that ends the loop.
  const refuseDecision = (
    iteration: number,
    issueCodes: readonly string[],
    offers: { tools: boolean; complete: boolean; amend: boolean },
    usage?: AutomationStudioLlmEvidenceLoopTrace["usage"],
    resultReason?: string,
    fieldIssues?: readonly AutomationStudioLlmUnusableDecisionFieldIssue[], unknownTool?: AutomationStudioLlmUnusableDecisionUnknownTool
  ): "ask_again" | { error: unknown } => {
    const resultCode = issueCodes[0];
    history.record(iteration, { kind: "unusable", signature: automationStudioLlmDecisionContextSignature({ kind: "unusable", issueCodes }), issueCodes });
    const stalled = unusable({ iteration, decision: "unusable", ...(resultCode ? { resultCode } : {}), ...(resultReason ? { resultReason } : {}), ...(usage ? { usage } : {}) }, issueCodes);
    if (stalled) return stalled;
    // The model is told what was wrong, as evidence, before it is asked again.
    const feedback = automationStudioLlmUnusableDecisionFeedback({ issueCodes, stepsWithoutProgress: noProgress.steps, offers, ...(fieldIssues ? { fieldIssues } : {}), ...(unknownTool ? { unknownTool } : {}) });
    automationStudioLlmFailedDecisionFeedback({ iteration, toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID, feedback, evidence, accountEvidence });
    return "ask_again";
  };
  // A reply that could not be read: asked again, never ended by a count; the same one again is loop detection's (`./evidence-loop/unreadable-reply.ts`, t1014, t1056).
  const unreadable = automationStudioLlmEvidenceUnreadableReplies({
    record: (iteration, thrown) => {
      history.record(iteration, { kind: "unusable", signature: automationStudioLlmDecisionContextSignature({ kind: "unusable", issueCodes: thrown.issueCodes }), issueCodes: thrown.issueCodes });
      const usage = automationStudioLlmFailedDecisionUsage(thrown);
      recordRow({ iteration, decision: "unusable", resultCode: thrown.issueCodes[0]!, ...(thrown.reply ? { resultReason: thrown.reply.case } : {}), ...(usage ? { usage } : {}) });
    },
    tell: (iteration, feedback) => automationStudioLlmFailedDecisionFeedback({ iteration, toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID, feedback, evidence, accountEvidence }), caught: (iteration, finding) => automationStudioLlmEvidenceLoopCaught(handling, iteration, finding), overdue: (iteration) => handling.loopOverdue(iteration) });
  // A call that got no answer at all (`./unanswered-calls.ts`): nothing is
  // said to the model, which did nothing, and an unbroken run of them ends the
  // loop as an outage rather than as the model's stall.
  const unanswered = automationStudioLlmProviderUnansweredCount();
  // **A loop whose budget ran out ends as that, whatever its last decision
  // was** (`./evidence-loop/exhaustion.ts` says what the other reading cost and
  // which live run it was): the purse's refusal, the tokens or the clock. No
  // count of turns or calls ends a loop (t1056).
  // What the record says is built in `./evidence-loop/exhaustion.ts`; `costRefusal` is the purse's refusal, the only cost ending.
  const exhausted = (bound: AutomationStudioLlmEvidenceLoopExhaustedBound, costRefusal?: AutomationStudioLlmBuildPurseRefusal): AutomationStudioLlmEvidenceLoopResult =>
    failure(draftSteps, "llm_evidence_loop.iteration_limit", trace, accounting, automationStudioLlmEvidenceLoopExhaustion({
      bound, iterations: accounting.iterations, draftSteps, completionAttempts: counters.completionAttempts,
      unusableInARow: counters.unusableInARow, lastIssueCodes, lastRemaining, purseRefusal: costRefusal, outstandingIssueCodes: noProgress.outstanding
    }), unreadable.streak()); // What the money last went on, where its replies arrived unreadable (t1056).
  // The dry run (`../flow-draft/dry-run.ts`): before a completed result is
  // accepted, the draft is run again from where its first step started, with no
  // model attached, and a result whose draft did not replay clean is refused
  // back to the model rather than proposed. It applies only to a draft whose
  // steps say they can be run again, so a caller that cannot replay is not
  // gated on something it can never satisfy.
  const dryRun = automationStudioFlowDraftDryRunGate({
    enabled: drafting && input.dryRun !== false, requireRunnable: input.fullRunRequired === true, requireLibrarySteps: toolIds.has(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID),
    steps: draftSteps,
    executeTool: input.executeTool,
    accountEvidence,
    // What the gate did is also what the history records of a completion attempt.
    showEvidence: (entry) => { evidence.push(entry); if (entry.toolId === AUTOMATION_STUDIO_FLOW_DRAFT_DRY_RUN_TOOL_ID) handling.dryRunSeen.verdict = entry.value; },
    targetMoved: () => { counters.mutationEpoch += 1; counters.attemptEpoch += 1; handling.dryRunSeen.ran = true; handling.repeats.moved(); handling.loops.moved(); },
    reusedClean: () => { handling.dryRunSeen.reused = true; },
    ...(input.observeTest ? { observed: input.observeTest } : {}),
    ...(lastingActs ? { lastingActs } : {}), ...(input.nodeOf ? { nodeOf: input.nodeOf } : {}), ...(input.definitionOf ? { definitionOf: input.definitionOf } : {}),
    ...(input.testEndView ? { endView: input.testEndView } : {}),
    ...(input.partOf ? { partOf: input.partOf } : {}), ...(input.namedColumns ? { namedColumns: input.namedColumns } : {}), // The record output the saved Flow has (`./loop-configuration.ts`).
    ...(input.signal ? { signal: input.signal } : {})
  });
  const draftOf = (toolId: string): string | undefined => input.requestContextKey?.(toolId) ?? (toolId === AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID ? automationStudioLlmEvidenceDraftKey(draftSteps) : undefined); // Memo and repeat identity share the backend target key; part runs retain their draft key.
  // The state every decision handler reads and writes (`decision-handlers/types.ts`).
  const repeatGuard = automationStudioLlmEvidenceRepeatGuard({ draftOf, timingOf: automationStudioLlmEvidenceTimingOfNodes(input.definitionOf) }); // Timing parameters leave both repeat keys (`./repeat-guard/timing-free.ts`).
  const handling: AutomationStudioLlmEvidenceDecisionHandlerContext = {
    loops: automationStudioLlmLoopWatch({ record: input.attemptRecord, holds: (toolId, value, state) => repeatGuard.blocks(toolId, value, state) !== undefined, refuseActs: input.loopSignal !== undefined, askedRepeats: input.askedRepeats, timingOf: automationStudioLlmEvidenceTimingOfNodes(input.definitionOf) }), loopOverdue: (iteration) => automationStudioLlmEvidenceLoopOverdue(handling, iteration), contextOf: draftOf, input, limits, trace, accounting, draftSteps, amendmentMemory, noProgress, evidence, toolIds, toolsById, observeToolFailures, counters,
    history, draftRevision: () => rows.draftRevision, lastAction: undefined, dryRunSeen: { ran: false }, reaskedRequests: new Set(), callStates: new Map(), repeats: repeatGuard,
    recordRow, draftRecord, accountEvidence, unusable, dryRun, authored, refusalRun: automationStudioLlmEvidenceRefusalRun(), decisionsLeft: () => lastRemaining?.decisionsLeft,
    // The framework's draft, composed again after the model's edits (`../flow-authoring/draft/amendment/edits/`).
    composeDraft
  };
  const batchHandling = automationStudioLlmPriorNodesSettlementContext(handling);
  const eligibleNow = () => tools.filter((tool) => runFlow.offered(tool) && (!automationStudioLlmEvidenceLookNeedsAttempt(tool, mutableTools) || observationEpochs.get(tool.toolId) !== counters.attemptEpoch)).map(({ actionInputKey: _key, batchable: _batch, ...offered }) => offered); // Host-only admission metadata never enters provider tools.
  const admission = (decision: { toolId: string; input: JsonObject }, context: { eligibleToolIds: ReadonlySet<string>; offered: readonly AutomationStudioLlmEvidenceTool[]; withholds(toolId: string, value: JsonObject): boolean }, options: { rerunning?: boolean; priorSuccessful?: boolean } = {}) => automationStudioLlmEvidenceToolAdmission({
    toolId: decision.toolId, value: decision.input, toolsById, ...context, repeats: handling.repeats, answeredRequests, latestObservations,
    attemptEpoch: counters.attemptEpoch, mutationEpoch: counters.mutationEpoch, draftKey: draftOf(decision.toolId), discoveryOnly: input.discoveryOnly === true,
    finalDecision, remaining: lastRemaining, deadlineExpired: input.budget?.maxDurationMs !== undefined && clock() - startedAtMs >= input.budget.maxDurationMs, ...options
  });
  const priorNodes = automationStudioLlmPriorNodesLoop({ context: handling, toolIds, toolsById, provenance, currentScope, eligible: eligibleNow, admission, remaining: () => lastRemaining, purse, clock, startedAtMs, callIds, runCall: (...args) => runCall(...args) });
  type ToolCall = Extract<AutomationStudioLlmEvidenceLoopDecision, { kind: "tool_call" }>;
  const runCall = async (iteration: number, callId: string, decision: ToolCall, tool: AutomationStudioLlmEvidenceTool, toolRequestSignature: string, rerun: {
    replaces?: AutomationStudioFlowDraftStep | undefined; held?: AutomationStudioLlmEvidenceRerunHeld | undefined; verifying?: Extract<AutomationStudioLlmEvidenceAnswerCheckOutcome, { kind: "verify" }> | undefined;
    member?: ReturnType<typeof automationStudioLlmEvidenceBatchMember> | undefined;
    actionBatch?: { settled(execution: ReturnType<typeof automationStudioLlmEvidenceParseToolExecutionResult>, observationFailed?: boolean): void; stop(): void }
  } = {}): Promise<AutomationStudioLlmEvidenceLoopResult | undefined> => {
    const { replaces: rerunReplaces, held: rerunHeld, verifying, member } = rerun;
    callIds.add(callId);
    if (!member) {
      retest.callRan();
      answeredRequests.set(toolRequestSignature, callId);
    }
    let execution: ReturnType<typeof automationStudioLlmEvidenceParseToolExecutionResult> | "threw";
    // Kept so a result that is not one can be refused by name (`./tool-failure.ts`).
    let ran: Awaited<ReturnType<typeof input.executeTool>> | undefined;
    let observationFailed = false;
    let stateBefore: string | undefined;
    let stateAfter: string | undefined;
    let rerunTook = false, rerunChecked = false, rerunPlace: AutomationStudioFlowDraftStep["rerunPlace"], rerunAt: Awaited<ReturnType<typeof automationStudioNodeRerunFromItsPlace>> | undefined; // A checked rerun whose step took the new argument (run `run-murwcaj0-40e56557` R7); one sent as the dry run's check at all, which acted on nothing (run `run-mux74k5q-1c3c2127` C3): `./node-tools/rerun-check.ts`.
    const words = member ? undefined : automationStudioFlowDraftStepWordsOf(input.describeCall, { toolId: decision.toolId, value: decision.input }); // Batch members author no step and need no handle-based description.
    try {
      // A rerun runs from its step's own page, never from where the last call left it; a carried step from where its node started in the repaired run (`./node-tools/step-place.ts`, t194 C-D).
      const seedStartedOn = rerunReplaces && input.draft ? input.draft.seedStartedOn : undefined; // Every seeded step's start page: the seeded steps before it on its page are done again first (t443, R4b).
      rerunAt = rerunReplaces ? await automationStudioNodeRerunFromItsPlace({ step: rerunReplaces, seedStartedOn, steps: draftSteps, now: handling.repeats.state(), callId, value: decision.input, rerunsInPlace: input.rerunsInPlace === true, executeTool: input.executeTool, signal: input.signal, nodeOf: input.nodeOf, definitionOf: input.definitionOf, partOf: input.partOf, namedColumns: input.namedColumns, ...(lastingActs ? { lastingActs: await lastingActs() } : {}) }) : undefined;
      stateBefore = await digest(callId, decision.toolId);
      // The answer says where a rerun ran (`rerunPlace`; run `run-muqk713g` C6), and a rerun of a done lasting act is checked, not done again (R7).
      if (member) ran = await member.executeTool({ callId, toolId: decision.toolId, value: decision.input, ...(input.signal ? { signal: input.signal } : {}) });
      else ({ ran, took: rerunTook, checked: rerunChecked } = await automationStudioNodeRerunAnswer({ place: rerunAt, replaces: rerunReplaces, steps: draftSteps, call: { callId, toolId: decision.toolId, value: decision.input }, words, executeTool: runFlow.executeTool, signal: input.signal, controlParameterKeys: input.controlParameterKeys, ...(rerunReplaces && lastingActs ? { lastingActs: await lastingActs() } : {}) }));
      if (!rerunChecked) rerunPlace = automationStudioNodeRerunPlaceOfStep(rerunAt); // The step it leaves keeps where it ran, for the judge of a lasting act's landing (t443).
      stateAfter = await digest(callId, decision.toolId);
      execution = automationStudioLlmEvidenceParseToolExecutionResult(ran, tool.effect);
    } catch {
      // A failed observer after dispatch must not erase the real receipt.
      if (member) member.stop();
      observationFailed = ran !== undefined;
      execution = (member || rerun.actionBatch) && ran !== undefined ? automationStudioLlmEvidenceParseToolExecutionResult(ran, tool.effect) : "threw";
    }
    rerun.actionBatch?.settled(execution === "threw" ? undefined : execution, observationFailed);
    if (member && member.main !== "receipt") {
      automationStudioLlmPriorNodesUnsettled({ context: handling, iteration, callId, decision, tool, member, execution: execution === "threw" ? undefined : execution, stateBefore, stateAfter, useCallStates: hook === undefined });
      return undefined;
    }
    if (member?.dispatched) {
      retest.callRan();
      answeredRequests.set(toolRequestSignature, callId);
    }
    if (execution === "threw" || !execution) {
      // Nothing answered the request, so asking it again is not a repeat.
      answeredRequests.delete(toolRequestSignature);
      if (rerunHeld) automationStudioLlmEvidenceSettleHeldAmendments(handling, iteration, rerunHeld, undefined, { kind: "failed", callId });
      const before = accounting.toolCalls;
      const next = automationStudioLlmEvidenceHandleFailedCall(member ? batchHandling : handling, iteration, callId, tool, execution ? "llm_evidence_loop.tool_failed" : automationStudioLlmEvidenceToolResultInvalidCode(ran, tool.effect) ?? "llm_evidence_loop.tool_result_invalid", decision.input, decision.usage, stateBefore, toolRequestSignature);
      if (member && accounting.toolCalls === before) {
        accounting.toolCalls += 1;
        counters.failedToolCalls += 1;
      }
      if (member && !observeToolFailures && next.kind !== "end") return failure(draftSteps, "llm_evidence_loop.tool_failed", trace, accounting);
      return next.kind === "end" ? next.result : undefined;
    }
    ({ before: stateBefore, after: stateAfter } = statesOf(execution, stateBefore, stateAfter));
    const { effectApplied, resultCode } = execution; const value = automationStudioLlmEvidenceRerunCheckedRows(execution.evidence, { replaces: rerunReplaces, judgement: input.draft === false ? undefined : input.draft?.resume?.judgement, deniedEvidenceKeys: input.deniedEvidenceKeys, readRowsKey: input.readRowsKey }); // A rerun of the read a judged test blamed says which rows Core's check named it keeps now (R3-3, `./node-tools/rerun-checked-rows.ts`).
    const evidenceBytes = Buffer.byteLength(JSON.stringify(value), "utf8");
    accounting.toolCalls += 1;
    accounting.evidenceBytes += evidenceBytes;
    const record = callRecord(tool, decision.input, execution);
    // A refused look looked at nothing, so its identical retry is not answered from it (`repeat-policy.ts`); the repeat guard refuses it on an unchanged page instead
    // (`repeat-guard/outcomes.ts`). Both doors open: the signature and the tool's latest observation. A refused action is held until the next call (`./refused-action-retest.ts`).
    const lookRefused = automationStudioLlmEvidenceLookWasRefused({ evidence: value, effect: record.effect, effectApplied });
    if (lookRefused) answeredRequests.delete(toolRequestSignature);
    retest.settled(toolRequestSignature, tool, { evidence: value, effectApplied });
    if (stateAfter !== undefined) handling.callStates.set(callId, stateAfter);
    // An action this build saw only look and propose nothing: what withdrawal withholds.
    if (record.effect === "mutate") { counters.attemptEpoch += 1; if (effectApplied) counters.mutationEpoch += 1; }
    // What this call did on the page it found: a call that failed or changed nothing is not made again there; a rerun sent as a check, or one whose place was unreachable, is no attempt of its input (`repeat-guard/outcomes.ts`).
    handling.repeats.recorded({ callId, toolId: decision.toolId, input: decision.input, stateBefore, stateAfter, effect: record.effect, proposes: record.proposes ?? record.effect === "mutate", effectApplied, refused: typeof value === "object" && value !== null && !Array.isArray(value) && value.ok === false, resultCode, resultReason: execution.resultReason, failure: execution.failure, personNeeded: execution.personNeeded, ownRetestBound: execution.ownRetestBound, answer: JSON.stringify(value), ...(rerunChecked ? { checked: true } : {}), ...(rerunAt?.kind === "unreachable" ? { unrun: true } : {}) });
    if (!lookRefused && automationStudioLlmEvidenceLookNeedsAttempt(tool, mutableTools)) {
      observationEpochs.set(tool.toolId, counters.attemptEpoch);
      latestObservations.set(tool.toolId, callId);
    }
    // A call ran, so a note about an earlier answer from memory or an unusable reply
    // is about a moment the build has left; its trace is the history row.
    automationStudioLlmDecisionContextSupersede(evidence, AUTOMATION_STUDIO_LLM_EVIDENCE_REQUEST_CHECK_TOOL_ID, AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID, AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_CHECK_TOOL_ID);
    evidence.push({ callId, toolId: decision.toolId, value });
    const refusedCall = typeof value === "object" && value !== null && !Array.isArray(value) && value.ok === false;
    history.record(iteration, {
      // The request as the repeat policy keys it -- what was asked, in the state it was asked
      // in -- so a request answered from memory is the same decision as the call it repeats,
      // and the same request after an action is a new one (`./repeat-policy.ts`).
      kind: "call", signature: toolRequestSignature, callId, toolId: decision.toolId, ...(record.actionId !== decision.toolId ? { actionId: record.actionId } : {}),
      resultCode: resultCode ?? "ok", changed: record.effect === "mutate" && effectApplied ? "yes" : "no", ...(refusedCall ? { refused: true } : {})
    });
    if (record.effect === "mutate") handling.lastAction = { callId, iteration };
    const draftChanged = !member && decision.toolId !== AUTOMATION_STUDIO_LLM_RUN_FLOW_TOOL_ID && decision.toolId !== AUTOMATION_STUDIO_LLM_SET_RESULT_PROCESSING_TOOL_ID && draftRecord({ iteration, callId, ...record, ...(words ? { words } : {}), effectApplied, ...(resultCode ? { resultCode } : {}), ...(stateBefore !== undefined && stateAfter !== undefined ? { stateBefore, stateAfter } : {}), ...(rerunPlace ? { rerunPlace } : {}) }, { add: decision.add, act: decision.act, place: decision.place });
    if (!member) {
      automationStudioLlmEvidenceRerunReplaced(draftSteps, rerunReplaces);
      composeDraft(); // The rerun stands where its step stood and the attempt it replaced is out (`./evidence-loop/rerun/replacement.ts`); the draft is composed over both.
    }
    const settled = rerunHeld ? automationStudioLlmEvidenceSettleHeldAmendments(handling, iteration, rerunHeld, rerunTook ? rerunReplaces : draftSteps.find((step) => step.callId === callId), { kind: rerunTook || (!refusedCall && (record.effect !== "mutate" || effectApplied || record.written === true)) ? "accepted" : "failed", callId }, execution) : undefined;
    // Whether this call's step is now in the Flow the model authors: added as it ran, or a rerun standing in for a step that was.
    if (!member && !rerunReplaces && decision.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID) priorNodes.remember(callId);
    const addedToFlow = !member && authored?.advanced() === true;
    const pageState: AutomationStudioLlmEvidenceLoopProgress["pageState"] = stateBefore === undefined || stateAfter === undefined
      ? "unobserved"
      : stateBefore === stateAfter ? "unchanged" : "changed";
    recordRow(
      { iteration, decision: "tool_call", callId, toolId: decision.toolId, evidenceBytes, ...settled?.row, ...(record.effect === "mutate" ? { effectApplied } : {}), ...(execution.actionability ? { actionability: execution.actionability } : {}), ...(resultCode ? { resultCode } : {}), ...callDiagnostic(execution), ...(decision.usage ? { usage: decision.usage } : {}) },
      { draftChanged: draftChanged && settled?.unchanged !== true, pageState } // A rerun that changed nothing left the draft as it was (R3-2).
    );
    const repeated = noProgress.answerRepeats({
      toolId: decision.toolId,
      answer: JSON.stringify(value),
      mutated: record.effect === "mutate" && effectApplied,
      stateAfter,
      ...(execution.repeatedAnswer === undefined ? {} : { repeatedAnswer: execution.repeatedAnswer })
    });
    // A look asked again and run once more: the same page is a step without
    // progress whatever its bytes, and a page that moved by itself is progress.
    const reask = verifying ? automationStudioLlmEvidenceReaskOutcome(verifying, { stateAfter, refused: lookRefused }) : undefined;
    const refusedRun = automationStudioLlmEvidenceRefusedCallRun(handling, iteration, { refused: refusedCall, effectApplied, effect: record.effect, proposes: record.proposes, resultCode, resultReason: execution.resultReason, failure: execution.failure, personNeeded: execution.personNeeded }); if (refusedRun) return refusedRun; // Refusals of one kind in a row end the round; an added step is progress, a rerun that changed nothing or found the same is not (`decision-handlers/`).
    if (settled?.unchanged || settled?.sameResult) { const ended = automationStudioLlmEvidenceRerunChangedNothing(handling, iteration); if (ended) return ended; }
    else if (addedToFlow || (!automationStudioLlmEvidenceNothingHappened({ evidence: value, effectApplied }) && (reask === "moved" || (reask !== "repeat" && !repeated)))) {
      // Progress: a redirect about steps without it no longer holds.
      noProgress.cleared();
      automationStudioLlmDecisionContextSupersede(evidence, AUTOMATION_STUDIO_LLM_EVIDENCE_NO_PROGRESS_TOOL_ID);
    } else {
      noProgress.stepped(decision.toolId);
      if (reask === "repeat") {
        automationStudioLlmEvidenceShowVerifiedRepeat(handling, { iteration, callId, toolId: decision.toolId, answeredByCallId: verifying!.answeredByCallId, requestSignature: toolRequestSignature });
      }
      noProgress.redirect(iteration);
    }
    // Looks in a row with nothing done between: told at five, the round stalled at eight (`decision-handlers/searching.ts`).
    const searching = automationStudioLlmEvidenceSearchingWithoutActing(member ? batchHandling : handling, iteration) ?? automationStudioLlmEvidenceLoopRan(member ? batchHandling : handling, iteration, { decision, answer: value, execution, returned: ran, effect: record.effect, refused: refusedCall, stateBefore, stateAfter, notCounted: member !== undefined || rerunReplaces !== undefined || rerunChecked, ranWith: record.ranWith, targetWords: words?.target }); // Looks in a row first; then what the loop detector makes of this call (`./decision-handlers/loop-check.ts`). A call's landing moves the draft by itself, so the call's news is its act, page and rows; only an edit moves the draft (t1037).
    if (searching?.kind === "end") return searching.result;
    if (searching?.kind === "recover") {
      if (member || rerun.actionBatch) {
        member?.stop();
        rerun.actionBatch?.stop();
        return undefined;
      }
      return recover(iteration, searching.call);
    }
    if (searching) { if (input.propagateDecisionErrors) throw searching.error; return failure(draftSteps, "llm_evidence_loop.repeat_without_progress", trace, accounting); }
    return undefined;
  };
  // The move a stall is recovered with, run as the loop's own call (`decision-handlers/stall-recovery.ts`, t477).
  const recover = (iteration: number, call: ToolCall): Promise<AutomationStudioLlmEvidenceLoopResult | undefined> => runCall(iteration, call.callId, call, toolsById.get(call.toolId)!, automationStudioLlmEvidenceRequestSignature({ tool: toolsById.get(call.toolId)!, mutationEpoch: counters.mutationEpoch, attemptEpoch: counters.attemptEpoch, input: call.input }));
  const initialTool = input.tools.find((tool) => tool.initialObservation);
  // A draft already holding the Flow (a repair's, a re-author's) opens with the look where the test left the page, never the arrival (run 38 C3), and
  // the look carries the Flow's calls as written under `held`, so the domain keeps where the build arrived and the addresses it held (C8).
  const held = draftSteps.some((step) => step.disposition === "kept") ? draftSteps.filter((step) => step.disposition === "kept" && (step.toolId ?? step.actionId) === initialTool?.toolId).map((step) => structuredClone(step.input)) : undefined;
  const arrival = held ? undefined : initialTool?.initialObservation!.arrival;
  if (initialTool && arrival) {
    // A build told where its Flow starts opens by going there (F31): its look was refused for not being there yet, and the model's first paid
    // decision was that navigation (`run-muqc07fh-eeffbc86`). The opening call id stays, since the domain keys per-build memory on it. No provider call.
    if (input.signal?.aborted) return failure(draftSteps, "llm_evidence_loop.cancelled", trace, accounting);
    const opening: ToolCall = { kind: "tool_call", callId: automationStudioLlmEvidenceOpeningCallId(initialTool.toolId, input.callScope), toolId: initialTool.toolId, input: structuredClone(arrival), add: true };
    const ended = await runCall(0, opening.callId, opening, initialTool, automationStudioLlmEvidenceRequestSignature({ tool: initialTool, mutationEpoch: counters.mutationEpoch, attemptEpoch: counters.attemptEpoch, input: opening.input }));
    if (ended) return ended;
  } else if (initialTool) {
    const initialInput = initialTool.initialObservation!.input;
    if (input.signal?.aborted) return failure(draftSteps, "llm_evidence_loop.cancelled", trace, accounting);
    const callId = automationStudioLlmEvidenceOpeningCallId(initialTool.toolId, input.callScope);
    callIds.add(callId);
    let execution: ReturnType<typeof automationStudioLlmEvidenceParseToolExecutionResult> | "threw";
    // Kept so a result that is not one can be refused by name (`./tool-failure.ts`).
    let ran: Awaited<ReturnType<typeof input.executeTool>> | undefined;
    let stateBefore: string | undefined;
    let stateAfter: string | undefined;
    try {
      stateBefore = await digest(callId, initialTool.toolId);
      execution = automationStudioLlmEvidenceParseToolExecutionResult(ran = await input.executeTool({ callId, toolId: initialTool.toolId, value: structuredClone(held ? { ...initialInput, held } : initialInput), ...(input.signal ? { signal: input.signal } : {}) }), initialTool.effect);
      stateAfter = await digest(callId, initialTool.toolId);
      if (execution) ({ before: stateBefore, after: stateAfter } = statesOf(execution, stateBefore, stateAfter));
    } catch {
      execution = "threw";
    }
    if (execution === "threw" || !execution) {
      // Recorded like any failed call; the observation, never made, stays offered.
      const next = automationStudioLlmEvidenceHandleFailedCall(handling, 0, callId, initialTool, execution ? "llm_evidence_loop.tool_failed" : automationStudioLlmEvidenceToolResultInvalidCode(ran, initialTool.effect) ?? "llm_evidence_loop.tool_result_invalid", initialInput, undefined, stateBefore);
      if (next.kind === "end") return next.result;
    } else {
      const evidenceBytes = Buffer.byteLength(JSON.stringify(execution.evidence), "utf8");
      accounting.toolCalls = 1;
      accounting.evidenceBytes = evidenceBytes;
      // A free first look that was refused looked at nothing, so it is not
      // filed as this epoch's answer or as this tool's observation -- the same
      // rule the loop applies to every later call (`repeat-policy.ts`). Filing
      // it would make the model's first decision a repeat before it had been
      // shown anything. The host wrote this call's argument and is answerable
      // for it being a look, so it is judged as one whatever the tool declares.
      if (!automationStudioLlmEvidenceLookWasRefused({ evidence: execution.evidence, effect: "observe", effectApplied: execution.effectApplied })) {
        answeredRequests.set(automationStudioLlmEvidenceCanonicalJson([counters.mutationEpoch, initialTool.toolId, initialInput]), callId);
        observationEpochs.set(initialTool.toolId, counters.attemptEpoch);
        latestObservations.set(initialTool.toolId, callId);
        if (stateAfter !== undefined) { handling.callStates.set(callId, stateAfter); handling.repeats.seen(stateAfter); }
      }
      const initialRecord = callRecord(initialTool, initialInput, execution);
      evidence.push({ callId, toolId: initialTool.toolId, value: execution.evidence });
      const lookRefusedItself = typeof execution.evidence === "object" && execution.evidence !== null && !Array.isArray(execution.evidence) && execution.evidence.ok === false;
      history.record(0, { kind: "look", callId, toolId: initialTool.toolId, resultCode: execution.resultCode ?? "ok", ...(lookRefusedItself ? { refused: true } : {}) });
      // The free look is this tool's last answer as much as any other call is,
      // so a first decision that asks for it again and gets the same bytes back
      // is a step without progress rather than the loop's first step.
      noProgress.answered(initialTool.toolId, JSON.stringify(execution.evidence));
      const draftChanged = draftRecord({ iteration: 0, callId, ...initialRecord, effect: "observe", effectApplied: false, ...(execution.resultCode ? { resultCode: execution.resultCode } : {}) });
      const pageState: AutomationStudioLlmEvidenceLoopProgress["pageState"] = stateBefore === undefined || stateAfter === undefined
        ? "unobserved"
        : stateBefore === stateAfter ? "unchanged" : "changed";
      recordRow({ iteration: 0, decision: "tool_call", callId, toolId: initialTool.toolId, evidenceBytes, ...(execution.actionability ? { actionability: execution.actionability } : {}), ...(execution.resultCode ? { resultCode: execution.resultCode } : {}), ...callDiagnostic(execution) }, { draftChanged, pageState });
    }
  }
  // A continuation: told what it owes, and carried on live from where the page
  // stands. Its draft is not replayed from the first step: nothing in a build's
  // live phase is, and the Flow is tested once, when the model says it is ready
  // (`./evidence-loop/resume.ts`, `./evidence-loop/completion-attempt.ts`).
  const resume = input.draft === false ? undefined : input.draft?.resume;
  if (resume) {
    const resumed = automationStudioLlmEvidenceResumeEntry(resume, draftSteps);
    accountEvidence(resumed.value);
    evidence.push(resumed);
  }
  return await runAgentIterations({
    maxIterations: Number.POSITIVE_INFINITY,
    iterate: async (iteration): Promise<AgentIterationResult<AutomationStudioLlmEvidenceLoopResult>> => {
    if (input.signal?.aborted) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.cancelled", trace, accounting) };
    accounting.iterations = iteration;
    rows.decisionStarts(); // Clears what the last decision was shown, and completes Core's answers to it in the step log.
    let decision: AutomationStudioLlmEvidenceLoopDecision | undefined;
    let canAmend = false;
    // Whether this iteration's call is a step the model asked to run again, which
    // is never a repeat however identical it looks, and the step it replaces.
    let rerunning = false;
    let rerunReplaces: AutomationStudioFlowDraftStep | undefined;
    let rerunHeld: AutomationStudioLlmEvidenceRerunHeld | undefined;
    // A look asked again for the first time, run to see whether the page is as its answer left it (`decision-handlers/answer-check.ts`).
    let verifying: Extract<AutomationStudioLlmEvidenceAnswerCheckOutcome, { kind: "verify" }> | undefined;
    // What may be offered. Nothing is withdrawn (page-diff D4, D11): a tool not on offer is refused by name.
    priorNodes.start(iteration);
    const eligibleTools = eligibleNow();
    const eligibleToolIds = new Set(eligibleTools.map((tool) => tool.toolId));
    const canComplete = accounting.toolCalls - counters.failedToolCalls >= limits.minToolCalls;
    offeredCompletion = canComplete;
    if (!eligibleTools.length && !canComplete) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.repeat_without_progress", trace, accounting) };
    // What the budget leaves (`loop-budget.ts`), cost read from the purse in use:
    // told to the model as the newest entry, and a last decision offered only completion.
    const purseFigures = purse.figures();
    const remaining = input.budget && automationStudioLlmEvidenceLoopRemaining(input.budget, {
      decisions: iteration - 1, reportedDecisions, totalTokens: accounting.totalTokens, estimatedCostUsd: accounting.estimatedCostUsd, elapsedMs: clock() - startedAtMs,
      ...(purse.lastProjectedCostUsd !== undefined ? { nextDecisionCostUsd: purse.lastProjectedCostUsd } : {}), ...(purseFigures ? { purse: purseFigures } : {})
    });
    // No decision left for tokens or time (cost never counts to none: the purse decides). The budget is what
    // ran out, which a retry raises; what the last decision happened to be is recorded beside it, not the ending.
    lastRemaining = remaining || undefined;
    if (remaining && remaining.decisionsLeft === 0) { accounting.iterations = iteration - 1; return { kind: "complete", result: exhausted("budget") }; } // This decision was never asked for, so it is not counted.
    finalDecision = remaining !== undefined && remaining.decisionsLeft === 1 && canComplete;
    // The wrap-up (`./loop-budget.ts`): the last few decisions offer finishing
    // and amending, so a refused completion still has turns to be answered in; a candidate's keeps submitting and testing, without which it cannot complete (t383).
    const wrapUp = automationStudioLlmEvidenceLoopWrapUp({ remaining, canComplete, candidate: input.discoveryOnly === true, tools: eligibleTools, finishing: input.finishingTools }); const { wrappingUp } = wrapUp;
    const batchOffer = priorNodes.offer(wrapUp.offered, wrapUp.withholds);
    const offered = batchOffer.tools;
    const offers = (): AutomationStudioLlmUnusableDecisionOffers => ({ tools: offered.length > 0 && (!wrappingUp || input.discoveryOnly === true), complete: canComplete, amend: canAmend }); // A wrap-up's list stays for the head of the request, not to be chosen from.
    // A reply read and still not a decision this iteration offered (`./evidence-loop/decision-refusal.ts`).
    let refusal: ReturnType<typeof automationStudioLlmEvidenceDecisionRefusal> = undefined;
    try {
      canAmend = drafting && !finalDecision && draftSteps.some(automationStudioFlowDraftStepIsProposable);
      // Amending stays in the schema when it is not on offer, as a wrap-up's tools stay listed: the schema sits in the head, so its changing re-sends everything behind it (`loop-budget.ts`, t869). That holds for a loop that declares a draft to build (`input.draft`), where amending is the work; a loop that declares none (a recovery's exploration) offers the vocabulary only when a step can be amended, as before, so its roughly 6,600 characters are not sent on every call. An amendment asked when it is not on offer is refused as it always was.
      const decisionSchema = buildAutomationStudioLlmEvidenceLoopDecisionSchema(offered, input.completionSchema, canComplete, input.draft ? true : canAmend, drafting, tools);
      // From the second decision, when there is spending to measure it by; the first only when it is the last.
      const budgetEntry = remaining && (iteration > 1 || wrappingUp) ? automationStudioLlmEvidenceBudgetEntry(iteration, remaining, wrappingUp, input.discoveryOnly === true, input.finishingTools) : undefined;
      // Every evidence entry, and beside them the history, the draft and the
      // budget, each whole; the draft measured as it goes out
      // (`decision-context/shown.ts` says why each is where it is).
      const decisionContext = automationStudioLlmDecisionContextShown({
        evidence, records: history.records(), budgetEntry, observedStateKeys: input.observedStateKeys, pageChannel: input.pageChannel, // A result's page becomes a short note, and the page's deliveries (whole once, then as changes) go in a trailing `core.page_window` entry (`./view-channel/`).
        draft: drafting ? { steps: draftSteps, acts: input.draft ? input.draft.acts?.(draftSteps) : undefined, route: input.draft ? input.draft.route?.() : undefined } : undefined
      });
      rows.draftShown = decisionContext.draftShown;
      const shown = priorNodes.shown(decisionContext.shown, batchOffer.candidates);
      noProgress.shown(shown.map((entry) => entry.callId));
      const raw = await purse.run(() => automationStudioLlmActionBatchAdmissionContext.run(offered, tools, () => input.decide({ iteration, tools: offered, evidence: shown, decisionSchema, canComplete, ...(input.signal ? { signal: input.signal } : {}) })));
      unreadable.readable(); unanswered.answered();
      const binding = drafting ? { steps: draftSteps, nodeOf: input.nodeOf } : undefined; // A written call's `$step` reads the draft it joins after its last step (P5, t270).
      decision = automationStudioLlmEvidenceParseDecision(raw, binding);
      refusal = input.unusableDecisions ? automationStudioLlmEvidenceDecisionRefusal(raw, decision, { complete: canComplete, amend: canAmend, unknownTool: { known: toolIds, shown: offered.length ? offered : tools } }, binding) : undefined;
    } catch (thrown) { const costRefusal = purse.refused(thrown); if (costRefusal) { accounting.iterations = iteration - 1; return { kind: "complete", result: exhausted("budget", costRefusal) }; } // Not sent: the purse could not pay for it at worst, the only cost ending.
      if (input.signal?.aborted) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.cancelled", trace, accounting) };
      let error = thrown;
      const unusableUsage = automationStudioLlmFailedDecisionUsage(input.unusableDecisions !== undefined && thrown instanceof AutomationStudioLlmUnusableDecisionError ? thrown : undefined);
      automationStudioLlmEvidenceLoopAddUsage(accounting, unusableUsage);
      if (unusableUsage) reportedDecisions += 1;
      // A reply the provider refused as unusable -- unreadable, or not what was asked -- and billed nothing for is the
      // provider failing, not the model deciding: it joins the run of unanswered calls, which ends the loop as the provider
      // failing when the same failure comes again (t1056). With no count ending a loop, such replies would otherwise be
      // asked again, unpaid, until the clock. A reply the provider billed is the model's, asked again and paid for.
      const unbilledProviderReply = thrown instanceof AutomationStudioLlmUnusableDecisionError && thrown.issueCodes.length > 0 && thrown.issueCodes.every((code) => code.startsWith("llm.provider_")) && !(unusableUsage && ((unusableUsage.totalTokens ?? 0) > 0 || (unusableUsage.estimatedCostUsd ?? 0) > 0));
      if (input.unusableDecisions && thrown instanceof AutomationStudioLlmUnusableDecisionError && (automationStudioLlmProviderUnanswered(thrown.issueCodes) || unbilledProviderReply)) {
        recordRow({ iteration, decision: "unusable", resultCode: thrown.issueCodes[0]!, ...(unusableUsage ? { usage: unusableUsage } : {}) });
        if (!unanswered.unanswered(thrown.issueCodes[0]!)) return { kind: "continue" };
        return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.provider_unavailable", trace, accounting, undefined, undefined, unanswered.summary()) };
      }
      if (input.unusableDecisions && thrown instanceof AutomationStudioLlmUnusableDecisionError) {
        unanswered.answered(); // A reply arrived, unusable or not.
        if (automationStudioLlmReplyUnreadable(thrown.issueCodes)) {
          const asked = unreadable.reply(iteration, thrown, offers());
          if (asked === "ask_again") return { kind: "continue" };
          const rung = asked.overdue; // Loop detection's last rung on a repeated unreadable reply (t1014), ended as every rung ends a round.
          if (rung.kind === "end") return { kind: "complete", result: rung.result };
          if (rung.kind === "recover") {
            const recovered = await recover(iteration, rung.call);
            return recovered ? { kind: "complete", result: recovered } : { kind: "continue" };
          }
          if (!input.propagateDecisionErrors) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.repeat_without_progress", trace, accounting) };
          throw rung.error;
        }
        unreadable.readable();
        const refused = refuseDecision(iteration, thrown.issueCodes, offers(), unusableUsage, thrown.reply?.case, thrown.fieldIssues);
        if (refused === "ask_again") return { kind: "continue" };
        error = refused.error;
      }
      if (input.propagateDecisionErrors) throw error;
    }
    if (refusal) { // Read and paid for, and not a decision this iteration can act on: asked again, never an ending of its own.
      const usage = refusal.usage ?? decision?.usage;
      automationStudioLlmEvidenceLoopAddUsage(accounting, usage);
      if (usage) reportedDecisions += 1;
      const refused = refuseDecision(iteration, refusal.issueCodes, offers(), usage, undefined, undefined, refusal.unknownTool);
      if (refused === "ask_again") return { kind: "continue" };
      if (input.propagateDecisionErrors) throw refused.error;
      return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.invalid_decision", trace, accounting) };
    }
    if (!decision) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.invalid_decision", trace, accounting) };
    automationStudioLlmEvidenceLoopAddUsage(accounting, decision.usage);
    if (decision.usage) reportedDecisions += 1;
    if (decision.kind === "complete") {
      const next = await automationStudioLlmEvidenceHandleCompletion(handling, iteration, decision);
      if (next.kind === "end") return { kind: "complete", result: next.result };
      return { kind: "continue" };
    }
    if (decision.kind === "action_batch") {
      const ended = await automationStudioLlmActionBatchRun({ context: handling, iteration, decision, callIds,
        controls: { check: automationStudioLlmEvidenceLoopCheck, refused: automationStudioLlmEvidenceHandleRefusedRepeat, answered: automationStudioLlmEvidenceHandleAnsweredRequest, caught: automationStudioLlmEvidenceLoopCaught, failure, viewGroups: automationStudioLlmEvidenceViewGroups },
        admit: (call) => ({ ...admission(call, { eligibleToolIds: new Set(eligibleNow().map((tool) => tool.toolId)), offered, withholds: wrapUp.withholds }), deadline: input.budget?.maxDurationMs !== undefined && clock() - startedAtMs >= input.budget.maxDurationMs }),
        recover: (call) => recover(iteration, call),
        runCall: (callId, call, tool, signature, settled, stop) => runCall(iteration, callId, call, tool, signature, { actionBatch: { settled, stop } })
      });
      return ended ? { kind: "complete", result: ended } : { kind: "continue" };
    }
    if (decision.kind === "amend_draft") {
      const next = automationStudioLlmEvidenceHandleAmendment(handling, iteration, decision, canAmend);
      if (next.kind === "end") return { kind: "complete", result: next.result };
      if (next.kind === "continue") return { kind: "continue" };
      // From here the rerun is an ordinary call -- the same budget, the same
      // digests, the same draft entry -- with one exception, below: it is not a
      // repeat. The model has just said to do this again, and answering it from
      // the result already held is how a live build spent seven decisions
      // asking for the same rerun and getting `already_answered` each time
      // (`run-mud9rpmz-16de647b`).
      rerunning = true;
      rerunReplaces = next.replaces; rerunHeld = next.held;
      decision = next.decision;
    }
    if (decision.toolId === AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID) { // The model's decision about a caught repeat, carried out (`./decision-handlers/model-decision.ts`).
      const ended = await automationStudioLlmEvidenceHandleLoopDecision(handling, iteration, decision, { complete: async (result) => await automationStudioLlmEvidenceHandleCompletion(handling, iteration, { kind: "complete", result }), stall: (code) => automationStudioLlmEvidenceStallNow(handling, code) });
      return ended ? { kind: "complete", result: ended } : { kind: "continue" };
    }
    if (decision.toolId === AUTOMATION_STUDIO_LLM_RUN_NODES_TOOL_ID && priorNodes.enabled) {
      const ended = await priorNodes.run(decision);
      if (ended) return { kind: "complete", result: ended };
      return { kind: "continue" };
    }
    const admitted = admission(decision, { eligibleToolIds, offered, withholds: wrapUp.withholds }, { rerunning });
    counters.unusableInARow = 0;
    // A candidate's offered finishing tool may use the final slot; ordinary
    // tool/cash gates still apply. An expired deadline cannot start a new tool.
    if (admitted.deadline) {
      lastRemaining = { ...lastRemaining, decisionsLeft: 0, limitedBy: "duration", secondsLeft: 0 };
      recordRow(automationStudioLlmEvidenceFinalDecisionRow(iteration, decision, toolIds, "llm_evidence_loop.duration_limit"));
      return { kind: "complete", result: exhausted("budget") };
    }
    if (admitted.final) { recordRow(automationStudioLlmEvidenceFinalDecisionRow(iteration, decision, toolIds)); return { kind: "complete", result: exhausted("budget") }; }
    if (!admitted.tool) return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.unknown_tool", trace, accounting) };
    // A repeat is answered from what the loop already holds. Checked before the
    // call id, so a request repeated word for word is a repeat, not a clash.
    const tool = admitted.tool;
    const toolRequestSignature = admitted.signature!;
    // `tool-admission.ts` shares the offering/repeat facts with each batch member.
    const triedHere = admitted.triedHere ?? (rerunning || admitted.answered ? undefined : automationStudioLlmEvidenceLoopCheck(handling, decision)); // The repeat guard first; then the ladder, for a call that would run (`./decision-handlers/loop-check.ts`).
    // A look asked again for the first time is run once more, to see whether
    // the page is as its answer left it; every other repeat is answered from
    // memory, with no capture (`decision-handlers/answer-check.ts`).
    const check: AutomationStudioLlmEvidenceAnswerCheckOutcome | undefined = triedHere || !admitted.answered ? undefined : admitted.withheld ? { kind: "answer" } : automationStudioLlmEvidenceAnswerCheck(handling, { answeredByCallId: admitted.by!, requestSignature: toolRequestSignature });
    if (triedHere || check?.kind === "answer") {
      const handled = triedHere ? automationStudioLlmEvidenceHandleRefusedRepeat(handling, iteration, decision, triedHere) : automationStudioLlmEvidenceHandleAnsweredRequest(handling, iteration, decision, admitted.code!, admitted.by!, toolRequestSignature);
      // Unrun, a call is still loop detection's (t1096): the near repeat it made is steered, else the ladder's next rung may be due, as after a call that ran (a refusal checked its own).
      const steer = handled.kind === "continue" ? handling.loops.steerOwed() : undefined;
      if (steer) automationStudioLlmEvidenceLoopCaught(handling, iteration, steer);
      const next = !triedHere && handled.kind === "continue" && !steer ? handling.loopOverdue(iteration) ?? handled : handled;
      if (next.kind === "stalled") { if (input.propagateDecisionErrors) throw next.error; return { kind: "complete", result: failure(draftSteps, "llm_evidence_loop.repeat_without_progress", trace, accounting) }; }
      if (next.kind === "end") return { kind: "complete", result: next.result };
      const recovered = next.kind === "recover" ? await recover(iteration, next.call) : undefined;
      if (recovered) return { kind: "complete", result: recovered };
      return { kind: "continue" };
    }
    if (check) verifying = check;
    // A call id the model already used names a different request here, so the
    // loop gives it one of its own rather than ending: the ids are the model's
    // bookkeeping, and the evidence only needs them to be distinct.
    const callId = automationStudioLlmEvidenceUnusedCallId(callIds, decision.callId);
    const ended = await runCall(iteration, callId, decision, tool, toolRequestSignature, { replaces: rerunReplaces, held: rerunHeld, verifying });
    if (ended) return { kind: "complete", result: ended };
      return { kind: "continue" };
    },
    exhausted: () => { throw new Error("The evidence loop has no count of turns to run out of (t1056)."); }
  });
  } finally { provenance.dispose(); }
}
