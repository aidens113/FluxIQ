// One round: one evidence loop, with dry run off, no trial port, no reset and no supervisor, and
// the draft on: the framework drafts the Flow from the calls that worked and the model edits it (D1, t1037). It runs until the loop ends, however it ends, and
// hands the keep-going table what happened (`./rounds.ts`). Limits here bound a round, never
// the task.
//
// A round holds nothing the next one needs but what is on the attempt: its seed is the draft
// the last one left, read off each decision (`draft.acts`), so a loop that threw loses at most
// the step it was on, and its opening look goes where the page stands. Only the arrival's tools
// go to the start location, until the page has got there. A round after the first is shown,
// after its note, the state the earlier rounds established and every call they made as a line, from the attempt's
// trail and with no page view (`../earlier-rounds/`, t1014): its window starts fresh, never empty.
//
// The completion check sits outside the observer, as a candidate's does: the observer's
// completion note is a build's ("it still has to run cleanly"), and this says its own check.

import { randomUUID } from "node:crypto";
import { isJsonObject } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID } from "../../../../../runtime/llm/node-tools/index.ts";
import { resolvePredictionTemplate, type PredictionLoopHook } from "../../../../../runtime/next-action-prediction/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioAttemptActForward } from "../../../../../runtime/answer-first/act-record/index.ts";
import { automationStudioAnswerFirstSystemInstructions } from "../../../../../runtime/answer-first/guidance/index.ts";
import type { AutomationStudioAnswerFirstRoundEnd } from "../../../../../runtime/answer-first/keep-going/index.ts";
import { automationStudioActivityAskPort, observeAutomationStudioEvidenceLoop } from "../../../../../runtime/automation-activity/index.ts";
import { automationStudioPersonNeededToolCalls } from "../../../../../runtime/automation-parking/index.ts";
import { automationStudioFlowBootstrapInstructionColumns, automationStudioInstructedActs } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { automationStudioFlowDraftFlowSignature, automationStudioFlowDraftStepCopy, automationStudioFlowDraftStepId } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioFlowBootstrapDraftActs, automationStudioFlowDraftReplayClearedCode, automationStudioLlmProjectedEach, automationStudioLlmProviderWithDomainInstructions, automationStudioNodeReplayStatus, runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmEvidenceLoopInput, type AutomationStudioLlmEvidenceLoopResult } from "../../../../../runtime/llm/index.ts";
import { runWithAutomationStudioLlmModelRole } from "../../../../../runtime/llm/role-routing/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY } from "../../../../../runtime/llm/decision-handlers/index.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_COMPLETION_SCHEMA, AUTOMATION_STUDIO_ANSWER_FIRST_NOT_JUDGED_CODE, AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS, AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE, automationStudioAnswerFirstResultHolds } from "../completion/index.ts";
import { automationStudioAnswerFirstAddLoopsCaught, automationStudioAnswerFirstCompletionRefusedAgain, automationStudioAnswerFirstLoopSignal } from "../loop-signal/index.ts";
import { automationStudioAnswerFirstClientWatch } from "../client-wait/index.ts";
import { automationStudioAnswerFirstDecide } from "./decide.ts";
import { automationStudioAnswerFirstEarlierRounds } from "../earlier-rounds/index.ts";
import { automationStudioAnswerFirstKeep } from "./keep.ts";
import { automationStudioAnswerFirstApplyCompletionProcessing, automationStudioAnswerFirstCompletionProcessing, automationStudioAnswerFirstResultProcessingExecutor, automationStudioAnswerFirstResultProcessingTools } from "../result-processing/index.ts";
import { automationStudioAnswerFirstUnboundedPort } from "../person-waits/index.ts";
import { automationStudioAnswerFirstOfflineExecutor, automationStudioAnswerFirstOfflineFailedUnchanged, automationStudioAnswerFirstOfflineTools } from "../offline-engine/index.ts";
import { automationStudioAnswerFirstSay } from "./say.ts";
import { automationStudioAnswerFirstResultIntermediate } from "../result-feed/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";

/** The loop's guard stopped the round: it holds the rows the round wrote, as a failure would. */
class AutomationStudioAnswerFirstRoundStalled extends Error {
  readonly name = "AutomationStudioAnswerFirstRoundStalled";

