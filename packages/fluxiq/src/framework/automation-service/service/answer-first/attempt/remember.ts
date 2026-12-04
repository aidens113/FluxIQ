// What a task keeps of an attempt, once the result is safe (design, "Task memory"): the Flow it
// left, the best one kept only if better, what it learned, and where its steps came from.
//
// **Notes.** The model's own from its completion. Where it left none and something failed, Core
// writes one from what it knows: which step, and how the attempt ended. Never a page's words and
// never the judge's, which quote the page.
//
// **The done mark is kept after every write of the act record, never under one (t1124).** The record writes its whole
// self into the task memory on each change, one write at a time, and an achieved ending marks what stood in that same
// slot. The draft's save names acts by their steps after the ending's first flush (`./draft-save.ts`), so a write of the
// record could still be on its way here, and landing after the mark it put back the record without it: a lasting act
// a later run would trust as not done. So the writes are told first (`endedAchieved`, `../run-acts/act-writes.ts`) and each that
// goes out from then on is marked, every write asked before is waited for, one last marked write of the whole record
// goes to the Flow's store and the task's memory, so no copy anywhere says an achieved act was not done, and only then
// is the mark kept here with the rest of what the task keeps.

import type { AutomationStudioTaskResultLabel } from "@fluxiq/contracts/automation";
import { automationStudioAttemptActMarkDoneInAchieved } from "../../../../../runtime/answer-first/act-record/index.ts";
import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstBetterFlow, automationStudioAnswerFirstStepsDigest, type AutomationStudioAnswerFirstSavedFlow, type AutomationStudioAnswerFirstStatedToggle, type AutomationStudioAnswerFirstStepOrigin, type AutomationStudioAnswerFirstTaskNote } from "../task-memory/index.ts";
import { automationStudioAnswerFirstKeepProven } from "../attempt-store/index.ts";
import { automationStudioAnswerFirstKeptCallerOptions } from "../caller/index.ts";
import { automationStudioRouteSignedSteps } from "../../../route-state/index.ts";
import { automationStudioAnswerFirstReadShapeOf, automationStudioAnswerFirstWholeRunYes } from "../completion/index.ts";
import { automationStudioAnswerFirstBestEffort } from "./best-effort.ts";
import { automationStudioAnswerFirstStepsWithResultProcessing } from "../result-processing/index.ts";
import type { AutomationStudioAnswerFirstRoundsEnding } from "./rounds.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";

const JUDGED_NOT_RESULT = "The saved Flow ran to its end, and the check said that was not the result.";
const BUDGET_GONE = "The budget ran out before the result was confirmed.";
const NEEDS_A_PERSON = "It needed a person to clear a check on the page.";
const NEEDS_PERMISSION = "It asked for permission as it started and nobody answered, so it did nothing yet.";

type Ended = { label: AutomationStudioTaskResultLabel; candidateId: string | undefined; stated: readonly AutomationStudioAnswerFirstStatedToggle[]; spend: { calls: number; usd: number }; atMs: number };

