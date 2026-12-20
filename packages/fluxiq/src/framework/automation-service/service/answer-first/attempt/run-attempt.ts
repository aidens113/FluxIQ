// One answer-first attempt: one live exploration that must reach the person's result (plan, D1),
// run from the generation path once the common path has made its binding, provider and
// instruction authority. `./rounds.ts` drives it, and `./ending.ts` ends it.
//
// A later attempt at the same task starts from what the task kept (`./opening.ts`): its saved Flow
// runs live and judged first (`./flow-stage.ts`), and the rounds carry on to the result if that was
// not it. A task with nothing saved goes straight to the rounds, as the first attempt always did.
//
// **A carry-on is this same attempt going on** (`../carry-on/`): the same
// ids, act record, tried record, steps and counts, with a new session and run, the rows found so
// far copied into it. It goes to the rounds and never runs the Flow from its start again.
//
// **A person's Run again is a new attempt with an empty record** (`../run-again/`), told by a scope a
// route sets and nothing in a request can, so no model can claim one. Its judge is told the person
// asked for a repeat, and judges this attempt's own change (`runtime/result-verification/flow-less/asked-again.ts`).
//
// **Live from before it opens until it has ended, however it ends** (`../interrupted/`): a row
// nobody is working on any more reads as interrupted, and a throw must not leave one reading live.
//
// **One of its service's attempts, which a closing service stops** (`../attempt-in-flight/`, t1125). Its cancellation
// carries the service's closing signal, so it stops where it stands as a Stop would, and a call in flight at the
// target is no longer waited for: its act gate holds it as one that may have landed. But a restart is not a Stop and
// not a way for a task to end: it writes no ending. It waits for its act record's writes, keeps its row as it stands
// (`./keep.ts`) and answers its caller with the attempt waiting to be carried on, as the next Core reads its row, so
// nothing it pressed is pressed again blind. Once the service is closed, its act writes are refused, so none can land
// over what the next Core reads (`../run-acts/act-writes.ts`).
//
// **Its own gate.** The common path's permission gate wraps the domain directly, and this one must
// wrap the act gate and the row sink too (permission gate -> act gate -> row sink), with no clock
// on its question. It is made here from the same input, as a project build's briefs make theirs.
//
// **One permission question, when the task starts** (`../chat-permission/`, t976): before the saved
// Flow runs and before any round, the gate is handed what the chat already answered and asks once
// about whatever dangerous act the chat's reading declared that the chat has not; the saved Flow's own
// check before it runs is still that start. Asking then closes, so nothing is asked mid-build or
// mid-Flow, and every answer is kept beside the Flow for the chat's later attempts and Run again.
//
// **Its purse is opened by the common path**, as a repair's: no creation record carried or
// written, the ceiling `automationStudioAnswerFirstBudgetUsd`'s. The judge's call is kept back.
//
// **The rows' reader only processes once the session has ended**, since processing is what a run's
// end does. The row sink stores every read's rows; **which of them are the answer is the attempt's one
// result** (`../result-feed/`, lane t905): the draft's read steps' pages, never a look. The completion
// check, the attempt's row and the ending all read the answer from it.
//
// **A Stop is an ending, wherever it finds the attempt** (t1138): in the saved Flow's run, a round or the offline engine after
// the draft, the attempt ends `stopped_by_person` with its steps, its spend and its answer stored, as any ending is. What was
// still going when the Stop came may throw, since its signal is the Stop's; that throw is the Stop, never the attempt's end. A
// result confirmed before it stays confirmed, and a carry-on finishes what the Stop cut short. A Stop heard once the ending is
// being written changes nothing: the ending is decided.
//
// **The offline engine after the draft** (`../offline-engine/`, t1114): once the rounds of an attempt that explored or
// repaired have ended, the draft runs against every recording of its Flow, and failures are repaired by fresh rounds until
// they pass or the purse, a Stop or loop detection ends it. A saved Flow that ran to its end explored nothing and skips it.
// Where the Flow has recordings and the engine cannot run it on them, the attempt fails with the cause, once its answer
// is stored, so nothing it found is lost. So does a Flow that ran on them and still failed its offline check when nothing was
// left to repair it (user, 2026-11-30: "if it just did exploration, tries offline engine runs, and cant then that IS a
// failure"): a failure named for that check (`answer_first.offline_proof_failed`), never `budget_out`, with the result kept.
//
// **A caller that drives it from code** (`input.caller`, a FluxNode; `../caller/`) may bring its
// own task key (`./opening.ts`), check and judge mode (`../completion/check.ts`), person port and
// grant (`../caller/applied.ts`, `../caller/scope-gate.ts`). Each is optional, and a chat
// attempt has none of them, so it runs exactly as it did.

