import type {
  ActionSafetyLevel,
  ContrastiveProofTree,
  GoalSpec,
  KnowledgeGap,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeActClass, FluxNodeOptions } from "@fluxiq/contracts/fluxnode";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type {
  KnowledgeGapResolution,
  KnowledgeGapTeacherPort
} from "../knowledge-gap/index.ts";
import type { ResolveSymbolicStepInput, SymbolicDecision } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot } from "../working-memory/index.ts";

/** Lasting-action classification resolved from environment contracts or planner safety. */
export type SymbolicLastingClass = FluxNodeActClass | "lasting";

/** Configuration for `createSymbolicRepeatGuard` enforcing `repeatPolicy` invariants. */
export type SymbolicRepeatGuardConfig = {
  /** Reject multi-step loops returning to a previously executed `(stateSignature, actionKey)`. Default true. */
  readonly detectShortCycles?: boolean;
  /** Permit exact unchanged-state repeats when `environment.actions[action].repeatable === true`. Default true. */
  readonly allowRepeatableActions?: boolean;
};

/** Input evaluated by `SymbolicRepeatGuard.check` before action dispatch. */
export type SymbolicRepeatCheckInput = {
  readonly environment: Environment;
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly stateSignature: string;
};

/** One executed action transition recorded by `SymbolicRepeatGuard`. */
export type SymbolicRepeatRecordInput = {
  readonly stepIndex: number;
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly beforeStateSignature: string;
  readonly afterStateSignature: string;
  readonly dataReturned?: JsonValue;
};

/** Stored repeat-guard transition entry. */
export type SymbolicRepeatEntry = SymbolicRepeatRecordInput & {
  readonly actionKey: string;
};

/** Machine-readable refusal code emitted by `SymbolicRepeatGuard`. */
export type SymbolicRepeatRefusalCode =
  | "exact_repeat_unchanged_state"
  | "short_cycle_detected";

/** Verdict returned by `SymbolicRepeatGuard.check`. */
export type SymbolicRepeatGuardVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code: SymbolicRepeatRefusalCode;
      readonly reason: string;
      readonly priorStepIndex: number;
      readonly actionKey: string;
      readonly stateSignature: string;
    };

/** Stateful repeat-policy guard tracking executed transitions for one FluxNode run. */
export type SymbolicRepeatGuard = {
  readonly check: (input: SymbolicRepeatCheckInput) => SymbolicRepeatGuardVerdict;
  readonly record: (input: SymbolicRepeatRecordInput) => void;
  readonly entries: () => readonly SymbolicRepeatEntry[];
};

/** Per-run anti-double-act scope tracking lasting actions already sent to the environment. */
export type SymbolicActScope = {
  readonly hasSent: (actKey: string) => boolean;
  readonly markSent: (actKey: string) => void;
  readonly sentKeys: () => readonly string[];
};

/** Request passed to `SymbolicLastingPermissionPort` before dispatching a lasting action. */
export type SymbolicLastingPermissionRequest = {
  readonly environmentId: string;
  readonly action: string;
  readonly lastingClass: SymbolicLastingClass;
  readonly targetIdentity: string;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
  readonly params?: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
};

/** Decision returned by `SymbolicLastingPermissionPort`. */
export type SymbolicLastingPermissionDecision = {
  readonly allowed: boolean;
  readonly waitForPerson?: boolean;
  readonly reason?: string;
};

/** Port consulted before any lasting action may be dispatched. */
export type SymbolicLastingPermissionPort = (
  request: SymbolicLastingPermissionRequest
) => Promise<SymbolicLastingPermissionDecision> | SymbolicLastingPermissionDecision;

/** Inputs to `authorizeSymbolicAction`. */
export type SymbolicPermissionAuthorizationInput = {
  readonly environment: Environment;
  readonly action: string;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
  readonly targetNodeId?: string;
  readonly params?: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly actScope: SymbolicActScope;
  readonly onLastingPermission?: SymbolicLastingPermissionPort;
};