/** Scoped completion must commit. Unscoped metadata retains its best-effort write and warning. */
export async function automationStudioAnswerFirstRemember(run: AutomationStudioAnswerFirstAttemptRun, ending: AutomationStudioAnswerFirstRoundsEnding, ended: Ended): Promise<{ ok: boolean }> {
  const { projectId, flowId } = run.input;
  const scope = run.input.caller?.actScope;
  const achieved = ending === "achieved" || ending === "taken_unverified";
  // Said before its earlier writes are waited for, so none that goes out from here on can drop the mark (header).
  if (achieved) run.actWrites.endedAchieved();
  // Then one last write of the whole record, marked, so the Flow's store holds the mark as the task does (header).
  // Sent even where an earlier write failed: it is the whole record, and may put back what that one missed.
  const drained = await drainedRecord(run);
  const written = (achieved ? await markedEverywhere(run) : true) && drained;
  // The result's processing is kept in its output steps, as the saved Flow holds it (`./result-processing.ts`, t970).
  run.steps = automationStudioAnswerFirstStepsWithResultProcessing(run);
  const save = async () => {
    // The Flow is the steps it proposes: a round's opening look, which is no part of it, does not make it another Flow, and an attempt that only looked left none.
    const proposed = run.steps.filter(automationStudioFlowDraftStepIsProposed);
    // Each kept with what this attempt's routing signed for it: the next attempt's routing knows none of its pages (t1062).
    const steps = proposed.length ? automationStudioRouteSignedSteps(run.steps, run.input.routing) : [];
    const stepsDigest = automationStudioAnswerFirstStepsDigest(proposed);
    const next: AutomationStudioAnswerFirstSavedFlow = {
      attemptId: run.attemptId, flowId, ...(ended.candidateId === undefined ? {} : { candidateId: ended.candidateId }),
      steps, stepsDigest, label: ended.label, provenWhole: automationStudioAnswerFirstWholeRunYes(run), savedAtMs: ended.atMs, spend: ended.spend,
      ...(ended.stated.length > 0 ? { stated: [...ended.stated] } : {}),
      // What this attempt read when its result was last checked, for a later replay to be compared with (`../completion/read-shape.ts`).
      ...(run.completion.state.held ? { shape: automationStudioAnswerFirstReadShapeOf(run.completion.state.held.rows) } : {})
    };
    const note = noteOf(run, ending, ended.atMs);
    const row = { attemptId: run.attemptId, flowId, ordinal: run.ordinal, route: run.route.kind, ...(run.askedAgain ? { askedAgain: true as const } : {}), ...(ending === "stopped_by_person" ? { stoppedByPerson: true as const } : {}), ...(run.startedFrom ? { startedFrom: run.startedFrom } : {}), ...(run.input.caller ? { caller: automationStudioAnswerFirstKeptCallerOptions(run.input.caller) } : {}), steps: originsOf(run) };
    const kept = await run.memory.update(projectId, run.taskId, (current) => {
      // A wait for a client decided nothing of the Flow it has run no further: the one the task keeps stays as it is, proof and all (`../client-wait/`).
      const waitsUnchanged = ending === "waiting_for_client" && current.best?.stepsDigest === stepsDigest;
      const best = waitsUnchanged ? current.best : automationStudioAnswerFirstBetterFlow(current.best, next, { flowFailedLive: flowFailedLive(run), wholeRunYes: automationStudioAnswerFirstWholeRunYes(run), keptAssembles: keptAssembles(run, current.best) });
      const known = current.attempts.some((each) => each.attemptId === run.attemptId);
      const scoped = scope !== undefined && current.actsByScope && Object.hasOwn(current.actsByScope, scope) ? current.actsByScope[scope] : undefined;
      return {
        ...current, flowId, ...(best ? { best } : {}), latest: next,
        ...(run.result.processingDeclaration() === undefined ? {} : { processing: run.result.processingDeclaration()! }),
        // An attempt that ended achieved says the task is done: what stood is marked, so the same words again press none of it once more (`runtime/answer-first/act-record/done-in-achieved.ts`).
        ...(achieved && current.acts?.attemptId === run.attemptId ? { acts: { ...current.acts, data: automationStudioAttemptActMarkDoneInAchieved(current.acts.data) } } : {}),
        ...(achieved && scope !== undefined && scoped?.attemptId === run.attemptId ? { actsByScope: { ...current.actsByScope, [scope]: { ...scoped, data: automationStudioAttemptActMarkDoneInAchieved(scoped.data) } } } : {}),
        notes: note ? [...current.notes, note] : current.notes,
        attempts: known ? current.attempts.map((each) => (each.attemptId === run.attemptId ? row : each)) : [...current.attempts, row]
      };
    }, { scoped: scope !== undefined });
    // What the memory decided of the Flow goes on the attempt's row, which is what a person is told it by (`../attempt-store/keep-proven.ts`, t1138).
    return await automationStudioAnswerFirstKeepProven(run.store, { projectId, flowId, attemptId: run.attemptId }, kept);
  };
  if (scope === undefined) {
    const saved = await automationStudioAnswerFirstBestEffort(save);
    return { ok: saved.ok && saved.value.ok && written };
  }
  const rowed = await save();
  return { ok: rowed.ok && written };
}

/** The last write of the whole record, marked, to the Flow's store and the task's memory (header). A failure is said by the ending, as a record write's is. */
async function markedEverywhere(run: AutomationStudioAnswerFirstAttemptRun): Promise<boolean> {
  try {
    await run.actWrites.persist(run.record.data());
    return true;
  } catch {
    return false;
  }
}