import { createHash, randomUUID } from "node:crypto";
import { automationStudioTaskAttemptNoLoopsCaught, type AutomationStudioRunDatasetSummary } from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../core/index.ts";
import { AutomationStudioAttemptActRecord } from "../../../../../runtime/answer-first/act-record/index.ts";
import { automationStudioAnswerFirstAskedRepeats } from "../../../../../runtime/answer-first/asked-count/index.ts";
import { automationStudioAnswerFirstKeepBackJudge } from "../../../../../runtime/answer-first/attempt-purse/index.ts";
import { automationStudioFlowDraftFlowSignature, automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioLlmLoopAttemptRecord } from "../../../../../runtime/llm/repeat-guard/index.ts";
import { AUTOMATION_STUDIO_PERMISSION_ASK_TIMEOUT_MS } from "../../../../../runtime/automation-parking/index.ts";
import { automationStudioFlowBootstrapActionPermissions, automationStudioFlowBootstrapGenerationCatch, flowBootstrapPhaseFailure } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { automationStudioFlowLessJudge, automationStudioResultEvidenceFromBatches, type AutomationStudioResultEndView } from "../../../../../runtime/result-verification/index.ts";
import { automationStudioAnswerFirstTrailsOf } from "../trail/index.ts";
import { automationStudioRunOverrides, runWithAutomationStudioRunOverrides } from "../../../../../runtime/run-overrides/index.ts";
import { attachPredictionSummary, createNextActionPredictionController } from "../../../../../runtime/next-action-prediction/index.ts";
import { nextActionPredictionStoreOf } from "../../../../persistence/automation/prediction/index.ts";
import { AutomationStudioLlmModelPacing } from "../../../../../runtime/models/retry/index.ts";
import { automationStudioLlmStepLogScope } from "../../../../../runtime/llm/step-log/index.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../attempt-store/index.ts";
import { automationStudioAnswerFirstCarriedOpening, automationStudioAnswerFirstCarryOnScope, automationStudioAnswerFirstNotBegun, type AutomationStudioAnswerFirstCarriedOpening, type AutomationStudioAnswerFirstCarryOnHold } from "../carry-on/index.ts";
import { AutomationStudioAnswerFirstClientLeft, automationStudioAnswerFirstClientMissing, automationStudioAnswerFirstClientsOf, automationStudioAnswerFirstLeftAnswers, automationStudioAnswerFirstWaitsAtStart } from "../client-wait/index.ts";
import { automationStudioAnswerFirstCallerApplied, automationStudioAnswerFirstScopeGate } from "../caller/index.ts";
import { automationStudioAnswerFirstDeclinedWords, automationStudioAnswerFirstPermissionAtStart } from "../chat-permission/index.ts";
import { automationStudioAnswerFirstCompletionCheck, automationStudioAnswerFirstReplayOf, automationStudioAnswerFirstShownSummary } from "../completion/index.ts";
import { automationStudioAnswerFirstFlowRunEngineOf } from "../flow-run/index.ts";
import { automationStudioFlowHumanness } from "../../flow-settings/index.ts";
import { automationStudioEndViewLook } from "../../end-view/index.ts";
import { automationStudioAnswerFirstKnownParts } from "../../project-parts/index.ts";
import { AutomationStudioAnswerFirstOpenedAttempt, automationStudioAnswerFirstAttemptsRead, automationStudioAnswerFirstInterruptedView, automationStudioAnswerFirstLiveAttemptsOf } from "../interrupted/index.ts";
import { automationStudioAnswerFirstTriedAsContract } from "../loop-signal/index.ts";
import { automationStudioTaskAttemptClosingCancellation, automationStudioTaskAttemptsHeldOf, automationStudioTaskAttemptStoppedWords, automationStudioTaskAttemptUntilClosing } from "../attempt-in-flight/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationAnswered } from "../../flow-bootstrap-commands/index.ts";
import { automationStudioAnswerFirstCopyRows, automationStudioAnswerFirstRowSink, automationStudioAnswerFirstSession } from "../rows/index.ts";
import { automationStudioAnswerFirstActWrites, automationStudioAnswerFirstRunActStoreOf } from "../run-acts/index.ts";
import { automationStudioAnswerFirstResultFeed, automationStudioAnswerFirstRestoreResult } from "../result-feed/index.ts";
import { automationStudioAnswerFirstRunAgainScope, type AutomationStudioAnswerFirstRunAgainHold } from "../run-again/index.ts";
import { automationStudioAnswerFirstStandInOf } from "../stand-in/index.ts";
import { automationStudioAnswerFirstTaskMemoryOf } from "../task-memory/index.ts";
import { automationStudioAnswerFirstActEvidence, automationStudioAnswerFirstBeforeReadingsOf, automationStudioAnswerFirstCarriedEvidenceOf, automationStudioAnswerFirstCarriedTrail, automationStudioAnswerFirstEarlierBefore, automationStudioAnswerFirstWitnesses } from "../witnesses/index.ts";
import { automationStudioAnswerFirstAccounting } from "./accounting.ts";
import { automationStudioAnswerFirstBestEffort } from "./best-effort.ts";
import { automationStudioAnswerFirstCallChain } from "./call-chain.ts";
import type { AutomationStudioAnswerFirstAttemptInput } from "./contracts.ts";
import { automationStudioAnswerFirstFinish } from "./ending.ts";
import { automationStudioAnswerFirstFlowStage } from "./flow-stage.ts";
import { automationStudioAnswerFirstAttemptAs, automationStudioAnswerFirstKeep, automationStudioAnswerFirstResultAs } from "./keep.ts";
import { automationStudioAnswerFirstRecordOpening } from "./opening-row.ts";
import { automationStudioAnswerFirstOpening } from "./opening.ts";
import { automationStudioAnswerFirstOpenRunControl, automationStudioAnswerFirstRunControlGate } from "../run-control/index.ts";
import { AutomationStudioAnswerFirstOfflineEngineFailed, AutomationStudioAnswerFirstOfflineProofFailed, automationStudioAnswerFirstOfflineActivity, automationStudioAnswerFirstOfflineAfterDraft, automationStudioAnswerFirstOfflineCheck, type AutomationStudioAnswerFirstOfflineStageResult } from "../offline-engine/index.ts";
import { automationStudioAnswerFirstUnboundedPort } from "../person-waits/index.ts";
import { automationStudioAnswerFirstAttemptPorts } from "./ports.ts";
import { automationStudioAnswerFirstEndsWithoutModel } from "../setup/index.ts";
import { automationStudioAnswerFirstRoundNote } from "./round-note.ts";
import { automationStudioAnswerFirstRounds, type AutomationStudioAnswerFirstRoundsEnding } from "./rounds.ts";
import { automationStudioAnswerFirstSay } from "./say.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";
import { automationStudioAnswerFirstHoldAnswer, automationStudioAnswerFirstStopped } from "../stop/index.ts";

export async function runAutomationStudioAnswerFirstAttempt(given: AutomationStudioAnswerFirstAttemptInput): Promise<AutomationStudioGenerateFlowBootstrapAdaptationAnswered> {
  // Told when its service closes (header). The service counts and waits for the whole build this runs in (`../../../service.ts`).
  const closing = automationStudioTaskAttemptsHeldOf(given.owner).closing.signal;
  if (closing.aborted) throw closing.reason;
  const closable: AutomationStudioAnswerFirstAttemptInput = { ...given, cancellation: automationStudioTaskAttemptClosingCancellation(given.cancellation, closing), closing };
  // A person's press on a FluxNode's attempt comes from the panel, outside `runFluxNode`, so the overrides frame is not set: the attempt's
  // kept options carry it (`../caller/kept.ts`) and it is set here. A frame already set (a FluxNode run's own) is never wrapped or replaced.
  const frame = closable.caller?.runOverrides;
  if (frame === undefined || automationStudioRunOverrides() !== undefined) return await attemptRun(closable);
  return await runWithAutomationStudioRunOverrides(frame, () => attemptRun(closable));
}

async function attemptRun(given: AutomationStudioAnswerFirstAttemptInput): Promise<AutomationStudioGenerateFlowBootstrapAdaptationAnswered> {
  // The library is offered here, once, before anything runs: no part that can be offered leaves `given` as it is (`../../project-parts/known-parts.ts`).
  // A caller's grant and person port, where it brought them (`../caller/applied.ts`); a chat attempt's input is left as it is.
  const input = automationStudioAnswerFirstCallerApplied(await automationStudioAnswerFirstKnownParts(given));
  if (!input.binding?.tools.length) throw flowBootstrapPhaseFailure("pre_provider_validation", undefined, "flow_bootstrap.evidence_runtime_unavailable");
  const held = automationStudioAnswerFirstCarryOnScope.getStore();
  const hold = held && !held.opened && held.projectId === input.projectId && held.flowId === input.flowId ? held : undefined;
  const pressed = automationStudioAnswerFirstRunAgainScope.getStore();
  const again = !hold && pressed && !pressed.opened && pressed.projectId === input.projectId && pressed.flowId === input.flowId ? pressed : undefined;
  const attemptId = hold?.attemptId ?? again?.attemptId ?? `attempt.${randomUUID()}`;
  const live = automationStudioAnswerFirstLiveAttemptsOf(input.owner);
  live.claim(attemptId);
  try {
    const run = await opened(input, attemptId, hold, again);
    // Who this attempt is, for its recording should it throw (`../../flow-recordings/attempt.ts`), and its run open to a person's take over (`../run-control/`).
    input.recording?.identify(() => ({ attemptId: run.attemptId, path: run.path, status: "working" }));
    const closeControl = automationStudioAnswerFirstOpenRunControl(run);
    try {
      return await worked(run, hold);
    } finally {
      closeControl();
    }
  } finally {
    live.release(attemptId);
  }
}

