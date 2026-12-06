// What a run did, by the step of the draft each thing was (feedback's own folding,
// `../../candidate-trial/executed-steps.ts`, so a retry is one step and a pass of a repeat is not).
//
// **From attempt to draft.** An attempt names a node; the node carries its plan key
// (`metadata.bootstrapSymbolicKey`, `runtime/flow-authoring/bootstrap/adaptation.ts`); the assembly
// says which draft step each plan node was written from (`locator.nodes`, `assemble-draft.ts`). A
// join or loop the routing added was written from none, and a step left out of the plan made no
// node, so neither is listed. A step the assembly put back at the front has a new number in its
// list, so it is read by its id and said by the position it holds in the saved draft.
//
// **Only Core's words.** A failure's message, its expected and actual, a trace's message and a
// node's output can all quote the page, so none is read here but to recognise the engine's own
// bounds. `happened` is Core's sentence for a category or a code.
//
// **It always names a failing step.** Whatever stopped the run (a step, the engine's bound, a
// refusal before anything ran) the attempt has somewhere to carry on from.
//
// **A check a person cleared is a step that passed.** Its attempt keeps `failed` and the failure
// the check gave (`engine/automation/person-needed.ts`), and when it is the step's last attempt the run
// went on down its `success` route once the person pressed Continue: a step run again after the check
// has a later attempt of its own, and one held as Outcome uncertain is the failing step
// (`engine/automation/person-cleared.ts`). Read by its status alone it was told to the next round as
// "failed: The page needs a person before the step can go on" (scripted pair
// `run-mwa86qgu-9ded690b`, step 4), which asks a model to do again a step the run already got past.

import type { AutomationStudioFlowArtifact } from "../../../../../flows/authoring/model/index.ts";
import { automationStudioAttemptSettled } from "../../../../../runtime/adaptation/flow-change/index.ts";
import { automationStudioUnresolvedFailedAttempt } from "../../../../../runtime/adaptation/recovery/index.ts";
import type { AutomationStudioFlowBuildPlan, AutomationStudioFlowBootstrapIssueLocator } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioZeroPassLoopBodies } from "../../../../../engine/automation/graph-navigation/index.ts";
import { AUTOMATION_STUDIO_RECORDED_EFFECT_UNSEEN_FAILURE } from "../../../../../engine/automation/node-execution/index.ts";
import { AUTOMATION_STUDIO_STATE_NOT_ARISEN_CODE, type AutomationStudioGraphExecutionTrace, type AutomationStudioNodeAttemptTrace } from "../../../executor/index.ts";
import { automationStudioTrialExecutedSteps, automationStudioTrialFailureHappened } from "../../candidate-trial/index.ts";
import type { AutomationStudioAnswerFirstFlowRunWatch } from "./dispatch-watch.ts";
import type { AutomationStudioAnswerFirstFlowRunOutcome, AutomationStudioAnswerFirstFlowRunSkip, AutomationStudioAnswerFirstFlowRunStep } from "./outcome.ts";

type Ran = Extract<AutomationStudioAnswerFirstFlowRunOutcome, { kind: "ran" }>;
/** `interruption`: the saved step answered something that stood in front of the page, and does none of the person's acts (`AutomationStudioFlowDraftStep.interruption`). */
type Placed = { position: number; label?: string; actionId?: string; target?: string; nodeKey: string; nodeId?: string; interruption?: true };
type Failing = NonNullable<Ran["failing"]>;
type Watch = Pick<AutomationStudioAnswerFirstFlowRunWatch, "order" | "sentCount" | "askedCount" | "succeededCount">;

const SYMBOLIC_KEY = "bootstrapSymbolicKey";
const FOR_EACH = "builtin.control.for-each";
const DEADLINE = /^Flow execution deadline exceeded\.$/u;
/** The engine's two endings at a run's steps (`engine/automation/iteration-allowance.ts`): a caller's own figure, and steps in a row that got nowhere. */
const STEP_BOUND = /^Maximum step count exceeded: \d+\.$|^The run made no progress for \d+ steps in a row, /u;

