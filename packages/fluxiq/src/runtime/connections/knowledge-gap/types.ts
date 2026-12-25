import type {
  ActionSafetyLevel,
  ConditionClause,
  ContrastiveProofTree,
  ContrastiveRunnerUp,
  GoalSpec,
  KnowledgeGap,
  KnowledgeGapKind,
  TransitionActionSpec,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeTeacherOnGapMode } from "@fluxiq/contracts/fluxnode";
import type { SymbolicFluxNodeTraceRecording } from "../adapter/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";

/** Inputs for classifying an open-world symbolic `KnowledgeGap`. */
export type DiagnoseKnowledgeGapInput = {
  readonly goal: GoalSpec;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly proofTree?: ContrastiveProofTree;
  readonly unexpectedDiff?: ViewStateDiff;
  readonly actionAttempted?: TransitionActionSpec;
  readonly environment?: Environment;
  readonly stepIndex?: number;
  readonly detectedAtMs?: number;
};

/** Inputs for searching past offline trace recordings before probing or escalating. */
export type FindActionInRecordingsInput = {
  readonly gap: KnowledgeGap;
  readonly workingMemory: WorkingMemoryState;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[];
  readonly environment?: Environment;
  readonly knowledgeBase?: CompiledKnowledgeBase;
};

/** Action candidate recovered from a prior verified trace recording at zero live cost. */
export type RecordingLookupMatch = {
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly actionKey: string;
  readonly recordingStepIndex: number;
  readonly matchKind: "state_signature" | "node_attributes";
  readonly matchedAttributeCount: number;
  readonly rationale: string;
};

/** Inputs for fail-closed selection of a safe exploratory probe action. */
export type SelectSafeProbeInput = {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly knowledgeBase?: CompiledKnowledgeBase;
};

/** Fail-closed safe probe candidate cleared against `explorable`, `lasting`, `consequences`, and `lastingAct`. */
export type SafeProbeCandidate = {
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly actionKey: string;
  readonly probeKey: string;
  readonly rationale: string;
};

/** Strictly ref-free and secret-free summary of one visible node shown to an external teacher. */
export type KnowledgeGapTeacherNodeSummary = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly childIds: readonly string[];
  readonly attributes: Readonly<Record<string, JsonValue>>;
  readonly actions: readonly string[];
};

/** Declared environment action metadata shown to an external teacher. */
export type KnowledgeGapTeacherActionSummary = {
  readonly name: string;
  readonly description: string;
  readonly returns: "view" | "data";
  readonly lasting?: string;
};

/** Contrastive summary of a competing symbolic rule that did not fire. */
export type KnowledgeGapTeacherRunnerUpSummary = {
  readonly ruleId: string;
  readonly ruleKind: ContrastiveRunnerUp["ruleKind"];
  readonly layer: ContrastiveRunnerUp["layer"];
  readonly evidenceGrade: ContrastiveRunnerUp["evidenceGrade"];
  readonly reason: ContrastiveRunnerUp["reason"];
  readonly failedConditions?: readonly ConditionClause[];
  readonly detail?: string;
};

/** Strictly ref-free and secret-free narrow request sent to an injected Teacher-on-Gap port. */
export type KnowledgeGapTeacherRequest = {
  readonly environmentId: string;
  readonly environmentTitle: string;
  readonly stepIndex: number;
  readonly snapshotId: string;
  readonly stateSignature: string;
  readonly goal: GoalSpec;
  readonly gap: KnowledgeGap;
  readonly context: Readonly<Record<string, string>>;
  readonly nodes: readonly KnowledgeGapTeacherNodeSummary[];
  readonly availableActions: readonly KnowledgeGapTeacherActionSummary[];
  readonly contrastiveRunnerUps: readonly KnowledgeGapTeacherRunnerUpSummary[];
};

/** Structured response returned by an injected `KnowledgeGapTeacherPort`. */
export type KnowledgeGapTeacherProposal =
  | {
      readonly status: "proposed";
      readonly action: string;
      readonly targetNodeId?: string;
      readonly params?: Readonly<Record<string, JsonValue>>;
      readonly rationale?: string;
    }
  | {
      readonly status: "declined";
      readonly reason: string;
    };

/** Injected external teacher port consulted only when `teacherOnGap === "auto"`. */
export type KnowledgeGapTeacherPort = {
  readonly proposeResolution: (
    request: KnowledgeGapTeacherRequest
  ) => Promise<KnowledgeGapTeacherProposal> | KnowledgeGapTeacherProposal;
};

/** One visible action option surfaced to a person when automation pauses for guidance. */
export type KnowledgeGapPersonOption = {
  readonly action: string;
  readonly targetNodeId?: string;
  readonly targetLabel?: string;
  readonly isLasting: boolean;
  readonly description: string;
};

/** Plain-language pause prompt explaining an unresolved knowledge gap and visible choices. */
export type KnowledgeGapPersonQuestion = {
  readonly gapId: string;
  readonly gapKind: KnowledgeGapKind;
  readonly stepIndex: number;
  readonly summary: string;
  readonly explanation: string;
  readonly prompt: string;
  readonly options: readonly KnowledgeGapPersonOption[];
  readonly reasonForPause: string;
};

/** Source that resolved a knowledge gap along the deterministic escalation chain. */
export type KnowledgeGapResolutionSource = "offline_recording" | "safe_probe" | "teacher";

/** Outcome of running deterministic knowledge-gap resolution. */
export type KnowledgeGapResolution =
  | {
      readonly status: "resolved";
      readonly source: "offline_recording";
      readonly action: string;
      readonly targetNodeId?: string;
      readonly params: Readonly<Record<string, JsonValue>>;
      readonly safety: ActionSafetyLevel;
      readonly actionKey: string;
      readonly recordingStepIndex: number;
      readonly matchKind: "state_signature" | "node_attributes";
      readonly rationale: string;
    }
  | {
      readonly status: "resolved";
      readonly source: "safe_probe";
      readonly action: string;
      readonly targetNodeId?: string;
      readonly params: Readonly<Record<string, JsonValue>>;
      readonly safety: ActionSafetyLevel;
      readonly actionKey: string;
      readonly probeKey: string;
      readonly rationale: string;
    }
  | {
      readonly status: "resolved";
      readonly source: "teacher";
      readonly action: string;
      readonly targetNodeId?: string;
      readonly params: Readonly<Record<string, JsonValue>>;
      readonly safety: ActionSafetyLevel;
      readonly actionKey: string;
      readonly request: KnowledgeGapTeacherRequest;
      readonly rationale?: string;
    }
  | {
      readonly status: "waiting_for_person";
      readonly gap: KnowledgeGap;
      readonly question: KnowledgeGapPersonQuestion;
      readonly teacherAttempted: boolean;
      readonly teacherDeclineReason?: string;
      readonly invalidProposalReason?: string;
    };

/** Full input accepted by `resolveKnowledgeGap`. */
export type ResolveKnowledgeGapInput = {
  readonly gap: KnowledgeGap;
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly recordings?: readonly SymbolicFluxNodeTraceRecording[];
  readonly triedProbeKeys?: ReadonlySet<string>;
  readonly teacherOnGap: FluxNodeTeacherOnGapMode;
  readonly teacherPort?: KnowledgeGapTeacherPort;
  readonly proofTree?: ContrastiveProofTree;
  /** Consecutive safe probes executed with no state or rule progress in this solve loop. */
  readonly consecutiveNoProgressProbes?: number;
  /** Bound on consecutive no-progress safe probes before escalating to teacher or person. */
  readonly maxConsecutiveNoProgressProbes?: number;
};
