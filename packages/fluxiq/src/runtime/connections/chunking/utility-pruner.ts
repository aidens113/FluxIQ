import { serializeCanonicalJson, type ConditionClause, type MethodRule } from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";

/** Per-chunk runtime utility telemetry tracked outside deterministic decision proof hashes. */
export type ChunkUtilityMetrics = {
  readonly chunkId: string;
  readonly fires: number;
  readonly successes: number;
  readonly failures: number;
  readonly totalSavedEvaluations: number;
  readonly avgSavedEvaluations: number;
  readonly matchCostScore: number;
  readonly lastUsedMs: number;
};

/** One observed chunk firing outcome recorded into `ChunkUtilityTracker`. */
export type ChunkUtilityRecordInput = {
  readonly chunkId: string;
  readonly succeeded: boolean;
  readonly savedEvaluations: number;
  readonly matchCostScore?: number;
  readonly recordedAtMs?: number;
};

/** Side-table utility tracker preventing Soar's swamping slowdown across growing chunk stores. */
export type ChunkUtilityTracker = {
  readonly record: (input: ChunkUtilityRecordInput) => ChunkUtilityMetrics;
  readonly get: (chunkId: string) => ChunkUtilityMetrics | undefined;
  readonly snapshot: () => ReadonlyMap<string, ChunkUtilityMetrics>;
  readonly size: () => number;
  readonly clear: () => void;
};

/** Options for `pruneDominatedChunks`. */
export type PruneDominatedChunksInput = {
  readonly chunks: readonly MethodRule[];
  readonly metrics: ReadonlyMap<string, ChunkUtilityMetrics>;
  /** Minimum observed fires before a zero-success or non-positive-savings chunk is pruned. */
  readonly minFiresForZeroUtilityPrune?: number;
  /** When true, also prunes chunks with zero recorded fires during offline compaction. */
  readonly pruneUnfired?: boolean;
};

/** Diagnostic record explaining why one chunk was pruned. */
export type PrunedChunkEntry = {
  readonly chunkId: string;
  readonly reason: "zero_utility" | "dominated";
  readonly dominatedByChunkId?: string;
  readonly details: string;
};

/** Result of utility and dominance pruning over a set of `MethodRule` chunks. */
export type PruneDominatedChunksResult = {
  readonly kept: readonly MethodRule[];
  readonly pruned: readonly PrunedChunkEntry[];
};

const PRECISION_FACTOR = 10_000;

function roundScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * PRECISION_FACTOR) / PRECISION_FACTOR;
}

function defaultMatchCostScore(chunk: MethodRule): number {
  return roundScore(chunk.when.length + chunk.steps.length * 0.5);
}

function clauseSignature(clause: ConditionClause): string {
  return serializeCanonicalJson({
    atom: clause.atom,
    expectedTruth: clause.expectedTruth ?? "true"
  });
}

function isPreconditionSubset(general: MethodRule, specific: MethodRule): boolean {
  const specificSet = new Set(specific.when.map(clauseSignature));
  for (const clause of general.when) {
    if (!specificSet.has(clauseSignature(clause))) {
      return false;
    }
  }
  return true;
}

/**
 * Creates a mutable side-table tracker for per-chunk utility metrics
 * (`fires`, `successes`, `avgSavedEvaluations`, `matchCostScore`).
 * Stored outside `ContrastiveProofTree` hashes so telemetry never perturbs deterministic replay.
 */
export function createChunkUtilityTracker(): ChunkUtilityTracker {
  const entries = new Map<string, ChunkUtilityMetrics>();

  function record(input: ChunkUtilityRecordInput): ChunkUtilityMetrics {
    const previous = entries.get(input.chunkId);
    const fires = (previous?.fires ?? 0) + 1;
    const successes = (previous?.successes ?? 0) + (input.succeeded ? 1 : 0);
    const failures = (previous?.failures ?? 0) + (input.succeeded ? 0 : 1);
    const totalSavedEvaluations = (previous?.totalSavedEvaluations ?? 0) + input.savedEvaluations;
    const avgSavedEvaluations = roundScore(totalSavedEvaluations / fires);
    const matchCostScore =
      input.matchCostScore !== undefined
        ? roundScore(input.matchCostScore)
        : previous?.matchCostScore ?? 1;
    const lastUsedMs = Math.max(previous?.lastUsedMs ?? 0, input.recordedAtMs ?? 0);

    const updated: ChunkUtilityMetrics = {
      chunkId: input.chunkId,
      fires,
      successes,
      failures,
      totalSavedEvaluations,
      avgSavedEvaluations,
      matchCostScore,
      lastUsedMs
    };
    entries.set(input.chunkId, updated);
    return updated;
  }

  return {
    record,
    get: (chunkId: string) => entries.get(chunkId),
    snapshot: () => new Map(entries),
    size: () => entries.size,
    clear: () => entries.clear()
  };
}

