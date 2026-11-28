import type { AutomationStudioFailureRecord, AutomationStudioTargetActionabilityRecord } from "@fluxiq/contracts/runtime";
import type { AutomationStudioRecordProcessing, AutomationStudioRecordSchema, AutomationStudioRecordWriteMode, AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonObject, JsonValue } from "../../core/index.ts";
import type { AutomationStudioFlowRunHandlerExecutionRecord } from "../../flows/executable/execution/index.ts";
import type { AutomationNodeTargetResolution } from "../../components/automation/index.ts";
import type { AutomationStudioNativeLogEntry } from "../../runtime/automation-host/index.ts";

import type { AutomationStudioHostStateSnapshotRef } from "../../runtime/automation-host/index.ts";
import type { AutomationStudioRouteReached, AutomationStudioTargetReacquireRecord } from "../../runtime/automation-host/contracts/index.ts";
import type { AutomationStudioAskKind, AutomationStudioParkedRun } from "../../runtime/parking/index.ts";

import type { AutomationStudioRecordedState } from "./transitions/index.ts";
import type { AutomationStudioClearedLayer, AutomationStudioObstruction } from "./node-execution/index.ts";
import type { AutomationStudioDefenceSummary, AutomationStudioFaultAssessment } from "./defensive/index.ts";
import type { AutomationStudioLifecycleEvent } from "../../components/automation/control-flow/index.ts";
import type { AutomationStudioFactTruth } from "../../runtime/automation-host/contracts/index.ts";
import type { AutomationStudioRouteRefusalGuard, AutomationStudioUnhandledReason } from "./lifecycle/index.ts";

export type { AutomationStudioClearedLayer, AutomationStudioClearedLayerKind, AutomationStudioObstruction, AutomationStudioObstructionIntent, AutomationStudioObstructionWayOut } from "./node-execution/index.ts";

export type AutomationStudioGraphRunStatus = "running" | "succeeded" | "failed" | "waiting" | "cancelled";

/**
 * Why a run that ended `succeeded` stopped short of the Flow's end.
 * `stopped_at_node`: it was a partial run (`stopAfterNodeId`) and reached its
 * stop node, or a state route would have taken it past that node.
 */
export type AutomationStudioGraphRunStopReason = "stopped_at_node";

export type AutomationStudioTransitionComparisonStatus =
  | "matched"
  | "tolerated"
  | "missing_expected_state"
  | "unexpected_state"
  | "action_failed"
  | "timeout"
  | "blocked"
  | "ambiguous"
  | "unknown"
  /** No candidate for the action's target matched; set only from a structured failure record. */
  | "target_not_found"
  /** Several candidates matched the action's target; set only from a structured failure record. */
  | "target_ambiguous";

export type AutomationStudioExpectedTransition = {
  transitionId: string;
  nodeId: string;
  definitionId: string;
  expectedRoute?: string;
  expectedStatus?: AutomationStudioGraphRunStatus;
  expectedOutputs?: Record<string, JsonValue>;
  expectedEffects?: Array<{ type: string; payload?: JsonValue }>;
  expectedState?: JsonObject;
  tolerance?: {
    allowWaiting?: boolean;
    allowSkipped?: boolean;
    toleratedRoutes?: string[];
  };
  metadata?: JsonObject;
};

export type AutomationStudioActualTransition = {
  transitionId: string;
  nodeId: string;
  definitionId: string;
  status: AutomationStudioGraphRunStatus;
  route?: string;
  outputs: Record<string, JsonValue>;
  effects: Array<{ type: string; payload?: JsonValue }>;
  message?: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  metadata?: JsonObject;
};

export type AutomationStudioTransitionComparison = {
  comparisonId: string;
  nodeId: string;
  attemptId: string;
  status: AutomationStudioTransitionComparisonStatus;
  expected: AutomationStudioExpectedTransition;
  actual: AutomationStudioActualTransition;
  diffSummary: {
    missingOutputIds: string[];
    unexpectedOutputIds: string[];
    missingEffectTypes: string[];
    unexpectedEffectTypes: string[];
    routeMatched: boolean;
    statusMatched: boolean;
    stateCheckCount: number;
  };
  message?: string;
  metadata?: JsonObject;
};

export type AutomationStudioRecoveryLookupInput = {
  nodeId: string;
  definitionId: string;
  attemptId: string;
  comparisonStatus: AutomationStudioTransitionComparisonStatus;
  currentSubflowId?: string;
  failedRoute?: string;
};