/** The attempt once opened, stopped for a closing service however far it got (header). */
async function worked(run: AutomationStudioAnswerFirstAttemptRun, hold: AutomationStudioAnswerFirstCarryOnHold | undefined): Promise<AutomationStudioGenerateFlowBootstrapAdaptationAnswered> {
  try {
    return await workedOn(run, hold);
  } catch (error) {
    if (run.input.closing?.aborted === true) return await stoppedForClose(run);
    // Once it is open, what breaks it is never one of the build's checks from before anything was done (`../setup/`): a throw nothing names is named as one from after.
    throw automationStudioFlowBootstrapGenerationCatch(error, "provider_request", undefined, "flow_bootstrap.provider_request_failed", run.input.creation.purse.chargedReceipt().calls);
  }
}

/**
 * Where a closing service stops it (header): every act record write asked so far is waited for, and its row is kept as
 * it stands, unended, so the next Core reads it as cut off. A write that fails costs that record, as a crash would; the
 * act was on the record as may have landed before it was sent. Its caller is answered with the attempt as every reader
 * will see it from now on, waiting to be carried on (`../interrupted/interrupted-view.ts`): a FluxNode run then waits
 * for a person with its resume handle, as one Core restarted under does, and never reads as failed.
 */
async function stoppedForClose(run: AutomationStudioAnswerFirstAttemptRun): Promise<AutomationStudioGenerateFlowBootstrapAdaptationAnswered> {
  const { input } = run;
  await automationStudioAnswerFirstBestEffort(() => run.record.flushed());
  await automationStudioAnswerFirstBestEffort(() => automationStudioAnswerFirstKeep(run));
  const kept = { attempt: automationStudioAnswerFirstAttemptAs(run, { status: "working" }), result: automationStudioAnswerFirstResultAs(run, run.result.rows()), tried: automationStudioAnswerFirstTriedAsContract(run.tried.data()) };
  const { attempt, result } = automationStudioAnswerFirstInterruptedView(kept) ?? kept;
  const said = automationStudioTaskAttemptStoppedWords(input.closing?.reason);
  automationStudioAnswerFirstSay(said.title, said.text);
  const answer: AutomationStudioGenerateFlowBootstrapAdaptationAnswered = {
    projectId: input.projectId, flowId: input.flowId, status: "answered", sourceInstructionIds: [...input.instructionIds], baseDependencyDigest: input.baseDependencyDigest,
    baseSettingsRevision: input.baseSettingsRevision, accounting: automationStudioAnswerFirstAccounting(run), attempt, ...(result ? { result } : {})
  };
  automationStudioAnswerFirstHoldAnswer(input.request, answer);
  if (run.prediction) {
    await automationStudioAnswerFirstBestEffort(() => run.prediction!.flush());
    attachPredictionSummary(input.owner, run.attemptId, answer, run.prediction.getSummary());
  }
  return answer;
}

/** Throws where the service is closing, before anything that would write an ending (header). */
function stopIfClosing(run: AutomationStudioAnswerFirstAttemptRun): void {
  if (run.input.closing?.aborted === true) throw run.input.closing.reason;
}

/** The attempt once opened: its rounds, the offline engine after the draft, its ending, and the run failing after it where the engine could not run. */
async function workedOn(run: AutomationStudioAnswerFirstAttemptRun, hold: AutomationStudioAnswerFirstCarryOnHold | undefined): Promise<AutomationStudioGenerateFlowBootstrapAdaptationAnswered> {
  const { input } = run;
  // The judge's call is kept back only where a judge can be asked: money kept back for one that never runs refuses decisions the purse could pay for.
  if (!automationStudioAnswerFirstEndsWithoutModel(input.caller)) automationStudioAnswerFirstKeepBackJudge(input.creation.purse);
  // On the row before anything is sent, so the first round shows as working and a Core that dies in it leaves something to read as cut off. A carry-on's press has already written its own.
  if (!hold) await automationStudioAnswerFirstKeep(run);
  // Whoever started it may note it now: a Core that dies from here leaves it to carry on (`../interrupted/opened-attempt.ts`).
  AutomationStudioAnswerFirstOpenedAttempt.kept(run.attemptId);
  // The common path's purse is opened as a repair's, whose part it would write: this is an attempt's creation.
  const { ending, explored } = await automationStudioLlmStepLogScope.within({ part: "creation" }, () => stagedUntilStopped(run));
  stopIfClosing(run);
  if (ending === "setup_needed") {
    // It tried nothing, so it keeps no recording.
    input.recording?.identify(undefined);
    await endedUntried(run, hold);
    throw run.setupRefusal;
  }
  const offline = await automationStudioLlmStepLogScope.within({ part: "creation" }, () => offlineAfterDraft(run, ending, explored));
  run.simulation = offline.simulation;
  stopIfClosing(run);
  // A result whose Flow then failed its offline check, with nothing left to repair it: the attempt keeps that result and the
  // run fails with the check as its cause once the answer is stored (header), never as a spent purse (t1182 follow-up).
  const proofFailed = offline.failure === undefined && offline.simulation?.verdict === "failed" && !stoppedByStop(run) && (ending === "achieved" || ending === "taken_unverified")
    ? offlineProofFailedWords(offline)
    : undefined;
  // A Stop heard while the offline engine or a repair ran (header).
  const answer = await automationStudioAnswerFirstFinish(run, stoppedByStop(run) ? "stopped_by_person" : ending);
  // How it ended, for its recording should it throw from here. A recording of the Flow's own that the engine refused
  // (`offline.refusedRecording`) is kept as it stood while the attempt ran, a part and never a whole way, because the
  // offline engine cannot run on it (Wave 7); the attempt itself keeps the result it got (t1182 follow-up).
  input.recording?.identify(() => offline.refusedRecording === true ? { ...answer.attempt, status: "working" } : answer.attempt);
  automationStudioAnswerFirstHoldAnswer(input.request, answer);
  // Its answer is stored: the run fails with the cause now (header), as a check after the model's work that failed, with what it spent.
  if (offline.failure !== undefined) throw flowBootstrapPhaseFailure("post_provider_validation", automationStudioAnswerFirstAccounting(run), "flow_bootstrap.offline_engine_failed", new AutomationStudioAnswerFirstOfflineEngineFailed(offline.failure));
  if (proofFailed !== undefined) {
    // Said last, so it is the run's note of why it failed (`../../fluxnode/offline/offline-rows.ts`).
    automationStudioAnswerFirstOfflineActivity({ phase: "ended", scope: "after_draft", note: proofFailed, failed: true, title: "The Flow failed its offline check" });
    throw flowBootstrapPhaseFailure("post_provider_validation", automationStudioAnswerFirstAccounting(run), "flow_bootstrap.offline_engine_failed", new AutomationStudioAnswerFirstOfflineProofFailed(proofFailed));
  }
  return answer;
}

/** What stops a saved Flow's run at its permission question when nobody answered it; never shown. */
const PERMISSION_UNANSWERED = "answer_first.permission_unanswered";