const SAID = Object.freeze({
  deadline: "The run reached the time this Flow is allowed and stopped here.",
  stepBound: "The run went round without getting anywhere new, so it stopped here.",
  childDeadline: "A Flow this step calls reached the time it is allowed, so the step did not finish.",
  waiting: "This step stopped for a person's answer, and a saved Flow's run asks nobody part way through.",
  unvisited: "The run reached an end with steps it never ran.",
  unmatchedRoute: "The step chose a way on that leads to no other step.",
  alreadyDone: "This was already done earlier in the task, so it was not done again.",
  personCleared: "It met a check only a person can complete; the person completed it, and the run went on from this step.",
  absentNotDone: "Its control was not on the view, so the step was skipped and what it does was not done.",
  absent: "Its control was not on the view, so the step was skipped.",
  interruptionAbsent: "What stood in front of the view when this was saved was not there this time, so there was nothing to answer.",
  notArisen: "The step before it was not done again, so the view this step answers never came, and the run went on past it.",
  inState: "Its control already showed the asked state, so it was not pressed.",
  elsewhere: "The view was already at another step, so the run went on from there.",
  notFinished: "The run did not reach the end of the Flow.",
  notStarted: "The saved Flow could not be started, so nothing was done.",
  emptyRepeat: "The list this step repeats over had nothing left, so the repeat ran no pass and there was nothing to do.",
  lateEffect: "What this step brings was not on the view when the check looked, and was there when the run stopped, so the run went on from the next step."
});

/** Why nothing ran, by the runner's code (`runAutomationStudioDetachedCandidate`). Every other code reads as `notStarted`. */
const REFUSED: Readonly<Record<string, string>> = Object.freeze({
  "candidate.execution_stale": "The Flow changed while this run was going, so it did not go on.",
  "candidate.execution_plan_invalid": "The saved steps do not make a Flow that can run as they stand, so nothing was done.",
  "candidate.execution_plan_rewritten": "The saved steps do not make a Flow that can run as they stand, so nothing was done.",
  "candidate.routing_state_unavailable": "The view could not be read to choose where the Flow starts, so nothing was done.",
  "candidate.execution_no_route": "No part of the Flow fits the view as it stands, so nothing was done.",
  "candidate.execution_error": "The run stopped on a fault inside Core."
});

export type AutomationStudioAnswerFirstFlowRunEnded = {
  reachedEnd: boolean;
  code?: string | undefined;
  trace?: AutomationStudioGraphExecutionTrace | undefined;
  graph?: AutomationStudioFlowArtifact | undefined;
  /** A step raised a question the run's port would not put to anyone (`./person-check-port.ts`): it stopped for an answer, as a run with no port does. */
  askedNobody?: boolean | undefined;
  /** The step whose unseen effect was on the page when the run stopped, and the run went on past it (`./stop-observed.ts`, t1088). */
  resumedPast?: string | undefined;
  /** The page as it was read when the run stopped on an unseen effect that was still not there (`./stop-observed.ts`): `page` is its site, where it has one. */
  pageNow?: { page?: string } | undefined;
};

type Input = {
  buildPlan: AutomationStudioFlowBuildPlan;
  locator: AutomationStudioFlowBootstrapIssueLocator | undefined;
  saved: readonly AutomationStudioFlowDraftStep[];
  ended: AutomationStudioAnswerFirstFlowRunEnded;
  watch?: Watch | undefined;
};