/**
 * The rungs of the recovery ladder, cheapest first, with the model last.
 *
 * The four in `AUTOMATION_STUDIO_LADDER_RUNG_KINDS` are the deterministic ones
 * the executor runs itself. Each is **consumed** once it has run and is not
 * offered again for the same arrival at the node, because any
 * non-`llm_diagnosis` candidate still on offer tells
 * `classifyAutomationStudioAdaptiveFailure` that a deterministic answer exists
 * and permanently suppresses escalation to the model.
 */
export type AutomationStudioRecoveryCandidateKind =
  /** The state the node was to produce already holds, so the action already happened: skip it rather than repeat it. */
  | "skip_satisfied_node"
  /** Wait for the state the node expected, up to its recorded wait ceiling, then attempt it again. */
  | "await_recorded_state"
  /** Run a Flow node that clears known interference -- an overlay, a consent wall -- then attempt the node again. */
  | "clear_interference"
  /** Attempt the same node again under its retry policy. */
  | "retry_node"
  | "deterministic_path"
  | "approved_runtime_patch"
  | "reroute"
  | "llm_diagnosis";

/** The rungs the executor runs itself, in ladder order. */
export const AUTOMATION_STUDIO_LADDER_RUNG_KINDS = Object.freeze([
  "skip_satisfied_node",
  "await_recorded_state",
  "clear_interference",
  "retry_node"
] as const);

export type AutomationStudioLadderRungKind = (typeof AUTOMATION_STUDIO_LADDER_RUNG_KINDS)[number];

export type AutomationStudioRecoveryCandidate = {
  kind: AutomationStudioRecoveryCandidateKind;
  priority: number;
  label: string;
  targetNodeId?: string;
  edgeId?: string;
  subflowId?: string;
  reason: string;
  /**
   * Set on the candidate that goes on past an optional step by the Flow's own
   * rule (`step-skip/optional-step.ts`), which is not a recovery. Run readers
   * (the Lab's verdict) tell such a bypass from a failed route by this mark,
   * never by the label, which is display text (t643).
   */
  optionalStepWayOn?: true;
  /** On a `clear_interference` candidate that presses a way out of the failed attempt's `obstruction` (CC7, t799), a transient press and no Flow node, so no `targetNodeId` (`ladder-run.ts`). */
  clearsObstruction?: true;
};

export type AutomationStudioRecoveryDecision = {
  lookup: AutomationStudioRecoveryLookupInput;
  candidates: AutomationStudioRecoveryCandidate[];
  selected?: AutomationStudioRecoveryCandidate;
  metadata?: JsonObject;
};

export type AutomationStudioRecoveryBudget = {
  maxRetriesPerAction?: number;
  maxRecoveryAttemptsPerSubflow?: number;
  maxReroutesPerRun?: number;
  maxAdaptationOrLlmAttemptsPerRun?: number;
};

/** Which way a state route went from the step that could not run: ahead of it in the graph, or only behind it. */
export type AutomationStudioStateRouteDirection = "forward" | "backward";

/**
 * What state routing decided for one step that could not run.
 *
 * - `effect_holds`: the page already shows what the step itself does (its
 *   recorded effect, per the host), so the run went on along the step's own
 *   success edge to `toNodeId`, forward. `matched` is 0: no pre-state was compared.
 * - `routed`: the page matched `toNodeId`'s recorded pre-state and the run went on there.
 * - `no_match`: the page was read and matched no eligible node.
 * - `unobserved`: the host could not read or sign the page.
 * - `no_pre_states`: no other node recorded a pre-state, so nothing was read.
 * - `guard_stopped`: the match was a return to a node without progress past the limit.
 *
 * `candidates` counts the other nodes with a recorded pre-state; `matched` the
 * ones whose pre-state held and that were eligible to run. `refused` lists
 * every way on a safety guard refused, in the order they were ranked
 * (`state-routing/decision.ts`); absent when none was, so a refused match
 * does not read like a page that matched nothing.
 */
export type AutomationStudioStateRoutingRecord = {
  outcome: "effect_holds" | "routed" | "no_match" | "unobserved" | "no_pre_states" | "guard_stopped";
  candidates: number;
  matched: number;
  toNodeId?: string;
  direction?: AutomationStudioStateRouteDirection;
  closeness?: number;
  reason?: string;
  refused?: AutomationStudioStateRouteRefusal[];
};