/** Result of `authorizeSymbolicAction`. */
export type SymbolicPermissionAuthorizationResult =
  | { readonly allowed: true; readonly isLasting: false }
  | {
      readonly allowed: true;
      readonly isLasting: true;
      readonly lastingClass: SymbolicLastingClass;
      readonly actKey: string;
      readonly targetIdentity: string;
    }
  | {
      readonly allowed: false;
      readonly isLasting: boolean;
      readonly lastingClass?: SymbolicLastingClass;
      readonly actKey?: string;
      readonly targetIdentity?: string;
      readonly status: "waiting_for_person" | "permission_refused";
      readonly endingCode: "permission_refused" | "double_lasting_act_refused";
      readonly reason: string;
    };

/** Request sent to the environment dispatch port after all guards pass. */
export type SymbolicActionDispatchRequest = {
  readonly action: string;
  readonly params: JsonObject;
  readonly targetNodeId?: string;
  readonly targetRef?: string;
  readonly safety: ActionSafetyLevel;
};

/** Outcome returned by the environment dispatch port. */
export type SymbolicActionDispatchResult = {
  readonly ok: boolean;
  readonly view?: EnvironmentView;
  readonly data?: JsonValue;
  readonly error?: string;
  readonly lasting?: FluxNodeActClass;
};

/** Port dispatching one authorized symbolic action to the environment host. */
export type SymbolicActionDispatchPort = (
  request: SymbolicActionDispatchRequest
) => Promise<SymbolicActionDispatchResult> | SymbolicActionDispatchResult;

/** Captured transition recording for one executed symbolic FluxNode step. */
export type SymbolicFluxNodeTraceRecording = {
  readonly stepIndex: number;
  readonly beforeView: EnvironmentView;
  readonly afterView: EnvironmentView;
  readonly beforeStateSignature: string;
  readonly afterStateSignature: string;
  readonly diff: ViewStateDiff;
  readonly action: {
    readonly action: string;
    readonly targetNodeId?: string;
    readonly targetNodeAttributes?: Readonly<Record<string, JsonValue>>;
    readonly params: Readonly<Record<string, JsonValue>>;
    readonly safety: ActionSafetyLevel;
    readonly actionKey: string;
  };
  readonly dispatchResult: {
    readonly ok: boolean;
    readonly data?: JsonValue;
    readonly error?: string;
    readonly lasting?: FluxNodeActClass;
  };
  readonly proofTree: ContrastiveProofTree;
  readonly recordedAtMs: number;
};

/** Result returned by `SymbolicOfflineVerifierPort`. */
export type SymbolicOfflineVerificationResult = {
  readonly ok: boolean;
  readonly reason?: string;
  readonly failedStepIndex?: number;
  readonly checkedSteps?: number;
  readonly summary?: string;
};

/** Port validating captured exploration/repair recordings in the Offline State Engine. */
export type SymbolicOfflineVerifierPort = (
  recordings: readonly SymbolicFluxNodeTraceRecording[]
) => Promise<SymbolicOfflineVerificationResult> | SymbolicOfflineVerificationResult;

/** Result returned by `SymbolicReplayPort.replay`. */
export type SymbolicReplayResult =
  | {
      readonly ok: true;
      readonly needsRepair?: boolean;
      readonly dataReturned?: readonly JsonValue[];
      readonly finalView?: EnvironmentView;
    }
  | {
      readonly ok: false;
      readonly needsRepair?: boolean;
      readonly reason: string;
    };

/** Port attempting native replay of a previously saved Flow before symbolic exploration. */
export type SymbolicReplayPort = {
  readonly replay: () => Promise<SymbolicReplayResult> | SymbolicReplayResult;
};

/** Plain status describing how the Offline Engine gate resolved for this run. */
export type SymbolicOfflineGateOutcome =
  | {
      readonly status: "verified";
      readonly checkedRecordings: number;
      readonly summary?: string;
    }
  | {
      readonly status: "failed";
      readonly reason: string;
      readonly failedStepIndex?: number;
    }
  | {
      readonly status: "disabled_by_setting";
      readonly reason: string;
    }
  | {
      readonly status: "skipped_clean_replay";
      readonly reason: string;
    }
  | {
      readonly status: "skipped_no_recordings";
      readonly reason: string;
    }
  | {
      readonly status: "skipped_run_incomplete";
      readonly reason: string;
    };