  constructor(readonly trace: readonly { resultCode?: string | undefined; resultReason?: string | undefined }[]) {
    super("The round's guard stopped it.");
  }
}

/** What the table reads of a round the guard stopped: the same words as a loop that repeated itself. */
const STALLED: AutomationStudioAnswerFirstRoundEnd = { kind: "loop", result: { ok: false, code: "llm_evidence_loop.repeat_without_progress" } as AutomationStudioLlmEvidenceLoopResult };

/** Runs one round and says how it ended. Never throws: whatever happens is the table's to read. */
export async function automationStudioAnswerFirstRound(run: AutomationStudioAnswerFirstAttemptRun, round: { ordinal: number; note: JsonObject | undefined }): Promise<AutomationStudioAnswerFirstRoundEnd> {
  const { input } = run;
  run.refusalEndedRound = false;
  const options = run.arrived ? input.continuingOptions() : input.harnessOptions;
  run.options = options;
  // The attempt's recall store, shared by every round's binding: what this round's calls get back is remembered as
  // this round's, so `core.recall_result` gives back an earlier round's call too (`runtime/llm/evidence-recall/store.ts`).
  options.recall?.round(round.ordinal);
  const person = automationStudioPersonNeededToolCalls({
    executeTool: run.permissions.executeTool,
    tools: options.tools,
    stage: "authoring",
    subject: "task",
    ...(input.personAsk ? { ask: { port: automationStudioActivityAskPort(automationStudioAnswerFirstUnboundedPort(input.personAsk.port, personWaiting(run)), "building") } } : {}),
    ...(input.cancellation.signal() ? { signal: input.cancellation.signal() } : {}),
    clearedResultCode: automationStudioFlowDraftReplayClearedCode,
    newAskId: () => `person-needed.${randomUUID()}`
  });
  const stop = input.cancellation.signal();
  // A call that comes back with no client connected ends the round (`../client-wait/round-watch.ts`).
  const client = automationStudioAnswerFirstClientWatch(run);
  const signal = AbortSignal.any([person.signal, client.signal, ...(stop ? [stop] : [])]);
  const binding = input.binding!;
  const startLocation = run.arrived ? undefined : input.startLocation;
  const acts = automationStudioFlowBootstrapDraftActs({ instructionText: input.instructionText, startLocation: input.startLocation, arrival: binding.runsNodes?.arrival, registry: input.registry, resolution: input.resolution, route: input.authority.route, activeInstructions: input.activeInstructions });
  let lasting: Promise<ReadonlySet<string>> | undefined;
  // What the earlier rounds did and found, built once as this one starts (`../earlier-rounds/`, t1014): a fresh round reframes the conversation, never empties it.
  // A carried-on attempt's first round is a fresh round too: its trail holds what the earlier segments did, across the restart.
  const earlier = round.ordinal > 1 || run.prior !== undefined ?automationStudioAnswerFirstEarlierRounds({ trail: automationStudioLlmProjectedEach(binding.projectForModel, run.trail), observedStateKeys: options.observedStateKeys, readRowsKey: binding.readRowsKey, deniedEvidenceKeys: binding.deniedEvidenceKeys }) : undefined;
  const matchesFailedOfflineBeforeSeed = round.ordinal === 1
    && run.offlineFailedDraft !== undefined
    && automationStudioFlowDraftFlowSignature(run.steps) === run.offlineFailedDraft.signature;
  let sawModelDecision = false;
  const baseDecide = automationStudioAnswerFirstDecide(run, {
    ordinal: round.ordinal,
    note: round.note,
    clientHere: client.checkpoint,
    ...(earlier ? { earlier } : {}),
    provider: automationStudioLlmProviderWithDomainInstructions(input.provider.provider, automationStudioAnswerFirstSystemInstructions(binding.systemInstructions)),
    startLocation
  });
  const loop: AutomationStudioLlmEvidenceLoopInput = {
    ...input.limits.loop,
    // The purse's cost is what is told, and the only cost ending; a person's or a silence's wait is not the round's time.
    // No time limit: a build's nine minutes would only force a fresh round on real work, or one a locked key held. The purse, the turns and loop detection bound a round.
    budget: automationStudioAnswerFirstRoundBudget(input.limits.loop.budget, input.creation.purse.ceilingUsd),
    purse: input.creation.purse,
    // The domain's tools, and the result's own processing, which touches no page (`./result-processing.ts`, t970).
    // And the offline engine, which acts on nothing (`../offline-engine/`, t1114).
    tools: automationStudioAnswerFirstOfflineTools(automationStudioAnswerFirstResultProcessingTools(options.tools), input.offline),
    observedStateKeys: options.observedStateKeys,
    validateActionContinuation: options.validateActionContinuation,
    actionContinuationScope: { projectId: input.projectId, flowId: input.flowId },
    ...(binding.readRowsKey ? { readRowsKey: binding.readRowsKey } : {}),
    deniedEvidenceKeys: binding.deniedEvidenceKeys,
    controlParameterKeys: input.controlParameterKeys,
    stepLogPageText: input.stepLogPageText,
    nodeOf: input.nodeDescriptions.definition,
    definitionOf: (id: string) => input.registry.get(id, input.resolution),
    ...(binding.describeCall ? { describeCall: (call: { toolId: string; value: JsonObject }) => binding.describeCall?.({ projectId: input.projectId, flowId: input.flowId, ...call }) } : {}),
    signal,
    propagateDecisionErrors: true,
    unusableDecisions: {
      stalled: ({ trace }) => new AutomationStudioAnswerFirstRoundStalled(trace)
    },
    dryRun: false,
    // Nothing is put back (D1): a model's rerun runs from the page as it stands, and says so (`runtime/llm/node-tools/step-place.ts`).
    rerunsInPlace: true,
    // One record across the attempt (t859), and how many of one act the person asked for: the request's number, whichever act the decision names.
    attemptRecord: run.tried,
    askedRepeats: (act) => run.asked(act.act),
    forwardRun: {
      ...automationStudioAttemptActForward(run.record),
      ...(input.caller?.inputs === undefined ? {} : { callerInputs: input.caller.inputs }),
      started: () => run.result.port.ledger().seq,
      completed: (receipt) => run.result.collectionReplaced({ ...receipt, steps: run.steps }),
      // Which steps forward runs got through, for the attempt's path (`./path.ts`): a pass answered as one, whether it ran or checked a step already done.
      passed: (step, _row, answer) => {
        // A pass of a draft read step is that step's page; a pass that moves a loop's list on says its paging (`../result-feed/feed.ts`).
        run.result.passed(step, run.steps, answer);
        if (automationStudioNodeReplayStatus(answer.resultCode, "replay") === "replayed" || automationStudioNodeReplayStatus(answer.resultCode, "verify") === "replayed") run.forwardPassed.add(automationStudioFlowDraftStepId(step));
      }
    },
    lastingActs: () => (lasting ??= run.permissions.instructedLastingActs(automationStudioInstructedActs(input.instructionText))),
    // The columns the person named: a forward run's read declares them as the saved Flow's does (`runtime/llm/node-tools/replay/replay.ts`).
    namedColumns: automationStudioFlowBootstrapInstructionColumns(input.instructionText),
    draft: {
      ...(run.steps.length ? { seed: run.steps } : {}),
      // The steps the attempt started with, from the saved Flow or an earlier attempt: the model's word, never drafted again (t1037).
      carried: run.startedWith.map(automationStudioFlowDraftStepId),
      // Every read not marked a working read is the answer's, as its named output says (`../result/output-group.ts`): the framework keeps them all in the Flow.
      resultRead: (step) => !automationStudioAnswerFirstResultIntermediate(step.input),
      acts: (steps) => {
        run.steps = steps.map((step) => automationStudioFlowDraftStepCopy(step));
        if (!sawModelDecision && matchesFailedOfflineBeforeSeed && run.offlineFailedDraft !== undefined) {
          run.offlineFailedDraft = { ...run.offlineFailedDraft, signature: automationStudioFlowDraftFlowSignature(run.steps) };
        }
        return acts.acts(steps);
      },
      actsMissing: acts.actsMissing,
      claimRefused: acts.claimRefused,
      // A while-loop that could end only by failing is refused as written, not after the answer (run `run-mwblz4aq-0baa810a`).
      loopNeverEnds: acts.loopNeverEnds,
      ...(acts.route ? { route: acts.route } : {})
    },
    completionSchema: AUTOMATION_STUDIO_ANSWER_FIRST_COMPLETION_SCHEMA,
    // A completion declares the task's processing itself, required until one is held (`../result-processing/completion.ts`, t1144).
    completionProcessing: () => automationStudioAnswerFirstCompletionProcessing(run),
    decide: async (request) => {
      sawModelDecision = true;
      return await baseDecide(request);
    },
    ...(run.prediction ? { prediction: predictionHookForRound(run, binding) } : {}),
    ...(input.caller?.repeatPolicy ? { repeatPolicy: input.caller.repeatPolicy } : {}),
    ...(binding.isRepeatableAction ? { isRepeatableAction: (toolId: string, value: JsonObject) => binding.isRepeatableAction!({ toolId, value }) } : {}),
    executeTool: client.executeTool(automationStudioAnswerFirstOfflineExecutor(run, automationStudioAnswerFirstResultProcessingExecutor(run, input.routing.recording(person.executeTool))))
  };
  const signalled = automationStudioAnswerFirstLoopSignal({
    askPerson: (signal) => {
      run.askPerson = true;
      run.stuck = { finding: signal };
    }
  });
  try {
    const loopInput = { ...observeAutomationStudioEvidenceLoop(loop), ...signalled, checkCompletion: (result: JsonObject, context: { processing?: JsonObject | undefined; finishWithBest?: boolean | undefined }) => checked(run, result, context.processing, context.finishWithBest) };
    // A round repairing the saved Flow calls the repair model: after its run broke (the path says so until a fresh round replaces it, `./rounds.ts`), or as the first round of a repair route, whose saved steps did not assemble (`../route/`). A fresh exploration stays on the explore model.
    const repairing = run.path === "run_flow_then_repair" || (run.route.kind === "repair" && round.ordinal === 1);
    const result = await (repairing ? runWithAutomationStudioLlmModelRole("repair", () => runAutomationStudioLlmEvidenceLoop(loopInput)) : runAutomationStudioLlmEvidenceLoop(loopInput));
    run.steps = result.steps.map((step) => automationStudioFlowDraftStepCopy(step));
    automationStudioAnswerFirstAddLoopsCaught(run.loopsCaught, result.trace);
    if (run.refusalEndedRound) {
      run.refusalEndedRound = false;
      return STALLED;
    }
    return { kind: "loop", result };
  } catch (error) {
    if (!(error instanceof AutomationStudioAnswerFirstRoundStalled)) return { kind: "thrown", error };
    automationStudioAnswerFirstAddLoopsCaught(run.loopsCaught, error.trace);
    return STALLED;
  } finally {
    run.personEnded = person.ended();
  }
}