/**
 * Why state routing passed over a node whose recorded pre-state matched the
 * page, as a closed code (C6, "Safe state routing"):
 *
 * - `unbound_value`: the route goes forward past a step that never ran, whose
 *   value a step on the route's path reads, and nothing in the run has set it
 *   (`state-routing/skipped-values.ts`).
 * - `repeats_lasting_act`: the route goes back across a step whose lasting act
 *   already ran in this run, and nothing shows it did not take effect
 *   (`state-routing/repeated-act.ts`).
 * - `not_checkpoint`: the frame declares recovery checkpoints, and the node is
 *   not one of them.
 * - `checkpoint_when_not_true`: the node is a checkpoint whose `when` facts did
 *   not all answer true on the page.
 * - `ready_state_not_true`: the node's `readyState` facts did not all answer
 *   true on the page; closeness alone does not qualify it.
 */
export type AutomationStudioStateRouteRefusalGuard = "unbound_value" | "repeats_lasting_act" | "not_checkpoint" | "checkpoint_when_not_true" | "ready_state_not_true";

/** One refused way on: where it led, the guard that refused it, and the node that guard named (the skipped producer, or the act it would repeat). */
export type AutomationStudioStateRouteRefusal = { toNodeId: string; guard: AutomationStudioStateRouteRefusalGuard; nodeId: string };

/**
 * What one condition of a handler's `when`, an entry's `when` or a completion
 * check answered when it was decided (C9, C11): the host's truth, a reference
 * to the evidence it kept, and when it was captured. Never the page's text or
 * a value read from it; the evidence itself stays behind `evidenceRef`.
 */
export type AutomationStudioLifecycleConditionEvidence = {
  truth: AutomationStudioFactTruth;
  evidenceRef?: string;
  capturedAt: number;
};

/**
 * How a handler body ended, as a trace keeps it (C5). A `resolve` keeps no
 * outputs: the attempt's own `outputs` carry them. An `unhandled` keeps its
 * closed `reason` and route `guard` (`lifecycle/unhandled-reason.ts`).
 */
export type AutomationStudioLifecycleTraceDisposition =
  | { kind: "resume" }
  | { kind: "route"; checkpointId: string }
  | { kind: "resolve" }
  | { kind: "unhandled"; reason?: AutomationStudioUnhandledReason; guard?: AutomationStudioRouteRefusalGuard };

/**
 * The lifecycle handler that ran at this attempt (C3, C5, C11), from runtime
 * events only:
 *
 * - `event`: the boundary it fired at;
 * - `handlerId`: the registration that ran;
 * - `occurrence`: its occurrence key (`lifecycle/incident.ts`), which makes the
 *   same handler run at most once for the same node arrival and evidence;
 * - `conditionEvidence`: what each of its `when` conditions answered, in order;
 * - `disposition`: how its body ended, after the dispatcher's rules
 *   (`lifecycle/dispositions.ts`) decided it, not as the body wrote it;
 * - `completionCheck`: what its completion check answered; anything but
 *   `true` makes the disposition `unhandled`;
 * - `selection`: why this handler and not another, in plain words: its scope
 *   level, the scope order, and what nearer or earlier candidates answered.
 *   Handler ids, levels and truths only. The run detail does not carry it.
 */
export type AutomationStudioLifecycleTrace = {
  event: AutomationStudioLifecycleEvent;
  handlerId: string;
  occurrence: string;
  conditionEvidence: AutomationStudioLifecycleConditionEvidence[];
  disposition: AutomationStudioLifecycleTraceDisposition;
  completionCheck: AutomationStudioFactTruth;
  selection?: string;
};

/**
 * Where a frame began, on the frame's first attempt (C2, C11): its `default`
 * entry (the graph's Start node), an alternative `entry` whose `when` held, or
 * a `checkpoint` a Route moved it to. `id` names the entry or checkpoint, and
 * is absent for `default`. `evidence` is what the chosen entry's or
 * checkpoint's `when` conditions answered, in order (empty for `default`).
 */
export type AutomationStudioEntryTrace = {
  kind: "default" | "entry" | "checkpoint";
  id?: string;
  evidence: AutomationStudioLifecycleConditionEvidence[];
};

/** A handler's route to a checkpoint in a calling frame (C5), carried up by each Call Subflow attempt until that frame moves to `nodeId`. Ids only. */
export type AutomationStudioCheckpointRouteMarker = { checkpointId: string; invocationId: string; graphFlowId: string; nodeId: string };