/**
 * Every write of the act record asked so far has landed (header). Where one failed, the task holds an older record: the mark
 * is kept on that all the same, and the ending says part of the record was not written.
 */
async function drainedRecord(run: AutomationStudioAnswerFirstAttemptRun): Promise<boolean> {
  try {
    await run.record.flushed();
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the Flow the task keeps assembled when this attempt opened, which its route says: a `use`
 * route is one whose saved steps assembled, a `repair` route one whose did not, and so never ran.
 * Only of the Flow the route was read from: another attempt may have kept a different one since,
 * and of that one this attempt knows nothing (`../task-memory/better-flow.ts` then reads its record).
 */
function keptAssembles(run: AutomationStudioAnswerFirstAttemptRun, kept: AutomationStudioAnswerFirstSavedFlow | undefined): boolean | undefined {
  const route = run.route;
  if (!kept || route.kind === "build" || route.saved.stepsDigest !== kept.stepsDigest) return undefined;
  return route.kind === "use";
}

/** The Flow as it was saved did not do the task on the site as it stands. A person's Stop, a run that never went out, or one its client left, says nothing of the Flow. */
function flowFailedLive(run: AutomationStudioAnswerFirstAttemptRun): boolean {
  if (run.prior?.flowFailedLive) return true;
  const flowRun = run.flowRun;
  if (!flowRun?.wentOut || flowRun.clientLeft || flowRun.outcome.kind !== "ran") return false;
  return !flowRun.outcome.reachedEnd || flowRun.judged === "no";
}

function noteOf(run: AutomationStudioAnswerFirstAttemptRun, ending: AutomationStudioAnswerFirstRoundsEnding, atMs: number): AutomationStudioAnswerFirstTaskNote | undefined {
  const own = run.completion.state.notes;
  if (own) return { attemptId: run.attemptId, atMs, from: "model", ...own };
  const failed = whatFailed(run, ending);
  return failed ? { attemptId: run.attemptId, atMs, from: "core", failed } : undefined;
}

function whatFailed(run: AutomationStudioAnswerFirstAttemptRun, ending: AutomationStudioAnswerFirstRoundsEnding): string | undefined {
  const outcome = run.flowRun?.wentOut && !run.flowRun.clientLeft ? run.flowRun.outcome : undefined;
  const failing = outcome?.kind === "ran" ? outcome.failing : undefined;
  const words = [
    ...(failing ? [`The saved Flow stopped at step ${failing.position}. ${failing.happened}`] : []),
    ...(run.flowRun?.judged === "no" ? [JUDGED_NOT_RESULT] : []),
    ...(ending === "budget_out" ? [BUDGET_GONE] : []),
    // A stuck attempt is steered and never parks (R7, `./rounds.ts`), so only a check a person must clear, or the permission asked for as it started, is a wait that ends a segment.
    ...(ending === "waiting_for_check" ? [NEEDS_A_PERSON] : []),
    ...(ending === "waiting_for_permission" ? [NEEDS_PERMISSION] : [])
  ];
  return words.length ? words.join(" ") : undefined;
}

/** Each step of the Flow the attempt ended with: whether it is one it started with, and what its run did with it. A step changed since never ran as it is now. */
function originsOf(run: AutomationStudioAnswerFirstAttemptRun): AutomationStudioAnswerFirstStepOrigin[] {
  const startedWith = new Set(run.startedWith.map(oneStep));
  const outcome = run.flowRun?.outcome;
  const ran = new Map(outcome?.kind === "ran" ? outcome.steps.map((step) => [step.position, step.ran]) : (run.prior?.origins ?? []).flatMap((origin) => (origin.ran ? [[origin.position, origin.ran] as const] : [])));
  return run.steps.filter(automationStudioFlowDraftStepIsProposed).map((step) => {
    const saved = startedWith.has(oneStep(step));
    const told = saved ? ran.get(step.position) : undefined;
    // A run its client left got no further: the step it was on, and those after it, neither failed nor were passed by.
    const went = run.flowRun?.clientLeft && told !== "passed" && told !== "skipped" ? undefined : told;
    return { position: step.position, ...(step.words?.target ? { label: step.words.target } : {}), from: saved ? "saved" : "worked_out", ...(went ? { ran: went } : {}) };
  });
}

function oneStep(step: AutomationStudioFlowDraftStep): string {
  return automationStudioAnswerFirstStepsDigest([step]);
}