/** The run's outcome, by draft step (header). */
export function automationStudioAnswerFirstFlowRunStepsRan(input: Input): Ran {
  const { ended, watch } = input;
  const placed = placedSteps(input);
  const attempts = automationStudioTrialExecutedSteps(ended.trace?.attempts ?? []);
  const raw = ended.trace?.attempts ?? [];
  const steps = placed.map((place): AutomationStudioAnswerFirstFlowRunStep => ({
    position: place.position,
    ...(place.label ? { label: place.label } : {}),
    ...(place.actionId ? { actionId: place.actionId } : {}),
    ...(place.target ? { target: place.target } : {}),
    ...ranOf(attempts.filter((entry) => entry.attempt.nodeId === place.nodeId).map((entry) => entry.attempt), place, watch),
    ...(ended.resumedPast !== undefined && place.nodeId === ended.resumedPast ? { happened: SAID.lateEffect } : {}),
    ...deviationsOf(raw, place.nodeId)
  }));
  if (ended.reachedEnd) return { kind: "ran", reachedEnd: true, steps: steps.map((step, index) => emptyRepeatBody(step, placed[index]!, input.saved, steps, emptyLoopBodies(ended))) };
  const failing = failingOf(input, placed, steps);
  const marked = steps.map((step) => step.position === failing.position ? { ...step, ran: "failed" as const, happened: failing.happened } : step);
  return { kind: "ran", reachedEnd: false, steps: marked, failing };
}

/**
 * **A repeat over nothing has run (t945).** A step inside a repeat over a list the run read gets no
 * attempt when the list has no row left (the work is already done), and a step with no attempt reads
 * `not_reached`, which a replay takes for a step that failed. It is a pass only on the loop's own
 * evidence: the For Each was reached, answered `done` with a `count` of 0 and never took its body
 * (`emptyLoopBodies`), the step the repeat is over passed, and the run reached the Flow's end. A Flow
 * that skipped its loop while rows remained never reached the For Each, or reached it with rows and took
 * the body, so it keeps `not_reached`, as does a repeat whose list failed or was passed over and any
 * run that stopped short.
 */
function emptyRepeatBody(step: AutomationStudioAnswerFirstFlowRunStep, place: Placed, saved: readonly AutomationStudioFlowDraftStep[], steps: readonly AutomationStudioAnswerFirstFlowRunStep[], emptyBodies: ReadonlySet<string>): AutomationStudioAnswerFirstFlowRunStep {
  if (step.ran !== "not_reached" || place.nodeId === undefined || !emptyBodies.has(place.nodeId)) return step;
  const routing = saved.find((each) => each.position === place.position)?.routing;
  if (routing?.kind !== "repeat" || typeof routing.over !== "string") return step;
  const source = saved.find((each) => each.id === routing.over);
  const read = source === undefined ? undefined : steps.find((each) => each.position === source.position);
  return read?.ran === "passed" ? { ...step, ran: "passed", happened: SAID.emptyRepeat } : step;
}

/** The nodes only the body of a For Each leads to, where that For Each answered `done` on a list of no items (`count` 0) and took no pass. */
function emptyLoopBodies(ended: AutomationStudioAnswerFirstFlowRunEnded): ReadonlySet<string> {
  const attempts = ended.trace?.attempts ?? [];
  if (!ended.graph) return new Set();
  const counted = new Set(attempts.filter((attempt) => attempt.definitionId === FOR_EACH && attempt.route === "done" && attempt.outputs?.count === 0).map((attempt) => attempt.nodeId));
  return new Set(automationStudioZeroPassLoopBodies(ended.graph, attempts.filter((attempt) => attempt.definitionId !== FOR_EACH || counted.has(attempt.nodeId))));
}