/** What a frame's success check (graph metadata `fluxiq.successCheck`, C2) answered at its End, with each condition's answer in order. */
export type AutomationStudioSuccessCheckTrace = { truth: AutomationStudioFactTruth; evidence: AutomationStudioLifecycleConditionEvidence[] };

/**
 * How a recovery incident (C7) ended, which the counts read (C6): `passed` (the
 * run passed the node), `planned_fail`, `true_failure`, `uncertain`,
 * `state_route`, `skip`, or `ended` (the frame ended before anything settled it).
 */
export type AutomationStudioIncidentEnding = "passed" | "planned_fail" | "true_failure" | "uncertain" | "state_route" | "skip" | "ended";

/** One recovery incident as the root trace keeps it (C7, C11), with how it ended and the retries it spent. Ids, codes and counts only. */
export type AutomationStudioIncidentTraceRecord = {
  incidentId: string;
  origin: { framePath: string[]; nodeId: string; failureCode: string };
  handlersRun: string[];
  routes: Array<{ checkpointId: string; handlerId: string }>;
  alternatives: Array<{ handlerId: string; subflowId?: string }>;
  startedAt: number;
  trueFailure?: boolean;
  ending: AutomationStudioIncidentEnding;
  retries: number;
};

/**
 * What a failed attempt counted as, for traces, the chat and the measures
 * (C6, "What counts as a true failure"), which count each separately:
 *
 * - `true_failure`: nothing moved the run on; the only trigger for in-run repair;
 * - `planned_fail`: an On Fail path took the run to another node, a handler
 *   resolved it, or the path led to an authored stop;
 * - `retry`: another attempt superseded this one;
 * - `skip`: the step's state already held, its effect landed, or it was an
 *   optional step the run went on past;
 * - `state_route`: state routing moved the run to the node the page is at;
 * - `uncertain`: a lasting act may have landed and nothing settled it.
 *
 * Mapped from the classifier's verdict by `lifecycle/failure-class-trace.ts`.
 */
export type AutomationStudioTraceFailureClass = "true_failure" | "planned_fail" | "retry" | "skip" | "state_route" | "uncertain";

/** One in-run repair as an attempt records it (C6 step 8, C11). `repairId` is absent on `none`; `reason` is plain words. */
export type AutomationStudioAttemptRepairTrace = {
  repairId?: string;
  unit: import("./lifecycle-run/index.ts").AutomationStudioRepairUnit;
  outcome: "held" | "dropped" | "none";
  reason: string;
};

