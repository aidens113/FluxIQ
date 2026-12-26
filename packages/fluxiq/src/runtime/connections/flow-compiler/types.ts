import type { ActionSafetyLevel, ViewStateDiff } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type {
  Environment,
  EnvironmentActions,
  EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFlowDefinition } from "../../../flows/authoring/dsl/index.ts";
import type { EnvironmentNodeIdentityRecord } from "../../environment-nodes/index.ts";

/**
 * Deterministic structural disambiguator attached when base target identity attributes
 * match multiple visible nodes (e.g. duplicate responsive controls).
 * Never stores raw client `ref` values or secret attributes.
 */
export type StepTargetDisambiguator = {
  /** Minimal sanitized ancestor identity records ordered nearest-parent-first. */
  readonly ancestorIdentityRecords?: readonly EnvironmentNodeIdentityRecord[];
  /** 0-based index among candidates matching base + ancestor identity in canonical view order. */
  readonly occurrenceIndex?: number;
  /** Tied candidate count observed at compile time for fail-closed count checking. */
  readonly expectedMatchCount?: number;
};

/** Combined target identity record and optional structural disambiguator for a compiled step. */
export type StepTargetSpec = {
  readonly targetIdentityRecord: EnvironmentNodeIdentityRecord;
  readonly disambiguator?: StepTargetDisambiguator;
};

/**
 * One verified symbolic step captured from a trace for declarative Flow compilation.
 * Holds only neutral node identity attributes and non-secret parameters — never raw
 * client `ref` values or secret payloads.
 */
export type SymbolicRecordedStep = {
  readonly stepIndex: number;
  readonly action: string;
  readonly targetIdentityRecord?: EnvironmentNodeIdentityRecord;
  readonly targetDisambiguator?: StepTargetDisambiguator;
  readonly targetParamName?: string;
  readonly paramsWithoutSecrets: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly expectedDiff?: ViewStateDiff;
  readonly beforeViewSignature: string;
  readonly afterViewSignature: string;
  readonly label?: string;
};

/** Input accepted by `compileSymbolicTraceToFlow`. */
export type CompileSymbolicTraceInput<A extends EnvironmentActions = EnvironmentActions> = {
  readonly flowId: string;
  readonly name: string;
  readonly environment: Environment<A>;
  readonly steps: readonly SymbolicRecordedStep[];
  /** Optional pre-step views indexed by step position for duplicate-target disambiguation. */
  readonly beforeViews?: readonly (EnvironmentView | undefined)[];
  readonly inputNames?: readonly string[];
  readonly secretParamNames?: readonly string[];
  readonly description?: string;
};

/** Compiled declarative Flow paired with its sanitized symbolic steps and canonical SHA-256 digest. */
export type CompiledSymbolicFlow = {
  readonly flowId: string;
  readonly name: string;
  readonly environmentId: string;
  readonly steps: readonly SymbolicRecordedStep[];
  readonly definition: AutomationStudioFlowDefinition;
  readonly digest: string;
};

/** One recorded chronological sequence of EnvironmentView snapshots used by offline verification. */
export type OfflineFlowRecording = {
  readonly recordingId: string;
  readonly views: readonly EnvironmentView[];
  readonly dataReturnedByStep?: Readonly<Record<number, JsonValue>>;
};

/** Either a single chronological snapshot sequence or one or more named recordings. */
export type OfflineFlowRecordingInput =
  | readonly EnvironmentView[]
  | readonly OfflineFlowRecording[];

/** Machine-readable issue codes emitted by `verifyCompiledFlowOffline`. */
export type OfflineFlowVerificationIssueCode =
  | "environment_mismatch"
  | "empty_recordings"
  | "missing_recording_view"
  | "undeclared_action"
  | "target_not_found"
  | "target_ambiguous"
  | "target_disabled"
  | "action_not_offered"
  | "safety_mismatch"
  | "invalid_params"
  | "transition_mismatch"
  | "secret_or_ref_leak";