function getEffectiveStats(
  chunk: MethodRule,
  metrics: ReadonlyMap<string, ChunkUtilityMetrics>
): {
  readonly successRate: number;
  readonly avgSavedEvaluations: number;
  readonly matchCostScore: number;
} {
  const metric = metrics.get(chunk.id);
  if (metric === undefined || metric.fires === 0) {
    return {
      successRate: 0.5,
      avgSavedEvaluations: 0,
      matchCostScore: defaultMatchCostScore(chunk)
    };
  }
  return {
    successRate: metric.successes / metric.fires,
    avgSavedEvaluations: metric.avgSavedEvaluations,
    matchCostScore: metric.matchCostScore
  };
}

function strictlyDominates(
  better: MethodRule,
  worse: MethodRule,
  metrics: ReadonlyMap<string, ChunkUtilityMetrics>
): boolean {
  if (better.id === worse.id) return false;
  if (!isPreconditionSubset(better, worse)) return false;

  const statsA = getEffectiveStats(better, metrics);
  const statsB = getEffectiveStats(worse, metrics);

  const notWorse =
    statsA.successRate >= statsB.successRate &&
    statsA.avgSavedEvaluations >= statsB.avgSavedEvaluations &&
    statsA.matchCostScore <= statsB.matchCostScore;
  if (!notWorse) return false;

  const strictlyBetter =
    statsA.successRate > statsB.successRate ||
    statsA.avgSavedEvaluations > statsB.avgSavedEvaluations ||
    statsA.matchCostScore < statsB.matchCostScore;
  if (strictlyBetter) return true;

  // Identical utility metrics: break exact-precondition duplicates deterministically by canonical ID.
  if (isPreconditionSubset(worse, better)) {
    return compareCodeUnits(better.id, worse.id) < 0;
  }
  return false;
}

/**
 * Prunes zero-utility and strictly dominated `MethodRule` chunks sharing the same goal signature
 * so indexed rule matching stays compact and avoids Soar's swamping slowdown.
 */
export function pruneDominatedChunks(
  input: PruneDominatedChunksInput
): PruneDominatedChunksResult {
  const minFires = Math.max(1, Math.floor(input.minFiresForZeroUtilityPrune ?? 1));
  const pruneUnfired = input.pruneUnfired === true;
  const pruned: PrunedChunkEntry[] = [];
  const survivorsByGoal = new Map<string, MethodRule[]>();

  // Pass 1: Remove explicitly zero-utility (and optionally unfired) chunks.
  for (const chunk of input.chunks) {
    const metric = input.metrics.get(chunk.id);
    if (metric === undefined || metric.fires === 0) {
      if (pruneUnfired) {
        pruned.push({
          chunkId: chunk.id,
          reason: "zero_utility",
          details: "Chunk recorded zero fires during evaluation window."
        });
        continue;
      }
    } else if (
      metric.fires >= minFires &&
      (metric.successes === 0 || metric.avgSavedEvaluations <= 0)
    ) {
      pruned.push({
        chunkId: chunk.id,
        reason: "zero_utility",
        details: `Zero/negative utility across ${String(metric.fires)} fire(s) (successes=${String(metric.successes)}, avgSavedEvaluations=${String(metric.avgSavedEvaluations)}).`
      });
      continue;
    }

    const goalKey = serializeCanonicalJson(chunk.goal);
    const bucket = survivorsByGoal.get(goalKey);
    if (bucket !== undefined) bucket.push(chunk);
    else survivorsByGoal.set(goalKey, [chunk]);
  }

  // Pass 2: Within each goal signature, prune chunks strictly dominated by another surviving chunk.
  const kept: MethodRule[] = [];
  for (const goalKey of [...survivorsByGoal.keys()].sort(compareCodeUnits)) {
    const bucket = survivorsByGoal.get(goalKey)!;
    bucket.sort((left, right) => compareCodeUnits(left.id, right.id));

    for (const candidate of bucket) {
      const dominator = bucket.find(
        (other) =>
          other.enabled !== false && strictlyDominates(other, candidate, input.metrics)
      );
      if (dominator !== undefined) {
        pruned.push({
          chunkId: candidate.id,
          reason: "dominated",
          dominatedByChunkId: dominator.id,
          details: `Strictly dominated on goal ${goalKey} by "${dominator.id}".`
        });
      } else {
        kept.push(candidate);
      }
    }
  }

  kept.sort((left, right) => compareCodeUnits(left.id, right.id));
  pruned.sort((left, right) => compareCodeUnits(left.chunkId, right.chunkId));

  return { kept, pruned };
}