export type AutomationStudioNodeAttemptTrace = {
  attemptId: string;
  nodeId: string;
  definitionId: string;
  startedAt: number;
  finishedAt?: number;
  status: AutomationStudioGraphRunStatus;
  route?: string;
  /**
   * Every run value the node saw when it executed, with what its edges brought
   * on top under their port names (`node-inputs.ts`). On a saved trace an
   * attempt with `inputsSince` keeps only what changed since the attempt
   * before it: read the whole set with `automationStudioAttemptInputs`.
   */
  inputs: Record<string, JsonValue>;
  /**
   * Set on an attempt of a saved trace whose `inputs` hold only the values that
   * changed since the attempt before it in the trace (`attemptId`) and that no
   * earlier attempt keeps. Without it a saved trace kept every earlier step's
   * outputs -- page snapshots included -- once more on every later attempt, so
   * it grew with the square of its steps (lane A round 8: 10.9 MB of one
   * 15.2 MB trial session). The executed trace keeps whole `inputs`
   * (`node-execution/shared-inputs.ts`).
   */
  inputsSince?: {
    /** The attempt just before this one in the trace: this attempt saw what that one saw, except as below. */
    attemptId: string;
    /** Values that changed to one an earlier attempt of the trace keeps in its `outputs`, under `output`. */
    shared?: Array<{ input: string; attemptId: string; output: string }>;
    /** Values the attempt before saw that this attempt did not. */
    removed?: string[];
  };
  outputs: Record<string, JsonValue>;
  effects: Array<{ type: string; payload?: JsonValue }>;
  message?: string;
  /** Structured failure from the node result; comparison and classification read it before `message`. */
  failure?: AutomationStudioFailureRecord;
  /** The performed call's target observation; does not satisfy recorded readiness. */
  actionability?: AutomationStudioTargetActionabilityRecord;
  /**
   * How the default defensive policy read this attempt's failure: what the fault
   * was, whether the run absorbs it, and why either way.
   *
   * Stamped where the fault was seen -- at the dispatch seam, with the thrown
   * value still in hand -- because that is the richest evidence there will ever
   * be, and a classification re-derived later from a message is a guess at what
   * was already known.
   */
  fault?: AutomationStudioFaultAssessment;
  childTrace?: AutomationStudioGraphExecutionTrace;
  compositeTarget?: { flowId: string; version: string; flowDigest: string };
  /** The sibling Subflow graph a Call Subflow attempt ran, at the revision it ran (C1). */
  subflowTarget?: { subflowId: string; graphFlowId: string; graphRevision: number | null };
  /** The invocation ids of the frames this attempt ran in, outermost first (C1, C11). */
  framePath?: readonly string[];
  /**
   * The effect check a lasting act whose outcome was uncertain went through
   * before any retry, route or alternative (C6 step 4, C8): `landed` carries the
   * run on as done, `not_landed` makes the act unacted, `unknown` stops the run
   * as Outcome uncertain. A missing acknowledgement is `unknown`, never
   * `not_landed`.
   */
  effectCheck?: { result: "landed" | "not_landed" | "unknown"; checkedAt: number };
  /**
   * How this attempt continued after a person cleared its check. This records the engine's branch,
   * not an acceptance verdict: a requested rerun is not evidence that it later succeeded, and an
   * ordinary press allowed to continue has no proof that its effect landed. Absent on older traces.
   */
  personContinuation?:
    | { kind: "effect_landed" }
    | { kind: "rerun"; reason: "unacted" | "repeat_cannot_act" | "effect_not_landed" }
    | { kind: "unverified"; reason: "no_expected_state" | "effect_unknown" }
    | { kind: "outcome_uncertain" };
  /** The lifecycle handler that ran at this attempt, when one did (C3, C5, C11). */
  lifecycle?: AutomationStudioLifecycleTrace;
  /** Where the frame began, on a frame's first attempt only (C2, C11). */
  entry?: AutomationStudioEntryTrace;
  /** On a Call Subflow attempt whose child ended to let a calling frame continue at a checkpoint (C5): the route it carries up. */
  checkpointRoute?: AutomationStudioCheckpointRouteMarker;
  /** What this attempt's failure counted as, once the ladder settled it (C6, C11). Absent on an attempt that did not fail. */
  failureClass?: AutomationStudioTraceFailureClass;
  /** The in-run repair this true failure asked for (C6 step 8): `held` (fix overlaid, unit attempted again), `dropped` (its trial failed too), `none`. */
  repair?: AutomationStudioAttemptRepairTrace;
  regionId?: string;
  policyDecision?: { outcome: "selected" | "rejected" | "waiting"; reason: string; outputId?: string; confirmationInputId?: string };
  transitionComparison?: AutomationStudioTransitionComparison;
  recoveryDecision?: AutomationStudioRecoveryDecision;
  /**
   * Set when this attempt failed but the state its node was recorded to
   * produce already held, so the run went on down `route` instead of repeating
   * an act that had already happened (the ladder's `skip_satisfied_node` rung).
   * The attempt keeps `status: "failed"`, its `failure` and its `fault`, and the
   * run's defence ledger keeps the fault as `continued`: the first try did
   * fail. What the node came to -- done -- is read with
   * `automationStudioAttemptSettled` (`flow-change/attempt-projection.ts`), so
   * a trial verdict, a replay and a run's detail all read the node as done.
   */
  stateHeld?: { rung: "skip_satisfied_node"; route: "success" };
  /**
   * Set when the run skipped this node rather than ran it: a sometimes-present
   * step (a popup, a banner, a consent prompt) whose target was observed not to
   * be on the page (`step-skip/absent-step.ts`). The attempt then reads `status:
   * "succeeded"`, `route: "skipped"`, and carries no `failure`, `fault`,
   * `message` or `recoveryDecision`, because a step that was not shown did not
   * fail. `code` is what observed it: the host's failure code
   * (`web.target.not_found`), or `executor.ready_state.not_shown` when the
   * node's ready state was judged and not met, and nothing was dispatched.
   */
  skipped?:
    /**
     * `notDone`: the step does a lasting act, and the page did not show its effect, so the act was not done (r4b F4, `step-skip/act-not-done.ts`).
     * `reached`: a step passed over as `executor.state.not_arisen` whose recorded effect moved the page, and how the page was brought to that
     * route before the run went on (t1083, `state-routing/route-owed.ts`): already on it, a control pressed, or the recorded destination gone to.
     */
    | { reason: "target_absent"; code: string; notDone?: true; reached?: AutomationStudioRouteReached }
    /**
     * The step could not run and the page matched another node's recorded
     * pre-state, so the run continued at `toNodeId` (`state-routing/`). The
     * attempt then reads `route: "state_routed"`, with no `failure`, `fault`
     * or `message`. `forward` is a page already past the step; `backward` a
     * page that has gone back.
     */
    | { reason: "state_routed"; code: string; toNodeId: string; direction: AutomationStudioStateRouteDirection }
    /** Its lasting act completed earlier in this run (`attemptId`), so it was not dispatched again: it reads `route: "success"`, with that attempt's outputs (`step-loop/already-done.ts`). */
    | { reason: "already_done"; code: string; attemptId: string; row?: string }
    /** The domain found its control already in the state the step's `ensureState` asks for and pressed nothing (t775): `route: "success"`, its own outputs (`node-execution/already-in-state.ts`). */
    | { reason: "already_in_state"; code: string; row?: string };
  /**
   * What the run made of the page when this step could not run: whether it
   * read the page, how many nodes recorded a pre-state to compare, how many
   * matched, and where it went. Counts and closeness only: a route state or a
   * signature is never kept on a trace, as a Router keeps no observed value.
   * Absent when nothing judged the step unable to run, or when the Flow
   * declared the way on itself. A step whose readiness gate did not hold and
   * that was then dispatched anyway keeps the record of that consultation.
   */
  stateRouting?: AutomationStudioStateRoutingRecord;
  /** Which attempt of this node this is, and why: present from the second on, so a trace says the ladder, not the Flow, put the node back on the page. */
  retry?: {
    attemptNumber: number;
    maxAttempts: number;
    /** The wait actually taken before this attempt. */
    backoffMs: number;
    /** The ladder rung that asked for this attempt. */
    rung: AutomationStudioLadderRungKind;
    previousAttemptId: string;
    /** The wait the failing source itself asked for, when it asked for one. */
    hintedWaitMs?: number;
    /** How much of that hint had already passed when the failed attempt settled and the wait began (`defensive/credited-hint.ts`). */
    creditedMs?: number;
    /** A retry after an attempt that certainly changed nothing; the ordinary retry budget and lasting-effect safety gates still apply. */
    repress?: true;
  };
  /** A stale target found again from its source step (t786): on the attempt after the re-acquire, or the synthesized gone attempt. */
  reacquire?: AutomationStudioTargetReacquireRecord;
  /**
   * The pace this node's start was held to (`pacing/pace-keeper.ts`):
   * `inForceMs` the least time between two starts of it in this run, and
   * `waitedMs` what holding to it cost before this start. `raisedToMs` is set
   * on an attempt whose failure carried a wait hint: the pace the run holds
   * the node to from then on.
   */
  pace?: { inForceMs: number; waitedMs: number; raisedToMs?: number };
  /**
   * A timed pause the node asked for -- a Wait node answers `waiting` with its
   * `durationMs` -- and the run took before going on (`pacing/timed-pause.ts`).
   * `bounded` is set when the run's own limits cut it short.
   */
  pause?: { requestedMs: number; waitedMs: number; bounded?: true };
  /**
   * What the run did about the state this node expected to find before it ran.
   * `satisfied: false` is a mark, not a failure: the recording is evidence the
   * action was possible at that point, so the node is attempted anyway.
   */
  readiness?: {
    ceilingMs: number;
    waitedMs: number;
    satisfied: boolean;
    checkedConditionCount: number;
    message?: string;
  };
  /**
   * The recorded state this node was taken in, read from its metadata at
   * execution time. Carried on the attempt so a diagnosis -- deterministic or
   * the model's -- names the snapshot the run was supposed to be standing in.
   */
  recordedState?: AutomationStudioRecordedState;
  /**
   * The question this attempt put to a person, and what became of it.
   * `pending` is a run that parked here and has not been answered yet;
   * `answered` or `expired` is a resumed run's record of how it went on, and
   * `route` the way it left this node. An attempt carries this whether or not
   * anybody was reachable, so a trace never has to be read to work out that
   * something was waiting.
   */
  ask?: {
    askId: string;
    kind: AutomationStudioAskKind;
    parks: boolean;
    status: "pending" | "answered" | "expired";
    route?: string;
    settledAtMs?: number;
    /**
     * Set when the question was the person-needed one (`control.kind`
     * `person_check`): only a person could get past what the step met. A
     * resumed run reads it to end with a person-needed ending, and the run
     * counts it to stop asking the same person forever.
     */
    personNeeded?: true;
  };
  logs?: AutomationStudioNativeLogEntry[];
  stateRefs?: {
    beforeAction?: AutomationStudioHostStateSnapshotRef;
    afterAction?: AutomationStudioHostStateSnapshotRef;
    stateDiff?: JsonObject;
  };
  /** How the action's element target was resolved before dispatch, when the node dispatched one. */
  targetResolution?: AutomationNodeTargetResolution;
  /**
   * The layers the client closed over the page while this attempt's dispatch
   * ran, in the order it closed them (state-aware recovery, C11): the one act
   * a run takes that no Flow authored. Present only when a dispatch answered
   * at least one readable layer (`node-execution/cleared-layers.ts`).
   */
  clearedLayers?: AutomationStudioClearedLayer[];
  /** The layer that stood over the page when this attempt was covered or failed, as the client reported it (CC7, `node-execution/obstruction.ts`); absent when it reported none. */
  obstruction?: AutomationStudioObstruction;
  hostCapabilities?: string[];
  /**
   * The saved changes (adaptation ids) the executed node carried in
   * `metadata.adaptationIds`, copied when it ran, in the node's order. Present
   * only when that list was well formed and non-empty, so a replay can name the
   * changes it exercised without asking a model. Malformed metadata leaves it
   * absent rather than partly trusted.
   */
  adaptationIds?: string[];
};