/** The steps of the Flow, in draft order, each with its node where the run named a graph. */
function placedSteps(input: Input): Placed[] {
  const nodeIdOf = new Map((input.ended.graph?.nodes ?? []).flatMap((node) => {
    const key = node.metadata?.[SYMBOLIC_KEY];
    return typeof key === "string" ? [[key, node.id] as const] : [];
  }));
  const positionById = new Map(input.saved.flatMap((step) => step.id === undefined ? [] : [[step.id, step.position] as const]));
  const placed: Placed[] = [];
  for (const [subflowIndex, subflow] of input.buildPlan.plan.subflows.entries()) {
    for (const [nodeIndex, node] of subflow.nodes.entries()) {
      const place = input.locator?.nodes[`${subflowIndex}.${nodeIndex}`];
      if (place?.draftStep === undefined) continue;
      const nodeId = nodeIdOf.get(node.key);
      const position = (place.draftStepId !== undefined ? positionById.get(place.draftStepId) : undefined) ?? place.draftStep;
      const step = (place.draftStepId !== undefined ? input.saved.find((each) => each.id === place.draftStepId) : undefined) ?? input.saved.find((each) => each.position === position);
      const target = draftStepTarget(step);
      const label = node.label ?? draftStepLabel(step, target);
      placed.push({
        position,
        nodeKey: node.key,
        ...(label ? { label } : {}),
        ...(step?.actionId ? { actionId: step.actionId } : {}),
        ...(target ? { target } : {}),
        ...(nodeId ? { nodeId } : {}),
        ...(step?.interruption === true && !step.acts?.length ? { interruption: true as const } : {})
      });
    }
  }
  return placed.sort((one, other) => one.position - other.position);
}

function ranOf(attempts: readonly AutomationStudioNodeAttemptTrace[], place: Placed, watch: Watch | undefined): Pick<AutomationStudioAnswerFirstFlowRunStep, "ran" | "happened" | "skipped"> {
  const nodeId = place.nodeId;
  if (!attempts.length) return nodeId && watch && watch.succeededCount(nodeId) > 0 ? { ran: "passed" } : { ran: "not_reached" };
  const last = attempts.at(-1)!;
  if (attempts.every((attempt) => attempt.skipped)) return { ran: "skipped", ...skippedOf(last, place) };
  if (personCleared(last)) return { ran: "passed", happened: SAID.personCleared };
  const settled = automationStudioAttemptSettled(last).status;
  if (settled !== "succeeded") return { ran: "failed", happened: last.failure ? automationStudioTrialFailureHappened(last.failure.category, last.failure.code) : SAID.notFinished };
  // Every call reached the run gate and none got past it.
  if (nodeId && watch && watch.askedCount(nodeId) > 0 && watch.sentCount(nodeId) === 0) return { ran: "skipped", happened: SAID.alreadyDone, skipped: "already_done" };
  return { ran: "passed" };
}

/**
 * What of a step's run makes a replay deviate from its saved Flow, over every attempt of every pass
 * (`../completion/replay-stands.ts`): a check a person cleared, whether or not the step ran again
 * after it, and each attempt a retry asked for.
 */
function deviationsOf(attempts: readonly AutomationStudioNodeAttemptTrace[], nodeId: string | undefined): Pick<AutomationStudioAnswerFirstFlowRunStep, "personCleared" | "personClearances" | "retries"> {
  const own = nodeId === undefined ? [] : attempts.filter((attempt) => attempt.nodeId === nodeId);
  const retries = own.filter((attempt) => attempt.retry !== undefined).length;
  const personClearances: NonNullable<AutomationStudioAnswerFirstFlowRunStep["personClearances"]> = [];
  for (const [index, attempt] of attempts.entries()) {
    if (nodeId === undefined || attempt.nodeId !== nodeId || !personCleared(attempt)) continue;
    const resolution = continuationOf(attempt.personContinuation);
    const next = attempts[index + 1];
    const rerun = resolution.kind === "rerun" && next !== undefined && next.nodeId === attempt.nodeId
      && next.definitionId === attempt.definitionId && next.status === "succeeded" && next.skipped === undefined
      && next.repair === undefined && sameFrame(attempt.framePath, next.framePath);
    personClearances.push({
      attemptId: attempt.attemptId,
      resolution,
      ...(rerun ? { rerunAttemptId: next.attemptId } : {})
    });
  }
  return {
    ...(own.some(personCleared) ? { personCleared: true as const } : {}),
    ...(personClearances.length ? { personClearances } : {}),
    ...(retries > 0 ? { retries } : {})
  };
}