/**
 * The completion check. A carried-on attempt's rows were copied in as a run's are, so a judge's no takes away their standing, as it does a run's: otherwise a wrong list found earlier would outrank the right one forever.
 *
 * A refusal shows the model what the result holds, and one over the same evidence climbs the ladder (`../loop-signal/completion-refused-again.ts`). **A rung that ends the round answers `ok`:** that is the one way a check hands a round back with its rows, since a throw would lose them. Nothing is accepted by it, because only `state.achieved` says a result was, and `refusalEndedRound` has the round read as one that kept repeating itself.
 */
/** Tracks last refused completion evidence per run so invalid-processing toggles climb the refusal ladder too. */
const declaredRefusals = new WeakMap<AutomationStudioAnswerFirstAttemptRun, string>();

function completionEvidenceKey(run: AutomationStudioAnswerFirstAttemptRun): string {
  const rows = run.result.rows();
  return JSON.stringify({
    datasetId: rows.datasetId ?? null,
    totalRows: rows.totalRows,
    acts: run.record.acts().length,
    steps: run.steps
  });
}

async function checked(run: AutomationStudioAnswerFirstAttemptRun, result: JsonObject, processing?: JsonObject, finishWithBest?: boolean): ReturnType<AutomationStudioAnswerFirstAttemptRun["completion"]["check"]> {
  const evidenceKey = completionEvidenceKey(run);
  const offlineUnchanged = automationStudioAnswerFirstOfflineFailedUnchanged({
    run,
    evidenceKey,
    declaredRefusals,
    finishWithBest,
    resultHolds: () => resultHolds(run),
    sentAgain,
    say: automationStudioAnswerFirstSay
  });
  if (offlineUnchanged !== undefined) return offlineUnchanged;
  // The declaration the completion carries is applied first, as the tool would apply it (`../result-processing/completion.ts`).
  const declared = automationStudioAnswerFirstApplyCompletionProcessing(run, `core.completion_processing.${run.decidedAt ?? 0}`, processing, result);
  if (declared && finishWithBest !== true) {
    const { state } = run.completion;
    const sameEvidence = declaredRefusals.get(run) === evidenceKey;
    if (!sameEvidence) {
      declaredRefusals.set(run, evidenceKey);
      return declared;
    }
    state.refusedAgain += 1;
    const rung = automationStudioAnswerFirstCompletionRefusedAgain({
      times: state.refusedAgain,
      evidence: state.refused?.digest ?? evidenceKey,
      iteration: run.decidedAt ?? 0,
      record: run.tried,
      caught: run.loopsCaught,
      say: automationStudioAnswerFirstSay
    });
    if (rung === "steered") {
      return { ...declared, feedback: { ...declared.feedback, resultHolds: resultHolds(run), [AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY]: sentAgain(declared.issueCodes) } };
    }
    run.refusalEndedRound = true;
    if (rung === "ask_person") {
      run.askPerson = true;
      run.stuck = { finding: { pattern: "near_repeat", repeats: state.refusedAgain + 1, unchanged: ["rows", "acts"] }, completionRefused: { reason: state.refused?.reason } };
    }
    return { ok: true };
  }
  const answer = await run.completion.check(result, finishWithBest ? { finishWithBest: true } : undefined);
  const { state } = run.completion;
  if (answer.ok) {
    declaredRefusals.delete(run);
    return answer;
  }
  // A `finish_with_best` the check refused is refused like any completion, and the round goes on: the repeat stays refused
  // and the model works on what the check named, as the decision's own words tell it (`runtime/llm/loop-decision/ask.ts`).
  // Wave 3 (t1168) ended the task here as `budget_out` with money left (t1182 follow-up; user, 2026-11-03: "it NEEDS to
  // keep retrying until final result achieved or budget out").
  declaredRefusals.set(run, evidenceKey);
  // A repeat the check refused before judging anything names its readiness code beside the same-evidence one
  // (`../completion/check.ts`, `unreadyRefuse`). That is a completion refused again over the same draft, which the
  // evidence loop's own ladder steers in the same round and lets the model decide on (t1014); this ladder, which ends
  // the round at its second repeat, is for a judged refusal only. Sent through it, a request whose rows were never read
  // ended its round after three completions (t1182; user, 2026-11-24: "THERE SHOULDNT BE ANY ARBITRARY FUCKING CALL
  // LIMIT THAT RANDOMLY JUST RESETS EVERYTHING"). The loop counts it by its own code, as the same refusal again.
  if (answer.issueCodes.includes(AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE) && answer.issueCodes.some((code) => code !== AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE)) {
    const issueCodes = answer.issueCodes.filter((code) => code !== AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE);
    return { ...answer, issueCodes, feedback: { ...answer.feedback, resultHolds: resultHolds(run), [AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY]: sentAgain(issueCodes) } };
  }
  const rung = answer.issueCodes.includes(AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE)
    ? automationStudioAnswerFirstCompletionRefusedAgain({ times: state.refusedAgain, evidence: state.refused?.digest ?? "", iteration: run.decidedAt ?? 0, record: run.tried, caught: run.loopsCaught, say: automationStudioAnswerFirstSay })
    : "steered";
  if (rung === "steered") return { ...answer, feedback: { ...answer.feedback, resultHolds: resultHolds(run), [AUTOMATION_STUDIO_LLM_EVIDENCE_COMPLETION_SENT_AGAIN_KEY]: sentAgain(answer.issueCodes) } };
  run.refusalEndedRound = true;
  if (rung === "ask_person") {
    run.askPerson = true;
    // The same completion again, past what the ladder allows: the question says so, with what the check said (`../loop-signal/stuck-question.ts`).
    run.stuck = { finding: { pattern: "near_repeat", repeats: state.refusedAgain + 1, unchanged: ["rows", "acts"] }, completionRefused: { reason: state.refused?.reason } };
  }
  return { ok: true };
}

