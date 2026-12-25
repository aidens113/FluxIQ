import type {
  ConnectionRule,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { SliceManifest } from "./slice-completeness.ts";
import type { CompiledKnowledgeBase } from "./types.ts";

/**
 * Budget limiting ONLY bounded heuristic/advisory expansion.
 * Exact safety/risk lookups, active triggered rules, grounding tokens, currency symbols,
 * active `is_a` ancestor closures, and bound rule-body facts are always unbudgeted.
 */
export type WorkingSetBudget = {
  readonly maxAdvisoryFacts: number;
  readonly maxActivationHops: number;
  readonly maxAdvisorySeeds?: number;
};

/** One exposed node attribute string supplied to Phase 1 grounding materialization. */
export type ViewNodeTextInput = {
  readonly nodeId: string;
  readonly attribute: string;
  readonly text: string;
};

/** Request passed to `KBQueryProvider.materializeWorkingSet` for one environment snapshot. */
export type MaterializeWorkingSetInput = {
  readonly environment: Environment;
  readonly viewNodeTexts: readonly ViewNodeTextInput[];
  readonly offeredActions: readonly string[];
  readonly viewContextValues: readonly string[];
  readonly goal: GoalSpec;
  readonly previousSliceHints?: readonly string[];
  readonly budget: WorkingSetBudget;
};

/** Exact point-lookup descriptor for unbudgeted fact queries. */
export type FactLookupKey = {
  readonly predicate: string;
  readonly arg0?: FactTerm;
  readonly arg1?: FactTerm;
};

/** Exact safety/risk classification resolved via `action_alias` -> `action_risk`. */
export type ActionRiskClassification = {
  readonly actionName: string;
  readonly concept: string;
  readonly risk: string;
  readonly requiresPermission: boolean;
  readonly factId?: string;
};

/**
 * Immutable, content-addressed working-set slice produced by Phase 1 retrieval.
 * Keeps `kb` directly compatible with synchronous inference and planner code while
 * isolating heuristic/advisory facts in `advisoryFacts` so they can never affect K3 soundness.
 */
export type SnapshotKnowledgeSlice = {
  readonly kb: CompiledKnowledgeBase;
  readonly manifest: SliceManifest;
  readonly advisoryFacts: readonly KnowledgeFact[];
  readonly isAtomComplete: (atom: FactAtom) => boolean;
};

/**
 * Storage-agnostic two-phase retrieval seam backing synchronous symbolic reasoning.
 * Implementations may wrap an in-memory `CompiledKnowledgeBase`, SQLite, or a native `@fluxiq/fxkm` store
 * with zero changes to inference or planner logic.
 */
export type KBQueryProvider = {
  readonly epoch: () => Promise<number>;
  materializeWorkingSet(input: MaterializeWorkingSetInput): Promise<SnapshotKnowledgeSlice>;
  lookupExactFacts(queries: readonly FactLookupKey[]): Promise<readonly KnowledgeFact[]>;
  lookupExactActionRisk(
    actionNames: readonly string[]
  ): Promise<ReadonlyMap<string, ActionRiskClassification>>;
  lookupRulesForIncrementalVerify(rule: ConnectionRule): Promise<readonly ConnectionRule[]>;
  checkIsA(child: string, ancestor: string): Promise<boolean>;
  close(): Promise<void>;
};