/** Terminal status of a symbolic FluxNode run. */
export type SymbolicRunStatus =
  | "achieved"
  | "knowledge_gap"
  | "waiting_for_person"
  | "permission_refused"
  | "failed";

/** Execution path taken by a symbolic FluxNode run. */
export type SymbolicRunPath = "replayed" | "explored" | "repaired";

/** Exact machine-readable ending code for a symbolic FluxNode run. */
export type SymbolicEndingCode =
  | "achieved"
  | "knowledge_gap"
  | "cycle_detected"
  | "waiting_for_person"
  | "permission_refused"
  | "double_lasting_act_refused"
  | "exact_repeat_unchanged_state"
  | "short_cycle_detected"
  | "offline_engine_failed"
  | "action_dispatch_failed"
  | "goal_refuted"
  | "target_ref_unresolved";

/** Optional step-decision hook (defaults to `decideNextSymbolicStep`). */
export type SymbolicStepDecider = (input: ResolveSymbolicStepInput) => SymbolicDecision;

/** Full input accepted by `runSymbolicFluxNode`. */
export type SymbolicFluxNodeRunInput = {
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  readonly goal: GoalSpec;
  readonly options?: FluxNodeOptions;
  readonly getView: () => Promise<EnvironmentView> | EnvironmentView;
  readonly dispatch: SymbolicActionDispatchPort;
  readonly savedReplay?: SymbolicReplayPort;
  readonly onLastingPermission?: SymbolicLastingPermissionPort;
  readonly verifyOffline?: SymbolicOfflineVerifierPort;
  readonly onSaveRecording?: (
    recordings: readonly SymbolicFluxNodeTraceRecording[]
  ) => Promise<void> | void;
  readonly repeatGuardConfig?: SymbolicRepeatGuardConfig;
  readonly repeatGuard?: SymbolicRepeatGuard;
  readonly actScope?: SymbolicActScope;
  readonly decideStep?: SymbolicStepDecider;
  readonly teacherPort?: KnowledgeGapTeacherPort;
  readonly gapRecordings?: readonly SymbolicFluxNodeTraceRecording[];
  readonly onGapResolution?: (resolution: KnowledgeGapResolution) => void | Promise<void>;
  readonly clock?: () => number;
};

/** Full outcome returned by `runSymbolicFluxNode`. */
export type SymbolicFluxNodeRunOutcome = {
  readonly status: SymbolicRunStatus;
  readonly endingCode: SymbolicEndingCode;
  readonly path: SymbolicRunPath;
  readonly reasoningDecisions: number;
  readonly llmCalls: number;
  readonly teacherCalls?: number;
  readonly teacherResolutions?: number;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[];
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly dataReturned: readonly JsonValue[];
  readonly offline: SymbolicOfflineGateOutcome;
  readonly reason?: string;
  readonly gap?: KnowledgeGap;
  readonly cycleDetected?: boolean;
  readonly finalView?: EnvironmentView;
  readonly sourceDataEndIndex?: number;
  readonly repeatGuardRefusal?: Extract<SymbolicRepeatGuardVerdict, { readonly allowed: false }>;
  readonly permissionRefusal?: Extract<
    SymbolicPermissionAuthorizationResult,
    { readonly allowed: false }
  >;
};

/** Default ports/configuration accepted by `createSymbolicFluxNodeDriver`. */
export type SymbolicFluxNodeDriverDefaults = {
  readonly options?: FluxNodeOptions;
  readonly onLastingPermission?: SymbolicLastingPermissionPort;
  readonly verifyOffline?: SymbolicOfflineVerifierPort;
  readonly repeatGuardConfig?: SymbolicRepeatGuardConfig;
  readonly clock?: () => number;
};

/** Reusable driver handle returned by `createSymbolicFluxNodeDriver`. */
export type SymbolicFluxNodeDriver = {
  readonly run: (input: SymbolicFluxNodeRunInput) => Promise<SymbolicFluxNodeRunOutcome>;
};