/** What the loop says when a refusal comes again over one draft, in place of its words for a check that reads the draft: this one never does. */
function sentAgain(issueCodes: readonly string[]): string {
  return issueCodes.includes(AUTOMATION_STUDIO_ANSWER_FIRST_NOT_JUDGED_CODE) ? AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS.sentAgainUnjudged : AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS.sentAgain;
}

function resultHolds(run: AutomationStudioAnswerFirstAttemptRun): JsonObject {
  const { held } = run.completion.state;
  return automationStudioAnswerFirstResultHolds(held ?? { rows: run.result.rows(), acts: run.record.acts().length }, run.input.binding?.deniedEvidenceKeys ?? [], run.result.port.header(run.result.rows().totalRows));
}

function personWaiting(run: AutomationStudioAnswerFirstAttemptRun): (state: "started" | "ended", waitedMs: number) => void {
  return (state, waitedMs) => {
    run.waitingFor = state === "started" ? "person_only_check" : undefined;
    run.waitedMs += waitedMs;
    void automationStudioAnswerFirstKeep(run);
  };
}

/** A round's bounds: the attempt's purse, and no time limit (see the call). */
function automationStudioAnswerFirstRoundBudget(budget: AutomationStudioAnswerFirstAttemptRun["input"]["limits"]["loop"]["budget"], ceilingUsd: number): AutomationStudioAnswerFirstAttemptRun["input"]["limits"]["loop"]["budget"] {
  const { maxDurationMs: _noTimeLimit, ...bounds } = budget;
  return { ...bounds, maxCostUsd: Math.max(ceilingUsd, Number.MIN_VALUE) };
}