/**
 * One node's pace over a run: the least time between two successive starts of
 * it. `authoredMs` is the node's own `metadata.paceMs`; `learnedMs` is present
 * once a failure's wait hint raised the pace past it, `raisedCount` times;
 * `waitedMs` is what holding to the pace cost the run in total.
 */
export type AutomationStudioNodePace = {
  nodeId: string;
  paceMs: number;
  authoredMs?: number;
  learnedMs?: number;
  raisedCount: number;
  waitedMs: number;
};

export type AutomationStudioGraphExecutionTrace = {
  /** Fixed relative-date reference when distinct from this frame's startedAt. */
  referenceNow?: number;
  status: AutomationStudioGraphRunStatus;
  startedAt: number;
  finishedAt?: number;
  currentNodeId?: string;
  attempts: AutomationStudioNodeAttemptTrace[];
  values: Record<string, JsonValue>;
  effects: Array<{ type: string; payload?: JsonValue; nodeId: string }>;
  regionTransitions?: Array<{ handoffId: string; fromRegionId: string; toRegionId: string; edgeId: string; at: number }>;
  /**
   * Present on a `waiting` trace whose run stopped on a question: everything
   * `resumeAutomationStudioGraph` needs to go on from the answer. It rides on
   * the trace because the trace is what a host already persists, so a parked
   * run keeps for as long as its run record does and needs no store of its own.
   *
   * It is the *saved* trace's copy, so it holds what the saved trace holds:
   * withheld values where the run resolved one out of state, and dataset
   * markers where it captured rows. A host resuming in the same process should
   * park from the executed trace `onExecutedTrace` hands it, which holds
   * neither.
   */
  parked?: AutomationStudioParkedRun;
  /**
   * What this run survived: every fault the default defensive policy assessed,
   * absorbed or refused, with what absorbing it cost in waiting.
   *
   * Absent when the run met no fault at all. It is here rather than only on the
   * attempts because a person reading a run needs to see at a glance that it was
   * attempted three times and waited four seconds, without reconstructing that
   * from a list of attempt records.
   */
  defence?: AutomationStudioDefenceSummary;
  /**
   * Every node this run held to a pace: authored on the node
   * (`metadata.paceMs`) or learned from a failure's wait hint. Absent when no
   * node was paced. A learned pace is what a promotion writes back to the
   * saved Flow, so playback starts paced.
   */
  pace?: AutomationStudioNodePace[];
  /** The humanness the run paused its nodes by, with the seed that replays it; absent at level 0. */
  humanness?: { level: number; seed: number };
  /** Present only on a partial run that ended at its stop node (`AutomationStudioGraphExecutionOptions.stopAfterNodeId`). */
  stopReason?: AutomationStudioGraphRunStopReason;
  /**
   * Every lifecycle handler the run ran or refused (the runtime stream's
   * `handler_execution` records, C11), whichever frame it fired in, in the
   * order it happened. On the run's root frame's trace only, where the run
   * detail reads them; absent when no handler ran.
   */
  handlerExecutions?: AutomationStudioFlowRunHandlerExecutionRecord[];
  /**
   * What lifecycle dispatch could not do in this run, in plain words: a
   * recovery Subflow that would not load, a host that could not answer a fact,
   * a route to a checkpoint the run cannot take yet. Root frame only; absent
   * when there is nothing to say.
   */
  lifecycleNotes?: string[];
  /** Every recovery incident of the run, with its ending and retries (C7). Root frame only; absent when the run met no failure. The run summary counts from these. */
  incidents?: AutomationStudioIncidentTraceRecord[];
  /** Ids of the in-run repairs whose overlay this run kept (C6 step 8). Root frame only; saved to the Flow only after the judged end. */
  repairs?: string[];
  /** What the frame's success check answered at its End (C2). Absent when the graph declares none. */
  successCheck?: AutomationStudioSuccessCheckTrace;
  /** Why the frame itself failed when a code names it (`executor.success_check.false` / `.unknown`); a Call Subflow attempt carries it as its own failure. */
  failure?: AutomationStudioFailureRecord;
  /** Set when this frame ended so a calling frame continues at its checkpoint (C5). Never on a root trace. */
  checkpointRoute?: AutomationStudioCheckpointRouteMarker;
  message?: string;
};