/** Only the engine's closed record travels; old/malformed words and extra saved fields prove nothing. */
function continuationOf(value: AutomationStudioNodeAttemptTrace["personContinuation"]): NonNullable<AutomationStudioAnswerFirstFlowRunStep["personClearances"]>[number]["resolution"] {
  if (value?.kind === "effect_landed" || value?.kind === "outcome_uncertain") return { kind: value.kind };
  if (value?.kind === "rerun" && (value.reason === "unacted" || value.reason === "repeat_cannot_act" || value.reason === "effect_not_landed")) return { kind: "rerun", reason: value.reason };
  if (value?.kind === "unverified" && (value.reason === "no_expected_state" || value.reason === "effect_unknown")) return { kind: "unverified", reason: value.reason };
  return { kind: "unknown" };
}

/** A calling frame is part of a step's identity; another invocation of the same node is no proof of this rerun. */
function sameFrame(one: readonly string[] | undefined, other: readonly string[] | undefined): boolean {
  const left = one ?? [];
  const right = other ?? [];
  return left.length === right.length && left.every((frame, index) => frame === right[index]);
}

/** The person pressed Continue at a check this step met, and the run went on down its `success` route (header). */
function personCleared(attempt: AutomationStudioNodeAttemptTrace): boolean {
  const ask = attempt.ask;
  return attempt.status === "failed" && ask?.personNeeded === true && ask.status === "answered" && ask.route === "success";
}

/**
 * Why a step was passed over, in words and in the closed word a replay is read by. An act the run's
 * own ledger already completed is `already_done`: it once read as "the page was already at another
 * step", which said the run was routed when it was not.
 *
 * **An interruption that is not there is passed over as saved (t897).** The engine says a press it
 * passed over did not do its act whenever the domain's floor says a press commits, which it says of
 * every press (`engine/automation/step-skip/act-not-done.ts`). A saved step that answered what stood
 * in front of the page (a consent wall, a covering prompt) and does none of the person's acts is
 * optional because the layer comes and goes: a site that remembers the answer never shows it again.
 * Its absence is the page the accepted run would have met had it come back, so it is `absent`, never
 * an act not done; read as one, every replay of social-network-feed's Post after the first proven
 * one was judged for `act_not_done` (`run-mwbadi79-d928f922`). A step that does a person's act
 * keeps `absent_not_done`, so a lasting act really left undone still sends the replay to the judge.
 */
function skippedOf(attempt: AutomationStudioNodeAttemptTrace, place: Pick<Placed, "interruption">): { happened: string; skipped: AutomationStudioAnswerFirstFlowRunSkip } {
  const skipped = attempt.skipped;
  if (skipped?.reason === "already_in_state") return { happened: SAID.inState, skipped: "already_in_state" };
  if (skipped?.reason === "already_done") return { happened: SAID.alreadyDone, skipped: "already_done" };
  if (skipped?.reason === "target_absent" && skipped.code === AUTOMATION_STUDIO_STATE_NOT_ARISEN_CODE) return { happened: SAID.notArisen, skipped: "not_arisen" };
  if (skipped?.reason === "target_absent" && place.interruption) return { happened: SAID.interruptionAbsent, skipped: "absent" };
  if (skipped?.reason === "target_absent") return skipped.notDone ? { happened: SAID.absentNotDone, skipped: "absent_not_done" } : { happened: SAID.absent, skipped: "absent" };
  return { happened: SAID.elsewhere, skipped: "routed_elsewhere" };
}

