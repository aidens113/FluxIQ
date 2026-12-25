import { createHash } from "node:crypto";
import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, KnowledgeLayer } from "@fluxiq/contracts/connections";
import { compareCodeUnits, getLayerRank } from "./ranking.ts";

/** Canonical version tag identifying the working-set materialization policy. */
export const KB_SLICE_RETRIEVAL_POLICY_VERSION = "fluxiq.kb-slice.v1" as const;

/**
 * Pure deterministic computational built-ins that depend on zero KB facts and are therefore
 * unconditionally complete regardless of slice truncation.
 */
export const PURE_COMPUTE_BUILTIN_PREDICATES: ReadonlySet<string> = new Set([
  "math_eval",
  "unit_convert",
  "temporal_rel",
  "spatial_distance",
  "format_valid"
]);

/**
 * Soundness guarantee for a predicate inside a materialized `SnapshotKnowledgeSlice`:
 * - `"complete"`: every matching row across all mounted layers is present in the slice.
 * - `"complete_for_bound"`: complete only for specific `(predicate, boundArgs)` keys.
 * - `"truncated"`: budget-capped or advisory-only; `expectedTruth: "unknown"` MUST fail closed.
 */
export type PredicateCompleteness = "complete" | "complete_for_bound" | "truncated";

/** Content digest pinned to one mounted knowledge layer inside a slice manifest. */
export type MountedLayerDigest = {
  readonly layer: KnowledgeLayer;
  readonly packId: string;
  readonly digest: string;
};

/** Materialization counts recorded on a `SliceManifest`. */
export type SliceBudgetUsage = {
  readonly facts: number;
  readonly lexicon: number;
  readonly rules: number;
  readonly activationHops: number;
};

/** Frozen provenance and K3 completeness certificate attached to a `SnapshotKnowledgeSlice`. */
export type SliceManifest = {
  readonly retrievalPolicyVersion: typeof KB_SLICE_RETRIEVAL_POLICY_VERSION;
  readonly mountedLayerDigests: readonly MountedLayerDigest[];
  readonly workspaceEpoch: number;
  readonly sliceDigest: string;
  readonly completePredicates: readonly string[];
  readonly completeBoundKeys: ReadonlyMap<string, readonly string[]>;
  readonly truncatedPredicates: readonly string[];
  readonly budgetUsed: SliceBudgetUsage;
};

/** Inputs hashed canonically by `computeSliceDigest`. */
export type SliceDigestInput = {
  readonly retrievalPolicyVersion?: typeof KB_SLICE_RETRIEVAL_POLICY_VERSION;
  readonly mountedLayerDigests: readonly MountedLayerDigest[];
  readonly workspaceEpoch: number;
  readonly factIds: readonly string[];
  readonly lexiconIds: readonly string[];
  readonly ruleIds: readonly string[];
  readonly advisoryFactIds?: readonly string[];
  readonly completePredicates: readonly string[];
  readonly completeBoundKeys: ReadonlyMap<string, readonly string[]>;
  readonly truncatedPredicates: readonly string[];
};

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function compareMountedLayerDigests(
  left: MountedLayerDigest,
  right: MountedLayerDigest
): number {
  const rankDiff = getLayerRank(left.layer) - getLayerRank(right.layer);
  if (rankDiff !== 0) return rankDiff;
  const packDiff = compareCodeUnits(left.packId, right.packId);
  if (packDiff !== 0) return packDiff;
  return compareCodeUnits(left.digest, right.digest);
}

/** Serializes a single term into a canonical pattern fragment (`*` for variables). */
export function serializeBoundPatternTerm(term: FactTerm): string {
  if (term.kind === "nodeId") return `node:${term.nodeId}`;
  if (term.kind === "literal") return `lit:${serializeCanonicalJson(term.value)}`;
  return "*";
}

/** Formats an exact positional bound-key covering the full argument tuple (with `*` wildcards). */
export function formatExactBoundKey(args: readonly FactTerm[]): string {
  return `exact:${args.map(serializeBoundPatternTerm).join(",")}`;
}

