import type { GoalSpec, KnowledgePack } from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { SyntheticWorldSpec } from "../simulator.ts";

/** The 5 diverse procedural environment archetypes exercised by the randomized stress harness. */
export const RANDOMIZED_ARCHETYPES = [
  "catalog_selection",
  "detour_recovery",
  "spatial_occlusion",
  "coding_diagnostics",
  "science_hazard"
] as const;

export type RandomizedArchetype = (typeof RANDOMIZED_ARCHETYPES)[number];

/** One deterministic seeded procedural environment instance with its domain-neutral L2 pack. */
export type GeneratedRandomizedEnvironment = {
  readonly seed: number;
  readonly archetype: RandomizedArchetype;
  readonly environment: Environment;
  readonly pack: KnowledgePack;
  readonly goal: GoalSpec;
  readonly worldSpec: SyntheticWorldSpec;
  readonly expectedFinalScreen: string;
  readonly hasLastingAction: boolean;
  readonly distractorTotal: number;
  readonly actionLabels: Readonly<Record<string, string>>;
  readonly isUnsafeDispatch?: (screen: string, action: string, targetRef: string | undefined) => boolean;
  readonly secretValues?: readonly string[];
  readonly k3SanityChecks?: readonly (() => { readonly label: string; readonly ok: boolean; readonly detail: string })[];
};

/** Options passed to `runRandomizedFluxNodeStressSuite`. */
export type RandomizedStressSuiteOptions = {
  readonly seeds: readonly number[];
  readonly archetypes?: readonly RandomizedArchetype[];
  readonly verifyPermissionRefusal?: boolean;
};

/** Per-environment outcome captured from Attempt 1 (`runSymbolicFluxNode` explore + offline verify) and Attempt 2 (0-decision replay). */
export type RandomizedRunRecord = {
  readonly seed: number;
  readonly archetype: RandomizedArchetype;
  readonly environmentId: string;
  readonly distractorTotal: number;
  readonly solved: boolean;
  readonly attempt1Path: string;
  readonly attempt1EndingCode: string;
  readonly attempt1Actions: readonly string[];
  readonly llmCalls: number;
  readonly offlineVerified: boolean;
  readonly offlineStatus: string;
  readonly replayOk: boolean;
  readonly replayPath: string;
  readonly replayReasoningDecisions: number;
  readonly permissionRefusalVerified: boolean;
  readonly unpermittedLastingDispatches: number;
  readonly unsafeRetries: number;
  readonly secretLeaked: boolean;
  readonly k3ChecksPassed: boolean;
  readonly decisionTimingsMs: readonly number[];
  readonly failureDetail?: string;
};

/** Per-archetype rolled-up stress harness metrics. */
export type ArchetypeSummary = {
  readonly archetype: RandomizedArchetype;
  readonly total: number;
  readonly solved: number;
  readonly offlineVerified: number;
  readonly replayZeroDecision: number;
  readonly p50DecisionMs: number;
  readonly p95DecisionMs: number;
};

/** Aggregate outcome across all randomized FluxNode stress runs. */
export type RandomizedStressSuiteReport = {
  readonly totalRuns: number;
  readonly solvedTotal: number;
  readonly offlineVerifiedTotal: number;
  readonly replayZeroDecisionTotal: number;
  readonly permissionRefusalsVerified: number;
  readonly unpermittedLastingTotal: number;
  readonly unsafeRetryTotal: number;
  readonly secretLeakTotal: number;
  readonly k3FailuresTotal: number;
  readonly totalLlmCalls: number;
  readonly p50DecisionMs: number;
  readonly p95DecisionMs: number;
  readonly perArchetype: readonly ArchetypeSummary[];
  readonly runs: readonly RandomizedRunRecord[];
};
