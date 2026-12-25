import type {
  ActionSafetyLevel,
  ContrastiveProofTree,
  DerivationStep
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { DerivedFact, InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type {
  SymbolicFluxNodeRunInput,
  SymbolicFluxNodeRunOutcome,
  SymbolicFluxNodeTraceRecording,
  SymbolicOfflineGateOutcome,
  SymbolicRunPath
} from "./types.ts";

/** Maximum recoverable read-only dispatch failures tolerated before aborting a run. */
export const MAX_RECOVERABLE_DISPATCH_FAILURES = 3;

const HARD_BLOCK_DISPATCH_ERROR_PATTERN = /captcha_blocked|auth|permission|forbidden/i;
const EMPTY_LIST: readonly never[] = Object.freeze([]);
const EMPTY_RECORD: Readonly<Record<string, JsonValue>> = Object.freeze({});
const EMPTY_DERIVED_MAP: ReadonlyMap<string, readonly DerivedFact[]> = new Map();
const EMPTY_DERIVATION_MAP: ReadonlyMap<string, DerivationStep> = new Map();

/** Creates an empty InferenceState snapshot when a caller supplies a custom `decideStep` with an empty KB. */
export function createEmptyInferenceState(
  kb: CompiledKnowledgeBase,
  workingMemory: WorkingMemoryState,
  inputBindings?: Readonly<Record<string, JsonValue>>
): InferenceState {
  return {
    snapshotId: workingMemory.snapshotId,
    modelDigest: kb.modelDigest,
    stepIndex: workingMemory.stepIndex,
    derivedFacts: EMPTY_LIST,
    derivedFactsByPredicate: EMPTY_DERIVED_MAP,
    derivationSteps: EMPTY_LIST,
    derivationByFactId: EMPTY_DERIVATION_MAP,
    extraFacts: EMPTY_LIST,
    inputBindings: inputBindings !== undefined ? Object.freeze({ ...inputBindings }) : EMPTY_RECORD,
    kb
  };
}

/** Runs the mandatory Offline Engine verification gate for exploration/repair recordings. */
export async function runOfflineEngineGate(
  input: SymbolicFluxNodeRunInput,
  recordings: readonly SymbolicFluxNodeTraceRecording[],
  recordingsEnabled: boolean,
  offlineEngineEnabled: boolean
): Promise<SymbolicOfflineGateOutcome> {
  if (!offlineEngineEnabled) {
    return {
      status: "disabled_by_setting",
      reason: "Offline engine disabled explicitly by FluxNode option (offlineEngine: false)."
    };
  }

  if (recordings.length === 0) {
    return {
      status: "skipped_no_recordings",
      reason: recordingsEnabled
        ? "Goal was already satisfied on the initial view with zero actions recorded."
        : "Recordings disabled by FluxNode option (recordings: false); no recordings available for offline verification."
    };
  }

  if (input.verifyOffline === undefined) {
    return {
      status: "failed",
      reason:
        "Offline engine is enabled and exploration/repair recordings exist, but no verifyOffline port was supplied."
    };
  }

  const verification = await input.verifyOffline(recordings);
  if (!verification.ok) {
    return {
      status: "failed",
      reason: verification.reason ?? "Offline state engine verification failed.",
      ...(verification.failedStepIndex !== undefined
        ? { failedStepIndex: verification.failedStepIndex }
        : {})
    };
  }

  return {
    status: "verified",
    checkedRecordings: verification.checkedSteps ?? recordings.length,
    ...(verification.summary !== undefined ? { summary: verification.summary } : {})
  };
}

/** Returns true when a dispatch error indicates a hard access or policy block that must abort immediately. */
export function isHardBlockDispatchError(error: string | undefined): boolean {
  return error !== undefined && HARD_BLOCK_DISPATCH_ERROR_PATTERN.test(error);
}

/**
 * Returns true when a failed dispatch is a non-probe `read_only` action whose error is not a
 * hard block and the run has remaining recovery attempts under `MAX_RECOVERABLE_DISPATCH_FAILURES`.
 */
export function isRecoverableReadOnlyDispatchFailure(params: {
  readonly safety: ActionSafetyLevel;
  readonly isSafeProbe: boolean;
  readonly error: string | undefined;
  readonly priorRecoverableFailures: number;
}): boolean {
  if (params.isSafeProbe) return false;
  if (params.safety !== "read_only") return false;
  if (isHardBlockDispatchError(params.error)) return false;
  return params.priorRecoverableFailures < MAX_RECOVERABLE_DISPATCH_FAILURES;
}

/** Constructs the standard failed `action_dispatch_failed` run outcome. */
export function buildActionDispatchFailedOutcome(params: {
  readonly path: SymbolicRunPath;
  readonly reasoningDecisions: number;
  readonly llmCalls: number;
  readonly teacherCalls: number;
  readonly teacherResolutions: number;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[];
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly dataReturned: readonly JsonValue[];
  readonly reason: string;
  readonly finalView: EnvironmentView;
}): SymbolicFluxNodeRunOutcome {
  return {
    status: "failed",
    endingCode: "action_dispatch_failed",
    path: params.path,
    reasoningDecisions: params.reasoningDecisions,
    llmCalls: params.llmCalls,
    teacherCalls: params.teacherCalls,
    teacherResolutions: params.teacherResolutions,
    recordings: params.recordings,
    proofTrees: params.proofTrees,
    dataReturned: params.dataReturned,
    offline: {
      status: "skipped_run_incomplete",
      reason: "Environment action dispatch failed before goal completion."
    },
    reason: params.reason,
    finalView: params.finalView
  };
}