function predictionHookForRound(
  run: AutomationStudioAnswerFirstAttemptRun,
  binding: NonNullable<AutomationStudioAnswerFirstAttemptRun["input"]["binding"]>
): PredictionLoopHook {
  const secretKeys = new Set(Object.keys(automationStudioRunSecrets() ?? {}));
  return {
    controller: run.prediction!,
    snapshot: ({ incomplete }) => {
      const live = binding.predictionStateSnapshot?.({ projectId: run.input.projectId, flowId: run.input.flowId });
      if (!live) return incomplete ? { incomplete: true } : {};
      return incomplete ? { ...live, incomplete: true } : live;
    },
    templateOf: ({ toolId, input, bound }) => {
      const actionId = toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID && typeof input.node === "string" ? input.node : undefined;
      const rawParams = actionId !== undefined ? (bound ?? input.parameters) : (bound ?? input);
      return {
        toolId,
        ...(actionId !== undefined ? { actionId } : {}),
        params: isJsonObject(rawParams) ? rawParams : {}
      };
    },
    safetyOf: (template) => {
      if (template.toolId !== AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID || template.actionId === undefined) return undefined;
      return binding.predictionActionSafety?.(template.actionId);
    },
    resolveTemplate: (template) =>
      resolvePredictionTemplate(template, {
        inputs: run.input.caller?.inputs ?? {},
        resolveRef: () => undefined
      }),
    toToolInput: (candidate) => {
      if (candidate.action.toolId === AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID && candidate.action.actionId !== undefined) {
        return { toolId: candidate.action.toolId, input: { node: candidate.action.actionId, parameters: candidate.action.params } };
      }
      return { toolId: candidate.action.toolId, input: candidate.action.params };
    },
    secretParamNamesOf: (template) =>
      template.actionId !== undefined ? binding.predictionActionSafety?.(template.actionId)?.secretParamNames : undefined,
    isSecretParamName: (name) => secretKeys.has(name)
  };
}