/** Why the run fails when its Flow failed the offline check, in plain words for the person. */
function offlineProofFailedWords(offline: AutomationStudioAnswerFirstOfflineStageResult): string {
  const report = offline.report;
  const kept = report?.recordings.length ?? 0;
  const counted = report === undefined || kept === 0 ? ""
    : kept === 1 ? " on the one recording kept for it"
    : report.failed === kept ? ` on all ${kept} recordings kept for it`
    : ` on ${report.failed} of the ${kept} recordings kept for it`;
  return `The Flow failed its offline check${counted}, and it could not be repaired in this run, so the run failed. The result it found is kept with it, but the Flow cannot be trusted to run on its own until it passes.`;
}

/** A Stop, and not a closing service (header). */
function stoppedByStop(run: AutomationStudioAnswerFirstAttemptRun): boolean {
  return run.input.closing?.aborted !== true && automationStudioAnswerFirstStopped(run);
}

/** The stages below; anything a Stop makes them throw is the Stop's ending (header). */
async function stagedUntilStopped(run: AutomationStudioAnswerFirstAttemptRun): Promise<Staged> {
  const began = { exploring: false };
  try {
    return await stagedThenRounds(run, began);
  } catch (error) {
    if (!stoppedByStop(run)) throw error;
    return { ending: "stopped_by_person", explored: began.exploring };
  }
}

type Staged = { ending: AutomationStudioAnswerFirstRoundsEnding | "setup_needed"; explored: boolean };

/**
 * The task's one permission question, the saved Flow's run where there is one, then the rounds if that did not end it;
 * `explored` when the rounds ran. A question nobody answered is never a yes, and no reason to fail (t1131 finding 16):
 * nothing acts, and the attempt ends waiting for the person. Carried on before it did anything (`../carry-on/not-begun.ts`), it asks again.
 */
async function stagedThenRounds(run: AutomationStudioAnswerFirstAttemptRun, began: { exploring: boolean }): Promise<Staged> {
  const { input } = run;
  let started = false;
  let unanswered = false;
  const start = async (classes: readonly string[] = []): Promise<void> => {
    if (started) return;
    started = true;
    const asked = await automationStudioAnswerFirstPermissionAtStart({ owner: input.owner, stores: input.stores, projectId: input.projectId, flowId: input.flowId, instructionText: input.instructionText, taskActs: [...(input.taskActs ?? []), ...classes], permissions: run.permissions, carriedOn: run.prior !== undefined && !automationStudioAnswerFirstNotBegun(run.prior) });
    run.permissions.closeAsking();
    run.declined = asked.declined;
    unanswered = asked.outcome === "unanswered" && input.cancellation.signal()?.aborted !== true;
    if (unanswered) throw new Error(PERMISSION_UNANSWERED);
  };
  // With no client to act through, nothing is asked of anyone and nothing runs: the attempt waits for the person to connect one (`../client-wait/`).
  if (input.cancellation.signal()?.aborted !== true && automationStudioAnswerFirstWaitsAtStart(run, run.prior === undefined || automationStudioAnswerFirstNotBegun(run.prior))) return { ending: "waiting_for_client", explored: false };
  // A saved Flow contributes its actual assembled declarations to the same question, before any
  // witness look or engine step. A rejected assembly still starts before the exploration rounds.
  const ended = await automationStudioAnswerFirstFlowStage(run, start);
  try {
    await start();
  } catch (error) {
    if (!unanswered) throw error;
  }
  if (unanswered) {
    // The Flow was not run: its start stopped at the question.
    run.flowRun = undefined;
    return { ending: "waiting_for_permission", explored: false };
  }
  if (ended !== undefined) return { ending: ended, explored: false };
  began.exploring = true;
  return { ending: await automationStudioAnswerFirstRounds(run, automationStudioAnswerFirstRoundNote(run, undefined)), explored: true };
}

/** The offline engine after the draft, over this attempt (header; `../offline-engine/after-draft.ts`). A repair turn is the rounds again, told what failed. */
async function offlineAfterDraft(run: AutomationStudioAnswerFirstAttemptRun, ending: AutomationStudioAnswerFirstRoundsEnding, explored: boolean): Promise<AutomationStudioAnswerFirstOfflineStageResult> {
  const { input } = run;
  const purse = input.creation.purse;
  return await automationStudioAnswerFirstOfflineAfterDraft({
    offline: input.offline, explored, ending,
    stopped: () => stoppedByStop(run),
    declined: () => automationStudioAnswerFirstDeclinedWords(run.declined ?? []),
    purseOut: () => purse.refusal !== undefined || run.completion.state.purseRefused === true || purse.leftUsd() <= 0,
    check: (started) => {
      automationStudioAnswerFirstStandInOf(run);
      return automationStudioAnswerFirstOfflineCheck(run, input.offline!, { confirmed: ending === "achieved", started });
    },
    // A turn that ended on what would end the next one the same way has said so (`./rounds.ts`).
    repair: async (note) => {
      if (run.repairEnded) return { unchangedStop: true };
      const draftBefore = automationStudioFlowDraftFlowSignature(run.steps);
      run.offlineFailedDraft = {
        signature: draftBefore,
        failingSummary: offlineFailureSummary(note),
        failures: offlineFailureDetails(note),
        said: offlineFailureSaid(note)
      };
      try {
        run.result.clearRowHandles?.();
        const ending = await automationStudioAnswerFirstRounds(run, automationStudioAnswerFirstRoundNote(run, note));
        // A recording replaced in the turn, or a passing check of the turn's own, clears what failed (`../offline-engine/tool-call.ts`):
        // what the check runs on changed, so it runs again even where the draft did not (t1182 follow-up: falling back to the
        // draft before the turn stopped a repair whose replace was its whole fix, on the verdict from before it).
        const failedDraft = run.offlineFailedDraft;
        if (failedDraft !== undefined && automationStudioFlowDraftFlowSignature(run.steps) === failedDraft.signature) {
          run.repairEnded = true;
          return { unchangedStop: true };
        }
        return ending;
      } finally {
        run.offlineFailedDraft = undefined;
      }
    },
    // The Flow as it would run, and nothing a round leaves beside it: every round's opening look is a step of the draft that is no part
    // of the Flow, so a key over them all was never the same twice and the same repair was never seen to repeat (t1131 finding 5).
    draftKey: () => createHash("sha256").update(JSON.stringify([run.steps.filter(automationStudioFlowDraftStepIsProposed).map(asRun), run.resultProcessing ?? null])).digest("hex")
  });
}

/** A step of the Flow as it would run: not when it was made, nor how running it came out. */
function asRun(step: AutomationStudioFlowDraftStep): Partial<AutomationStudioFlowDraftStep> {
  const { position: _position, iteration: _iteration, callId: _callId, resultCode: _resultCode, effectApplied: _effectApplied, stateBefore: _before, stateAfter: _after, replayed: _replayed, rerunPlace: _rerun, priorExecution: _prior, checkedCandidate: _checked, ...made } = step;
  return made;
}