/** Single verification diagnostic produced during offline Flow replay. */
export type OfflineFlowVerificationIssue = {
  readonly code: OfflineFlowVerificationIssueCode;
  readonly recordingId?: string;
  readonly stepIndex?: number;
  readonly message: string;
};

/** Per-step offline verification summary for one recording. */
export type OfflineFlowStepVerification = {
  readonly recordingId: string;
  readonly stepIndex: number;
  readonly action: string;
  readonly ok: boolean;
  readonly matchedScore?: number;
  readonly issues: readonly OfflineFlowVerificationIssue[];
};

/** Aggregate deterministic offline verification result across all supplied recordings. */
export type OfflineFlowVerificationResult = {
  readonly ok: boolean;
  readonly flowId: string;
  readonly flowDigest: string;
  readonly recordingsChecked: number;
  readonly stepsVerified: number;
  readonly stepResults: readonly OfflineFlowStepVerification[];
  readonly issues: readonly OfflineFlowVerificationIssue[];
};

/** Input accepted by `verifyCompiledFlowOffline`. */
export type VerifyCompiledFlowOfflineInput<A extends EnvironmentActions = EnvironmentActions> = {
  readonly flow: CompiledSymbolicFlow;
  readonly recordings: OfflineFlowRecordingInput;
  readonly environment: Environment<A>;
};

/** Concrete action dispatch payload issued during native-speed Flow replay. */
export type SymbolicFlowDispatchCall = {
  readonly stepIndex: number;
  readonly action: string;
  readonly params: JsonObject;
  readonly safety: ActionSafetyLevel;
  readonly requiresPermission: boolean;
};

/** Result returned by a client action dispatcher during compiled Flow replay. */
export type SymbolicFlowDispatchResult = {
  readonly ok: boolean;
  readonly view?: EnvironmentView;
  readonly data?: JsonValue;
  readonly error?: string;
};

/** Action dispatch callback invoked by `replayCompiledSymbolicFlow`. */
export type SymbolicFlowActionDispatch = (
  call: SymbolicFlowDispatchCall
) => SymbolicFlowDispatchResult | Promise<SymbolicFlowDispatchResult>;

/** Input accepted by `replayCompiledSymbolicFlow`. */
export type ReplayCompiledSymbolicFlowInput<A extends EnvironmentActions = EnvironmentActions> = {
  readonly flow: CompiledSymbolicFlow;
  readonly environment: Environment<A>;
  readonly dispatch: SymbolicFlowActionDispatch;
  readonly captureView: () => EnvironmentView | Promise<EnvironmentView>;
  readonly allowLasting?: boolean;
};

/** Per-step execution record emitted by `replayCompiledSymbolicFlow`. */
export type ReplayStepOutcome = {
  readonly stepIndex: number;
  readonly action: string;
  readonly ok: boolean;
  readonly matchedScore?: number;
  readonly data?: JsonValue;
  readonly beforeViewSignature: string;
  readonly afterViewSignature?: string;
  readonly error?: string;
};

/** Terminal status returned by `replayCompiledSymbolicFlow`. */
export type ReplayCompiledSymbolicFlowStatus =
  | "completed"
  | "permission_required"
  | "target_resolution_failed"
  | "action_not_offered"
  | "dispatch_failed"
  | "environment_mismatch";

/** Aggregate result of replaying a compiled symbolic Flow with zero reasoning decisions. */
export type ReplayCompiledSymbolicFlowResult = {
  readonly ok: boolean;
  readonly status: ReplayCompiledSymbolicFlowStatus;
  readonly flowId: string;
  readonly flowDigest: string;
  readonly reasoningDecisions: 0;
  readonly stepsExecuted: number;
  readonly stepOutcomes: readonly ReplayStepOutcome[];
  readonly dataReturned: readonly JsonValue[];
  readonly finalView?: EnvironmentView;
  readonly error?: string;
};