/**
 * The rows one record output captured from one successful dispatch, handed to
 * `onRecordBatch`. `rows` is the array the node's `records` output holds and the
 * one put back at `recordsPath` inside its `result`: validated by allowlist
 * copy, so it holds `include` fields only, in schema order.
 */
export type AutomationStudioRecordBatch = {
  /** Verified immutable originals behind this derived batch, including incomplete source coverage. */
  source?: AutomationStudioRecordSourceLineage;
  /** Private capture provenance for verification, kept beside a batch and excluded from Data/export cells. */
  evidence?: JsonObject;
  nodeId: string;
  attemptId: string;
  /**
   * Names this capture uniquely within the run, and identically when the run is
   * run again: the attempt ids of the Call Flow attempts enclosing the capturing
   * run, outermost first, then `attemptId`, joined with `/`. Each id has `%` and
   * `/` escaped as `%25` and `%2F`, so `/` occurs only between ids. `attemptId`
   * alone repeats inside a Call Flow child, whose attempts are numbered from 1.
   */
  batchKey: string;
  datasetId: string;
  label?: string;
  writeMode: AutomationStudioRecordWriteMode;
  /** The stored schema (`storedAutomationStudioRecordSchema`): no `exclude` field. */
  schema: AutomationStudioRecordSchema;
  schemaDigest?: string;
  rows: JsonObject[];
  /** Rows the schema refused. */
  invalidCount: number;
  /** The address the read's answer says it read, where it says one (`records/read/location.ts`): which page these rows came from. Never stored with the rows. */
  location?: string;
  /**
   * What the read's own conditions left out, where its answer said (`records/read/left-out.ts`): the answer's
   * `extraction` account, which holds the rows each condition turned down, and the `parameters` the read was
   * dispatched with, whose conditions and columns word them. So the judge of a saved Flow's run is told what each
   * read left out as it is told of a read the model made. Never stored with the rows.
   */
  leftOut?: { extraction: JsonObject; parameters?: JsonObject };
  /**
   * Which list the read read, as the domain declares it from the site's structure (`records/read/list-key.ts`): two
   * reads of one list carry one key whatever handle or words they were asked with. Never stored with the rows.
   */
  listKey?: string;
  /** Where in the list the read was, as the domain says its pager said (`records/read/place.ts`: `page=3`, `offset=40`). Never stored with the rows. */
  place?: string;
  /** True when the output returned more rows than the record output keeps. */
  truncated: boolean;
  /**
   * The record output's `process` declaration, copied as parsed: how the run's
   * collected rows become the dataset's answer when the run ends. Absent is the
   * default processing.
   */
  process?: AutomationStudioRecordProcessing;
};

export type { AutomationStudioGraphExecutionOptions } from "./contracts/index.ts";
