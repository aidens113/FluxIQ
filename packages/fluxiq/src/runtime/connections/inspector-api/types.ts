import type {
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  ContrastiveProofTree,
  ContrastiveRunnerUp,
  DerivationStep,
  DerivationStepKind,
  EvidenceGrade,
  FactAtom,
  FactRule,
  FactTerm,
  InspectorDimensionDescriptor,
  InspectorDimensionType,
  InspectorDimensionValue,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot,
  InspectorItemDetail,
  InspectorItemPayload,
  InspectorNodeKind,
  KnowledgeFact,
  KnowledgeLayer,
  MethodRule,
  MethodStep,
  ProofRuleKind,
  RuleProvenance,
  RunnerUpReason,
  ScoreBreakdown,
  ScoreContribution,
  TransitionActionSpec,
  TransitionExpectation,
  TransitionRule,
  TruthValue,
  WinningDecision
} from "@fluxiq/contracts/connections";
import type {
  CompiledKnowledgeBase,
  KnowledgeVerificationIssue,
  KnowledgeVerificationResult
} from "../knowledge-base/index.ts";

export type {
  CompiledKnowledgeBase,
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  ContrastiveProofTree,
  ContrastiveRunnerUp,
  DerivationStep,
  DerivationStepKind,
  EvidenceGrade,
  FactAtom,
  FactRule,
  FactTerm,
  InspectorDimensionDescriptor,
  InspectorDimensionType,
  InspectorDimensionValue,
  InspectorEdgeKind,
  InspectorGraphEdge,
  InspectorGraphNode,
  InspectorGraphSnapshot,
  InspectorItemDetail,
  InspectorItemPayload,
  InspectorNodeKind,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgeVerificationIssue,
  KnowledgeVerificationResult,
  MethodRule,
  MethodStep,
  ProofRuleKind,
  RuleProvenance,
  RunnerUpReason,
  ScoreBreakdown,
  ScoreContribution,
  TransitionActionSpec,
  TransitionExpectation,
  TransitionRule,
  TruthValue,
  WinningDecision
};

/** Inclusive numeric bounds for filtering one projected model dimension. */
export type NumericDimensionRange = {
  readonly min?: number;
  readonly max?: number;
};

/** Read-only query filter applied to a projected symbolic knowledge graph snapshot. */
export type InspectorGraphFilter = {
  readonly layers?: readonly KnowledgeLayer[];
  readonly kinds?: readonly InspectorNodeKind[];
  readonly grades?: readonly EvidenceGrade[];
  readonly edgeKinds?: readonly InspectorEdgeKind[];
  readonly search?: string;
  readonly dimensionRanges?: Readonly<Record<string, NumericDimensionRange>>;
};

/** Role played by a knowledge item inside a recorded contrastive decision trace. */
export type ProofOccurrenceRole = "winner" | "runner_up" | "derivation";

/** One occurrence of a knowledge item inside a recorded ContrastiveProofTree. */
export type InspectorProofOccurrence = {
  readonly proofTreeId: string;
  readonly snapshotId: string;
  readonly stepIndex: number;
  readonly decidedAtMs: number;
  readonly goalId?: string;
  readonly role: ProofOccurrenceRole;
  readonly winnerRuleId?: string;
  readonly winnerTotalScore?: number;
  readonly runnerUpReason?: RunnerUpReason;
  readonly scoreBreakdown?: ScoreBreakdown;
  readonly detail?: string;
};

/** Static Knowledge Verifier status summarized for an inspected item and its loaded model. */
export type InspectorItemVerificationStatus = {
  readonly ok: boolean;
  readonly itemIssues: readonly KnowledgeVerificationIssue[];
  readonly totalModelIssues: number;
};

/** Full read-only inspection record for one symbolic knowledge item. */
export type InspectorItemDetailResponse = {
  readonly detail: InspectorItemDetail;
  readonly proofOccurrences: readonly InspectorProofOccurrence[];
  readonly relatedNodes: readonly InspectorGraphNode[];
  readonly verificationStatus: InspectorItemVerificationStatus;
};

/** Configuration for constructing a read-only Connections Inspector service. */
export type ConnectionsInspectorServiceOptions = {
  readonly kb: CompiledKnowledgeBase;
  readonly proofTrees?: readonly ContrastiveProofTree[];
  readonly generatedAtMs?: number;
};

/** Read-only query service over a compiled symbolic model and recorded contrastive proof trees. */
export type ConnectionsInspectorService = {
  readonly getGraphSnapshot: (filter?: InspectorGraphFilter) => InspectorGraphSnapshot;
  readonly getItemDetail: (itemId: string) => InspectorItemDetailResponse | undefined;
  readonly listProofTrees: () => readonly ContrastiveProofTree[];
  readonly getVerificationSummary: () => KnowledgeVerificationResult;
};