/** Where the run stopped and why, in Core's words (header). */
function failingOf(input: Input, placed: readonly Placed[], steps: readonly AutomationStudioAnswerFirstFlowRunStep[]): Failing {
  const { ended, watch } = input;
  const trace = ended.trace;
  const failed = trace ? automationStudioUnresolvedFailedAttempt(trace.attempts) : undefined;
  const failedPlace = placeAt(placed, failed?.nodeId);
  const bound = trace?.message === undefined ? undefined : DEADLINE.test(trace.message) ? SAID.deadline : STEP_BOUND.test(trace.message) ? SAID.stepBound : undefined;
  const code = failed?.failure?.code ?? trace?.failure?.code ?? ended.code;
  const place = bound
    ? placeAt(placed, trace?.currentNodeId) ?? placeInFlight(placed, watch) ?? failedPlace ?? firstNotReached(placed, steps)
    : failedPlace ?? placeAt(placed, trace?.currentNodeId) ?? placeInFlight(placed, watch) ?? firstNotReached(placed, steps);
  const happened = bound ?? (failed ? attemptSaid(failed) : traceSaid(trace, ended.code, ended.askedNobody === true));
  // A Flow with no written step does not assemble, so `placed` holds at least one.
  const at = place ?? placed[0]!;
  return {
    position: at.position,
    ...(at.label ? { label: at.label } : {}),
    ...(at.actionId ? { actionId: at.actionId } : {}),
    ...(at.target ? { target: at.target } : {}),
    happened,
    ...(code ? { code } : {}),
    ...(ended.pageNow && failed?.failure?.code === AUTOMATION_STUDIO_RECORDED_EFFECT_UNSEEN_FAILURE.code ? { pageNow: ended.pageNow } : {})
  };
}

function draftStepTarget(step: AutomationStudioFlowDraftStep | undefined): string | undefined {
  if (!step) return undefined;
  const words = step.words?.target ?? step.control ?? step.words?.text;
  const params = step.input?.parameters;
  const rawParam = params && typeof params === "object" && !Array.isArray(params)
    ? (params as Record<string, unknown>).target ?? (params as Record<string, unknown>).control ?? (params as Record<string, unknown>).list
    : undefined;
  const param = typeof rawParam === "string" && rawParam.trim()
    ? rawParam.trim()
    : rawParam && typeof rawParam === "object" && !Array.isArray(rawParam) && typeof (rawParam as Record<string, unknown>).handle === "string"
      ? String((rawParam as Record<string, unknown>).handle).trim()
      : undefined;
  if (words && param && words !== param) return `${param}: ${words}`;
  return words ?? param;
}

function draftStepLabel(step: AutomationStudioFlowDraftStep | undefined, target: string | undefined): string | undefined {
  if (!step?.actionId) return undefined;
  return target ? `${step.actionId} (${target})` : step.actionId;
}

function attemptSaid(attempt: AutomationStudioNodeAttemptTrace): string {
  if (attempt.childTrace?.message !== undefined && DEADLINE.test(attempt.childTrace.message)) return SAID.childDeadline;
  return attempt.failure ? automationStudioTrialFailureHappened(attempt.failure.category, attempt.failure.code) : automationStudioTrialFailureHappened("action_failed");
}

function traceSaid(trace: AutomationStudioGraphExecutionTrace | undefined, code: string | undefined, askedNobody: boolean): string {
  if (trace?.status === "waiting" || askedNobody) return SAID.waiting;
  if (trace?.failure?.code === "executor.graph.unvisited_nodes") return SAID.unvisited;
  if (trace?.failure?.code === "executor.graph.unmatched_route") return SAID.unmatchedRoute;
  if (trace?.failure) return automationStudioTrialFailureHappened(trace.failure.category, trace.failure.code);
  if (code !== undefined && REFUSED[code]) return REFUSED[code]!;
  return trace?.attempts.length ? SAID.notFinished : SAID.notStarted;
}

function placeAt(placed: readonly Placed[], nodeId: string | undefined): Placed | undefined {
  return nodeId === undefined ? undefined : placed.find((place) => place.nodeId === nodeId);
}

/** The last step a call went out for, where the trace cannot say. */
function placeInFlight(placed: readonly Placed[], watch: Watch | undefined): Placed | undefined {
  for (const nodeId of [...(watch?.order() ?? [])].reverse()) {
    const found = placeAt(placed, nodeId);
    if (found) return found;
  }
  return undefined;
}

function firstNotReached(placed: readonly Placed[], steps: readonly AutomationStudioAnswerFirstFlowRunStep[]): Placed | undefined {
  const step = steps.find((entry) => entry.ran === "not_reached") ?? steps.at(-1);
  return step ? placed.find((place) => place.position === step.position) : undefined;
}