/** Formats a forward `(predicate, arg0, ...)` bound-key covering all tuples sharing `arg0`. */
export function formatArg0BoundKey(term: FactTerm): string {
  return `arg0:${serializeBoundPatternTerm(term)}`;
}

/** Formats a reverse `(predicate, *, arg1, ...)` bound-key covering all tuples sharing `arg1`. */
export function formatArg1BoundKey(term: FactTerm): string {
  return `arg1:${serializeBoundPatternTerm(term)}`;
}

/** Returns the coarse completeness state declared for a predicate (fails closed to `"truncated"`). */
export function getPredicateCompleteness(
  manifest: SliceManifest,
  predicate: string
): PredicateCompleteness {
  if (PURE_COMPUTE_BUILTIN_PREDICATES.has(predicate)) {
    return "complete";
  }
  if (manifest.truncatedPredicates.includes(predicate)) {
    return "truncated";
  }
  if (manifest.completePredicates.includes(predicate)) {
    return "complete";
  }
  const boundKeys = manifest.completeBoundKeys.get(predicate);
  if (boundKeys !== undefined && boundKeys.length > 0) {
    return "complete_for_bound";
  }
  return "truncated";
}

/**
 * Pure K3 soundness guard: returns `true` only when `manifest` guarantees that every assertion
 * matching `atom` across all mounted layers is materialized in the slice.
 * Always fails closed (`false`) on truncated or unlisted predicates.
 */
export function isAtomCompleteInManifest(manifest: SliceManifest, atom: FactAtom): boolean {
  if (PURE_COMPUTE_BUILTIN_PREDICATES.has(atom.predicate)) {
    return true;
  }
  if (manifest.truncatedPredicates.includes(atom.predicate)) {
    return false;
  }
  if (manifest.completePredicates.includes(atom.predicate)) {
    return true;
  }
  const boundKeys = manifest.completeBoundKeys.get(atom.predicate);
  if (boundKeys === undefined || boundKeys.length === 0) {
    return false;
  }

  const exactKey = formatExactBoundKey(atom.args);
  if (boundKeys.includes(exactKey)) {
    return true;
  }

  const arg0 = atom.args[0];
  if (arg0 !== undefined && arg0.kind !== "variable") {
    if (boundKeys.includes(formatArg0BoundKey(arg0))) {
      return true;
    }
  }

  const arg1 = atom.args[1];
  if (arg1 !== undefined && arg1.kind !== "variable") {
    if (boundKeys.includes(formatArg1BoundKey(arg1))) {
      return true;
    }
  }

  return false;
}

/**
 * Computes a canonical lowercase 64-char SHA-256 hex digest over sorted fact/lexicon/rule IDs,
 * mounted layer digests, workspace epoch, retrieval policy version, and completeness flags
 * for bit-for-bit replayability.
 */
export function computeSliceDigest(input: SliceDigestInput): string {
  const normalizedLayers = [...input.mountedLayerDigests]
    .sort(compareMountedLayerDigests)
    .map((entry) => ({
      layer: entry.layer,
      packId: entry.packId,
      digest: entry.digest
    }));

  const normalizedBoundEntries: [string, string[]][] = [...input.completeBoundKeys.entries()]
    .sort((left, right) => compareCodeUnits(left[0], right[0]))
    .map(([predicate, keys]) => [predicate, uniqueSorted(keys)]);

  const canonicalPayload = {
    retrievalPolicyVersion: input.retrievalPolicyVersion ?? KB_SLICE_RETRIEVAL_POLICY_VERSION,
    workspaceEpoch: input.workspaceEpoch,
    mountedLayerDigests: normalizedLayers,
    factIds: uniqueSorted(input.factIds),
    lexiconIds: uniqueSorted(input.lexiconIds),
    ruleIds: uniqueSorted(input.ruleIds),
    advisoryFactIds: uniqueSorted(input.advisoryFactIds ?? []),
    completePredicates: uniqueSorted(input.completePredicates),
    completeBoundKeys: normalizedBoundEntries,
    truncatedPredicates: uniqueSorted(input.truncatedPredicates)
  };

  return createHash("sha256").update(serializeCanonicalJson(canonicalPayload), "utf8").digest("hex");
}