function offlineFailureDetails(note: JsonObject): JsonObject[] {
  const check = note.offlineCheck as JsonObject | undefined;
  if (Array.isArray(check?.failingSteps)) {
    return check.failingSteps.filter((item): item is JsonObject => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  }
  const result = check?.result as JsonObject | undefined;
  const recordings = Array.isArray(result?.recordings) ? result.recordings : [];
  const details: JsonObject[] = [];
  for (const rec of recordings) {
    if (!rec || typeof rec !== "object" || Array.isArray(rec)) continue;
    const steps = Array.isArray((rec as JsonObject).steps) ? ((rec as JsonObject).steps as JsonObject[]) : [];
    for (const step of steps) {
      if (step?.status !== "failed") continue;
      details.push({
        ...(typeof step.step === "number" ? { step: step.step } : {}),
        ...(typeof step.label === "string" && step.label ? { label: step.label } : {}),
        ...(typeof step.actionId === "string" && step.actionId ? { actionId: step.actionId } : {}),
        ...(typeof step.target === "string" && step.target ? { target: step.target } : {}),
        ...(typeof step.code === "string" && step.code ? { code: step.code } : {}),
        ...(typeof step.why === "string" && step.why ? { why: step.why } : {})
      });
    }
  }
  return details;
}

function offlineFailureSaid(note: JsonObject): string | undefined {
  const check = note.offlineCheck as JsonObject | undefined;
  return typeof check?.said === "string" && check.said ? check.said : undefined;
}

function offlineFailureSummary(note: JsonObject): string {
  const details = offlineFailureDetails(note);
  const parts: string[] = [];
  for (const step of details) {
    const num = typeof step.step === "number" ? `step ${step.step}` : "a step";
    const label = typeof step.label === "string" && step.label ? ` (${step.label})` : typeof step.actionId === "string" && step.actionId ? ` (${step.actionId})` : "";
    const target = typeof step.target === "string" && step.target && !label.includes(step.target) ? ` [${step.target}]` : "";
    const code = typeof step.code === "string" && step.code ? `: ${step.code}` : "";
    const text = `${num}${label}${target}${code}`;
    if (!parts.includes(text)) parts.push(text);
  }
  return parts.length > 0 ? parts.join(", ") : "a failing step";
}

/** Nothing was tried, so nothing is kept of it but the session it opened, which says so. A session not written costs that record, and the person is still told what to do. A carry-on tried nothing either: its press hands the row back as it was (`../carry-on/carry-on.ts`). */
async function endedUntried(run: AutomationStudioAnswerFirstAttemptRun, hold: AutomationStudioAnswerFirstCarryOnHold | undefined): Promise<void> {
  if (hold) hold.opened = false;
  else {
    await automationStudioAnswerFirstBestEffort(() => run.memory.update(run.input.projectId, run.taskId, (current) => ({ ...current, attempts: current.attempts.filter((each) => each.attemptId !== run.attemptId) })));
    // The row written at the opening: nothing was tried, so it must not outlive this as an attempt that was cut off.
    await automationStudioAnswerFirstBestEffort(() => run.store.remove(run.input.projectId, run.input.flowId, run.attemptId));
  }
  try {
    await run.session.end("cancelled");
  } catch {
    automationStudioAnswerFirstSay("Part of the record was not written", "Nothing was done, but part of what goes with that could not be written down.");
  }
}

async function opened(input: AutomationStudioAnswerFirstAttemptInput, attemptId: string, hold: AutomationStudioAnswerFirstCarryOnHold | undefined, again: AutomationStudioAnswerFirstRunAgainHold | undefined): Promise<AutomationStudioAnswerFirstAttemptRun> {
  const { projectId, flowId, stores, cancellation } = input;
  if (hold) hold.opened = true;
  if (again) again.opened = true;
  const runId = `explore.${randomUUID()}`;
  const store = automationStudioAnswerFirstAttemptStoreOf(input.owner, stores);
  const acts = automationStudioAnswerFirstRunActStoreOf(input.owner, stores);
  const carried = hold ? automationStudioAnswerFirstCarriedOpening(hold) : undefined;
  const opening = hold && carried
    ? { taskId: hold.taskId, memory: automationStudioAnswerFirstTaskMemoryOf(input.owner, stores), route: carried.route, ordinal: carried.ordinal, steps: carried.steps, seed: hold.acts, seedFrom: attemptId, actsHeldHere: true, startedFrom: carried.startedFrom, setAside: hold.kept?.acts?.attemptId === attemptId ? hold.kept.acts.earlier : undefined, humanness: hold.kept?.humanness, processing: carried.processing ?? hold.kept?.processing }
    : await automationStudioAnswerFirstOpening(input, { store: automationStudioAnswerFirstAttemptsRead(input.owner, stores), acts }, again);
  // The instruction is the person's: Core refuses to save or count one written from a command's argument (`../../flow-bootstrap-commands/save-goal.ts`, `../../instruction-led/task.ts`).
  const asked = automationStudioAnswerFirstAskedRepeats(input.instructionText);
  // The same answer as the loop's `askedRepeats` (`./round.ts`), so the record and the detector agree on how many of one act the person asked for.
  // Each write to the Flow's store, then the task's memory; after an achieved ending, each carries the done mark (`../run-acts/act-writes.ts`, t1124).
  // None lands once the service is closed (header).
  const actWrites = automationStudioAnswerFirstActWrites({ acts, memory: opening.memory, projectId, flowId, taskId: opening.taskId, attemptId, scope: input.caller?.actScope, setAside: opening.setAside, closed: () => automationStudioTaskAttemptsHeldOf(input.owner).closed });
  const { persist } = actWrites;
  const record = new AutomationStudioAttemptActRecord({ ...(opening.seed ? { seed: opening.seed } : {}), persist, asked: () => asked(run.claim), ...(input.binding?.actTargets ? { targets: input.binding.actTargets({ projectId, flowId }) } : {}) });
  input.partActs?.use(record);
  const tried = automationStudioLlmLoopAttemptRecord(carried?.tried);
  const session = await automationStudioAnswerFirstSession({ openSession: stores.openSession, writeSession: stores.writeSession, runId, attemptId, ...(carried ? { processingReferenceTimeMs: carried.processingReferenceTimeMs ?? null } : {}) });
  let sessionEnded = false;
  const ending = {
    ...session,
    end: async (status: Parameters<typeof session.end>[0]) => {
      await session.end(status);
      sessionEnded = true;
    }
  };
  const datasets = stores.datasets;
  const sink = automationStudioAnswerFirstRowSink({
    runId,
    datasetCaptureReader: datasets.datasetCaptureReader(projectId),
    signal: cancellation.signal(),
    readRowsKey: input.binding?.readRowsKey,
    // The columns the person named are the result's, and no others (`../rows/row-sink.ts`, run-mwb2kkv5-1baeee11).
    instructionText: input.instructionText,
    // A host with no project store has nowhere to put rows: the sink's own account is all there is, and a read-back answers from it.
    onRecordBatch: datasets.available ? datasets.recordBatchHandler(projectId, runId) : async () => ({}) as unknown as AutomationStudioRunDatasetSummary,
    // A publication of the answer starts its dataset over (`../rows/row-sink.ts`): a pass of its own for each.
    startOver: datasets.available ? (batch) => datasets.restartedPass(projectId, runId).onRecordBatch(batch) : async () => ({}) as unknown as AutomationStudioRunDatasetSummary,
    // A publication a later one superseded leaves the run, which then lists one result beside its capture datasets (`../rows/row-sink.ts`).
    ...(datasets.available ? { retire: (datasetId: string) => datasets.deleteRunDatasets({ projectId, runId, datasetId }) } : {}),
    reader: {
      listDatasets: () => datasets.listRunDatasetsForVerification({ projectId, runId }),
      getPage: ({ datasetId, limit, cursor, retained }) => datasets.getRunDatasetPage({ projectId, runId, datasetId, limit, ...(cursor === undefined ? {} : { cursor }) }, retained === undefined ? {} : { retained }),
      process: async () => { if (sessionEnded) await datasets.processEndedRunDatasets({ projectId, runId }); }
    }
  });
  // The attempt's one result: which of the rows the sink stores are the answer (header).
  if (carried?.publications?.complete === false) sink.publicationsUnavailable();
  const result = automationStudioAnswerFirstResultFeed({ instructionText: input.instructionText, readRowsKey: input.binding?.readRowsKey, processing: opening.processing, processingReferenceTimeMs: session.processingReferenceTimeMs, requiresDataOutput: input.caller?.requiresDataOutput, inputs: input.caller?.inputs, publicationTrackingComplete: sink.publicationState().complete, sourceRecorded: (refs, call) => journal.sourceRecorded(trail, refs, call) });
  const look = automationStudioEndViewLook({ tools: input.harnessOptions.tools, viewKeys: input.harnessOptions.observedStateKeys });
  let looks = 0;
  // Every call to the target, waited for only until the service closes (header; `../attempt-in-flight/until-closing.ts`).
  const toTarget = automationStudioTaskAttemptUntilClosing(input.closing, (call: Parameters<AutomationStudioAnswerFirstAttemptRun["options"]["executeTool"]>[0]) => run.options.executeTool(call));
  // Through the domain alone: a look is no call of the task's, and it reaches none of its records.
  const lookNow = async (): Promise<AutomationStudioResultEndView | undefined> => look?.({ callId: `core.attempt_look.${(looks += 1)}`, executeTool: toTarget });
  // Carried acts come with the before reading taken ahead of them, held in memory and never beside the Flow (`../witnesses/before-readings.ts`).
  const befores = automationStudioAnswerFirstBeforeReadingsOf(input.owner);
  const earlier = automationStudioAnswerFirstEarlierBefore(befores, { acts: opening.seed !== undefined, from: opening.seedFrom, sameAttempt: hold !== undefined });
  // What the model's own looks found after the first lasting act: the chain hands each new one on, the check bounds, screens and judges it (`./call-chain.ts`).
  const looked: { where: string; found: string; callId?: string }[] = [];
  // Everything the attempt did, for its judge: every call the chain sent to the domain with its answer (`./call-chain.ts`), and every step
  // a saved Flow's run made (`./flow-stage.ts`), held across a resume so a carried-on attempt's judge still sees all of it (`../trail/`, t963).
  const journal = automationStudioAnswerFirstTrailsOf(input.owner);
  const trail = journal.of(attemptId, { carriedOn: hold !== undefined, askedAgain: again !== undefined, ...(carried && Object.hasOwn(carried, "judgeEvidence") ? { judgeEvidence: carried.judgeEvidence ?? null } : {}), ...(carried && Object.hasOwn(carried, "judgeEvidenceIssue") ? { judgeEvidenceIssue: carried.judgeEvidenceIssue ?? null } : {}) });
  const restoredWitnesses = journal.witnesses(trail, {});
  const witnesses = automationStudioAnswerFirstWitnesses({ read: async () => (await lookNow())?.view as JsonObject | undefined, earlier: restoredWitnesses.before === undefined ? earlier : { before: restoredWitnesses.before }, earlierActions: trail.flatMap((step) => step.judgeAct === undefined ? [] : [step.judgeAct]), ...(restoredWitnesses.association === undefined ? {} : { earlierAssociation: restoredWitnesses.association }), keep: (before) => befores.keep(attemptId, before) });
  // Carried acts come with the trail entries they landed with, held in memory as the before reading is, and shown to this attempt's judge ahead of its own trail
  // (`../witnesses/carried-evidence.ts`, t1075). What this attempt hands a later one is read when that one opens: what it was handed, and what its own acts landed with.
  const evidence = automationStudioAnswerFirstCarriedEvidenceOf(input.owner);
  const carriedEvidence = opening.seed !== undefined && opening.seedFrom !== undefined ? evidence.get(opening.seedFrom) : undefined;
  evidence.hold(attemptId, () => new Map([...(carriedEvidence ?? []), ...automationStudioAnswerFirstActEvidence({ trail, actOfCall: (callId) => record.calls.actOf(callId), own: new Set(record.data().acts.filter((act) => act.carried !== true).map((act) => act.id)) })]));
  const carriedTrail = () => automationStudioAnswerFirstCarriedTrail(record.data().acts.filter((act) => act.carried === true).map((act) => act.id), carriedEvidence);
  const judgeEvidence = { ...journal.capability(trail, input.binding), projectJudgeEvidence: input.binding?.projectJudgeEvidence, deniedEvidenceKeys: input.binding?.deniedEvidenceKeys };
  const completion = automationStudioAnswerFirstCompletionCheck({
    instructions: input.instructionText,
    rows: async () => result.rows(),
    emptyResult: () => result.emptyRefusal(),
    processingReadiness: async () => {
      const readiness = result.readiness();
      if (readiness.state === "missing-evidence") {
        try { await sink.withhold(); }
        catch { return { state: "missing-evidence", code: "answer_first.publication_retirement_pending", reason: "The previous answer could not yet be retired. Repair the result storage and retry; stale rows cannot confirm this task." }; }
      }
      return readiness;
    },
    readsRan: () => {
      if (sink.readsAnswered() > 0 || result.collected() !== undefined || result.readPages().length > 0) return true;
      const ev = result.evidence();
      if (ev.pages.length > 0 || ev.working.length > 0 || ev.looks.length > 0) return true;
      return [...carriedTrail(), ...trail].some((step) => step.judgeEvidence?.role === "data");
    },
    acceptActionOnly: () => {
      result.acceptActionOnly();
    },
    acts: () => record.acts(),
    endView: async () => (await automationStudioAnswerFirstEndViewRead(async () => {
      const read = await witnesses.atEnd(true);
      return read.kind === "read" ? { view: read.reading } : undefined;
    })).view,
    witnesses: () => journal.witnesses(trail, witnesses.readings()),
    looked: () => looked,
    trail: () => [...carriedTrail(), ...trail],
    readPages: () => result.readPages(),
    resultEvidence: () => result.evidence(),
    askedAgain: again !== undefined || carried?.askedAgain === true,
    // A completion is compared with the last refused one by what the judge is shown of it, never by the page's raw reading (`../completion/deciding-digest.ts`, t1036 D14).
    shown: automationStudioAnswerFirstShownSummary({ deniedEvidenceKeys: input.binding?.deniedEvidenceKeys, ...journal.capability(trail, input.binding), projectJudgeEvidence: input.binding?.projectJudgeEvidence }),
    purse: input.creation.purse,
    say: automationStudioAnswerFirstSay,
    ...(carried?.result ? { seed: { timesChecked: carried.result.timesChecked } } : {}),
    // A caller's own check and judge mode (`../completion/check.ts`); a chat attempt has the judge alone.
    ...(input.caller ? { confirm: { judge: input.caller.judge ?? "auto", check: input.caller.check } } : {}),
    // A replay of the saved Flow that ran exactly as its judged whole run is accepted on its record; any deviation is judged (`../completion/replay-stands.ts`).
    // One carried on before it had begun runs its Flow as a new attempt does (`./flow-stage.ts`), so it is a replay as any is.
    replay: () => automationStudioAnswerFirstReplayOf(automationStudioAnswerFirstNotBegun(run.prior) ? { ...run, prior: undefined } : run),
    judge: (summary) => automationStudioFlowLessJudge({
      personHeldMs: () => run.waitedMs,
      summary, provider: input.provider.provider, projectId, flowId, runId, deniedEvidenceKeys: input.binding?.deniedEvidenceKeys,
      ...journal.capability(trail, input.binding), projectJudgeEvidence: input.binding?.projectJudgeEvidence,
      // Once the decider has decided, the judge continues its cached conversation on its current model; a saved Flow's replay judged before any decision has a judge of its own (t965).
      ...(run.decidedAt !== undefined ? { continuesDecider: true } : {}),
      ...(input.provider.timeoutMs !== undefined ? { timeoutMs: input.provider.timeoutMs } : {}),
      // The judge's request is built to the attempt model's window, as every round's is; a routed judge model's own window still wins (`runtime/llm/harness/served-limits.ts`).
      ...(input.provider.tokenLimits ? { tokenLimits: input.provider.tokenLimits } : {}),
      ...(cancellation.signal() ? { signal: cancellation.signal() } : {}),
      run: async (request) => {
        // The judge is a model call too, and what it is shown of the target could not be read: with no client connected the attempt waits (`../client-wait/`).
        if (run.clientNeeded && automationStudioAnswerFirstClientMissing(run)) throw new AutomationStudioAnswerFirstClientLeft();
        const judged = await input.runHarness(request);
        run.usage.estimatedInputTokens += judged.request.estimatedInputTokens;
        run.usage.inputTokens += judged.usage?.inputTokens ?? 0;
        run.usage.outputTokens += judged.usage?.outputTokens ?? 0;
        run.usage.totalTokens += judged.usage?.totalTokens ?? 0;
        return judged;
      }
    })
  });
  const describe = input.binding?.describeCall?.bind(input.binding);
  // A caller's scope, held before anything in the chain (`../caller/scope-gate.ts`); with none, the chain as it was.
  const chain = automationStudioAnswerFirstScopeGate(input.caller?.scope, automationStudioAnswerFirstCallChain({
    // An act its client went away in may have landed (`../client-wait/left-answer.ts`).
    domain: automationStudioAnswerFirstLeftAnswers(() => run, toTarget),
    record, sink, witnesses, result,
    readRowsKey: input.binding?.readRowsKey,
    judgeEvidence,
    describe: describe ? (call) => describe({ projectId, flowId, ...call }) : undefined,
    ...(input.binding?.admitsActsAtSend ? { admitsAtSend: input.binding.admitsActsAtSend.bind(input.binding) } : {}),
    stepped: () => { run.liveSteps += 1; },
    answered: () => { run.arrived = true; },
    looked: (look) => { looked.push(look); },
    trailed: async (step) => {
      trail.push(step);
      const checkpoint = journal.checkpoint(trail, witnesses.readings(), { ...judgeEvidence, resultEvidence: result.sourceProof() });
      if (checkpoint !== undefined) {
        try { journal.recovered(trail, await store.saveJudgeEvidence(projectId, flowId, attemptId, checkpoint, { sourceOwner: journal.sourceOwner(trail) })); }
        catch { automationStudioAnswerFirstSay("Part of the record was not written", "The call's semantic evidence could not be saved for a restart. Its actual outcome remains in this attempt; I will try saving its record again."); }
      }
    }
  }));
  const ground = input.permissionGround;
  const permissions = automationStudioFlowBootstrapActionPermissions({
    // The chat's ground is in it: every answer the person gives, and any class a run meets unforeseen, kept in the chat (`../chat-permission/`).
    ...ground,
    ask: ground.ask ? {
      ...ground.ask,
      // A closing service ends the wait as a Stop does (header).
      ...(cancellation.signal() ? { signal: cancellation.signal() } : {}),
      // Any wait at all makes the gate wait; the port takes the clock off it (`../person-waits/person-wait.ts`).
      timeoutMs: AUTOMATION_STUDIO_PERMISSION_ASK_TIMEOUT_MS,
      port: automationStudioAnswerFirstUnboundedPort(ground.ask.port, (state, waited) => {
        run.waitingFor = state === "started" ? "permission" : undefined;
        run.waitedMs += waited;
        void automationStudioAnswerFirstKeep(run);
      })
    } : undefined,
    // Held before each call while a person holds the attempt (`../run-control/hold-gate.ts`).
    executeTool: cancellation.tool(automationStudioAnswerFirstRunControlGate(() => run, chain))
  });
  // A carried-on attempt that has been on the site goes on from the page as it stands, and only one that never got there goes to the start location.
  const arrived = (carried?.prior.liveSteps ?? 0) > 0;
  const ports = automationStudioAnswerFirstAttemptPorts(input.owner);
  const predictionMode = input.caller?.prediction ?? "off";
  const predictionPolicy = input.caller?.predictionPolicy
    ? (Object.fromEntries(Object.entries(input.caller.predictionPolicy).filter(([, value]) => value !== undefined)) as Partial<import("../../../../../runtime/next-action-prediction/index.ts").PredictionPolicyConfig>)
    : undefined;
  const prediction = predictionMode !== "off" && input.binding
    ? createNextActionPredictionController({
        mode: predictionMode,
        ...(predictionPolicy !== undefined && Object.keys(predictionPolicy).length > 0 ? { policy: predictionPolicy } : {}),
        store: nextActionPredictionStoreOf(input.owner, {
          paths: input.stores.paths,
          ensureProjectStructure: (id) => input.stores.projects.ensureProjectStructure(id)
        }),
        environmentId: input.binding.domainId,
        taskId: opening.taskId,
        projectId,
        ...(input.binding.preparePrediction
          ? { emitPrepareHint: (hint) => input.binding!.preparePrediction!(hint) }
          : {})
      })
    : undefined;
  const run: AutomationStudioAnswerFirstAttemptRun = {
    input, ports, pacing: new AutomationStudioLlmModelPacing({ sleep: (ms, signal) => ports.sleep(ms, signal), signal: cancellation.signal() }), store, memory: opening.memory, clients: automationStudioAnswerFirstClientsOf(input),
    taskId: opening.taskId, route: opening.route, startedFrom: opening.startedFrom, startedWith: carried?.startedWith ?? opening.steps, path: carried?.path ?? "explore", decidedAfterRun: carried?.decidedAfterRun ?? false, forwardPassed: new Set(), askedAgain: again !== undefined || carried?.askedAgain === true,
    attemptId, ordinal: opening.ordinal, runId, startedAtMs: carried?.startedAtMs ?? session.startedAt, segmentStartedAtMs: session.startedAt, ...(session.processingReferenceTimeMs === null ? {} : { processingReferenceTimeMs: session.processingReferenceTimeMs }), ...(carried ? { prior: carried.prior } : {}),
    record, actWrites, tried, asked, sink, result, session: ending, witnesses, completion, trail, permissions, options: arrived ? input.continuingOptions() : input.harnessOptions,
    steps: [...opening.steps], usage: { estimatedInputTokens: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    liveSteps: carried?.prior.liveSteps ?? 0, arrived, loopsCaught: carried?.loopsCaught ?? automationStudioTaskAttemptNoLoopsCaught(), backoffs: 0, waitedMs: 0, askPerson: false,
    ...(prediction !== undefined ? { prediction } : {})
  };
  // The Flow holds one record, and from here it reads as this attempt's: without this, one that presses nothing would leave an earlier attempt's acts to be read as its own.
  if (opening.seed || opening.actsHeldHere || again) await automationStudioAnswerFirstBestEffort(() => persist(record.data()));
  if (carried) await carriedOn(run, carried);
  else await automationStudioAnswerFirstRecordOpening(run);
  // A task with no level of its own, on a Flow with none either, starts from the person's starting value (the request's), once.
  // A Flow's level is the task's until someone sets the task's own, so with one nothing is stored; a level the task has, set by
  // the person or taken at an earlier attempt, is never replaced. A write it misses is made by the next attempt.
  const startingValue = input.humanness;
  if (startingValue !== undefined && opening.humanness === undefined) {
    // A Flow that cannot be read has no level to follow, so the starting value is stored as it always was.
    const flow = await automationStudioAnswerFirstBestEffort(() => automationStudioAnswerFirstFlowRunEngineOf(input).parentFlow());
    const flowLevel = flow.ok ? automationStudioFlowHumanness(flow.value.metadata) : undefined;
    if (flowLevel === undefined) {
      await automationStudioAnswerFirstBestEffort(() => opening.memory.update(projectId, opening.taskId, (current) => (current.humanness === undefined ? { ...current, humanness: startingValue } : current)));
    }
  }
  return run;
}

/** What only a carried-on attempt does at its opening: it still has what it said and the rows it found, and its row says so at once. */
async function carriedOn(run: AutomationStudioAnswerFirstAttemptRun, carried: AutomationStudioAnswerFirstCarriedOpening): Promise<void> {
  const { projectId, stores } = run.input;
  const { datasets } = stores;
  const { state } = run.completion;
  state.answerText = carried.result?.answerText?.text;
  state.checkedWhat = carried.result?.checkedWhat;
  const lastRun = carried.runId;
  const shown = carried.result?.rows;
  const knownPublications = new Set(carried.publications?.knownDatasetIds);
  if (shown) knownPublications.add(shown.datasetId);
  const readSources = datasets.readRunDatasetEvidence?.bind(datasets);
  const stored: Parameters<typeof automationStudioAnswerFirstCopyRows>[0]["stored"] = datasets.available && lastRun !== undefined ? {
    runId: lastRun,
    list: () => datasets.listRunDatasetsForVerification({ projectId, runId: lastRun }),
    page: ({ datasetId, limit, cursor }) => datasets.getRunDatasetPage({ projectId, runId: lastRun, datasetId, limit, ...(cursor === undefined ? {} : { cursor }) }, { retained: "collected" })
  } : undefined;
  if (stored && readSources) stored.sources = () => readSources({ projectId, runId: stored.runId });
  const copied = await automationStudioAnswerFirstCopyRows({
    sink: run.sink,
    copied: (receipt) => {
      if (receipt.fromRunId === (lastRun ?? shown?.runId) && knownPublications.has(receipt.fromDatasetId)) run.sink.carried(receipt.datasetId);
    },
    // An automatic task's preview is never an original capture or a retained schema.
    shown: carried.processing !== undefined && carried.processing.task !== null ? undefined : carried.result?.rows,
    stored
  });
  // What it found so far is the answer again, as its output step's page carried from the earlier segment (`../result-feed/feed.ts`).
  // Only successful copy receipts can transfer the earlier segment's exact publication ownership into this run.
  // An earlier segment that published nothing has nothing to restore, and nothing missing: its own reads stand, as a fresh attempt's would.
  const declaration = run.result.processingDeclaration();
  if (declaration !== undefined && declaration.task !== null && publishedSomething(carried)) {
    try {
      const entries = datasets.available && lastRun !== undefined ? await datasets.readRunDatasetEvidence?.({ projectId, runId: lastRun }) : undefined;
      const evidence = carried.resultEvidence ?? (shown && entries ? automationStudioResultEvidenceFromBatches({ datasets: [shown.datasetId], entries }) : undefined);
      const restored = automationStudioAnswerFirstRestoreResult({ evidence, steps: run.steps, batches: entries ?? [], source: (datasetId) => run.sink.summary(datasetId) });
      if (restored.entries.length) run.result.restored(restored.entries, evidence?.sourceReplacements);
      if (!restored.ok) run.result.sourceUnavailable(restored.reason, restored.evidence ?? evidence);
    } catch { run.result.sourceUnavailable("The original contributing read provenance could not be read. Repair its stored reference or collect the full source evidence again; a preview cannot stand in for it."); }
  } else if (shown?.previewRows.length) run.result.carried(run.steps, shown.previewRows, shown.datasetId);
  if (!copied.ok) automationStudioAnswerFirstSay("Part of the record was not written", "I am carrying on, but some of the rows found so far could not be brought along. I will read them again if I need them.");
  automationStudioAnswerFirstSay("Carrying on", "Carrying on from where it got to.");
  await automationStudioAnswerFirstKeep(run);
}

/**
 * Whether the earlier segment published any part of a result: rows shown, a dataset it published, or a contributing page
 * (or a reference to one) in its evidence. A bundle with no pages records only what was looked for, never a result; one
 * whose pages cannot be read counts as published, so its restore names the missing provenance.
 */
function publishedSomething(carried: AutomationStudioAnswerFirstCarriedOpening): boolean {
  if (carried.result?.rows !== undefined || (carried.publications?.knownDatasetIds.length ?? 0) > 0) return true;
  const evidence = carried.resultEvidence;
  if (evidence === undefined) return false;
  return !Array.isArray(evidence.pages) || evidence.pages.length > 0 || (evidence.missingEvidence?.length ?? 0) > 0;
}

/** A look that failed reads as none, and says so to nobody: an unread page proves nothing either way. */
async function automationStudioAnswerFirstEndViewRead(look: () => Promise<AutomationStudioResultEndView | undefined>): Promise<{ view?: AutomationStudioResultEndView; errorName?: string }> {
  try {
    const view = await look();
    return view ? { view } : {};
  } catch (error) {
    return { errorName: error instanceof Error ? error.name : "unknown" };
  }
}
