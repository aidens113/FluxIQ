import { k3And, k3AndAll } from "@fluxiq/contracts/connections";
import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import {
  buildAtomKey,
  factTermsEqual,
  isGroundAtom,
  serializeFactTerm
} from "./terms.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import type { UnificationContext } from "./types.ts";
import { computeNumbersEqual, normalizeComputeNumber } from "./unit-convert.ts";

/** Predicate names handled by the deterministic K3-safe aggregate, set, and quantifier dispatcher. */
export const AGGREGATE_BUILTIN_PREDICATES: ReadonlySet<string> = new Set([
  "agg_count",
  "agg_count_where",
  "agg_sum",
  "agg_min",
  "agg_max",
  "set_subset",
  "forall_matching"
]);

type CollectedAssertion = {
  readonly id: string;
  readonly atom: FactAtom;
  readonly truth: TruthValue;
  readonly derivationStep: DerivationStep;
};

type EffectiveBucket = {
  readonly groundKey: string;
  readonly atom: FactAtom;
  readonly truth: TruthValue;
  readonly representative: CollectedAssertion;
};

type PredicateSnapshot = {
  readonly complete: boolean;
  readonly buckets: readonly EffectiveBucket[];
  readonly hasUnknownBucket: boolean;
};

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function asNonEmptyString(term: FactTerm | undefined): string | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "string") return undefined;
  return term.value.length > 0 ? term.value : undefined;
}

function asNonNegativeInt(term: FactTerm | undefined): number | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "number") return undefined;
  if (!Number.isInteger(term.value) || term.value < 0) return undefined;
  return term.value;
}

function asFiniteNumber(term: FactTerm | undefined): number | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "number") return undefined;
  return Number.isFinite(term.value) ? term.value : undefined;
}

function buildDerivedStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue,
  children: readonly DerivationStep[]
): DerivationStep {
  return {
    id,
    kind: "fact",
    sourceId,
    atom,
    truth,
    layer: "l1_global",
    evidenceGrade: "promoted",
    ...(children.length > 0 ? { children: [...children] } : {})
  };
}

function effectiveTruth(entries: readonly CollectedAssertion[]): TruthValue {
  let sawTrue = false;
  for (const entry of entries) {
    if (entry.truth === "false") return "false";
    if (entry.truth === "true") sawTrue = true;
  }
  return sawTrue ? "true" : "unknown";
}

function collectPredicateSnapshot(
  predicate: string,
  context: UnificationContext
): PredicateSnapshot {
  if (
    context.isAtomComplete !== undefined &&
    !context.isAtomComplete({ predicate, args: [] })
  ) {
    return { complete: false, buckets: [], hasUnknownBucket: true };
  }

  const grouped = new Map<string, CollectedAssertion[]>();
  const addAssertion = (entry: CollectedAssertion): void => {
    if (!isGroundAtom(entry.atom)) return;
    const key = buildAtomKey(entry.atom);
    const list = grouped.get(key);
    if (list !== undefined) {
      list.push(entry);
    } else {
      grouped.set(key, [entry]);
    }
  };

  for (const obs of context.workingMemory.observationsByPredicate.get(predicate) ?? []) {
    const obsAtom: FactAtom = { predicate: obs.predicate, args: obs.args };
    addAssertion({
      id: obs.id,
      atom: obsAtom,
      truth: obs.truth,
      derivationStep: {
        id: `drv_obs_${obs.id}`,
        kind: "observation",
        sourceId: obs.id,
        atom: obsAtom,
        truth: obs.truth,
        evidenceGrade: obs.evidenceGrade
      }
    });
  }

  for (const derived of context.derivedFactsByPredicate.get(predicate) ?? []) {
    addAssertion({
      id: derived.id,
      atom: { predicate: derived.predicate, args: [...derived.args] },
      truth: derived.truth,
      derivationStep: derived.derivationStep
    });
  }

  for (const fact of context.extraFacts) {
    if (fact.predicate !== predicate) continue;
    const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
    const truth = fact.truth ?? "true";
    addAssertion({
      id: fact.id,
      atom: factAtom,
      truth,
      derivationStep: {
        id: `drv_extra_${fact.id}`,
        kind: "fact",
        sourceId: fact.id,
        atom: factAtom,
        truth,
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade
      }
    });
  }

  for (const fact of context.kb.factsByPredicate.get(predicate) ?? []) {
    const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
    const truth = fact.truth ?? "true";
    addAssertion({
      id: fact.id,
      atom: factAtom,
      truth,
      derivationStep: {
        id: `drv_fact_${fact.id}`,
        kind: "fact",
        sourceId: fact.id,
        atom: factAtom,
        truth,
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade
      }
    });
  }

  const buckets: EffectiveBucket[] = [];
  let hasUnknownBucket = false;

  for (const groundKey of [...grouped.keys()].sort(compareCodeUnits)) {
    const entries = grouped.get(groundKey);
    if (entries === undefined || entries.length === 0) continue;
    const truth = effectiveTruth(entries);
    if (truth === "unknown") hasUnknownBucket = true;
    const matching = entries
      .filter((entry) => entry.truth === truth)
      .sort((left, right) => compareCodeUnits(left.id, right.id));
    const representative = matching[0] ?? entries[0];
    if (representative === undefined) continue;
    buckets.push({
      groundKey,
      atom: representative.atom,
      truth,
      representative
    });
  }

  return { complete: true, buckets, hasUnknownBucket };
}

function emitNumericAggregateAssertion(
  predicate: string,
  inputArgs: readonly FactTerm[],
  outputTerm: FactTerm,
  computed: number,
  sourcePrefix: string,
  children: readonly DerivationStep[]
): readonly BuiltinAssertion[] {
  if (outputTerm.kind === "variable") {
    const groundedAtom: FactAtom = {
      predicate,
      args: [...inputArgs, literalTerm(computed)]
    };
    const sourceId = `${sourcePrefix}:${computed}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth: "true",
        derivationStep: buildDerivedStep(`drv_${sourceId}`, sourceId, groundedAtom, "true", children)
      }
    ];
  }

  const expected = asFiniteNumber(outputTerm);
  if (expected === undefined) return [];
  const truth: TruthValue = computeNumbersEqual(computed, expected) ? "true" : "false";
  const groundedAtom: FactAtom = {
    predicate,
    args: [...inputArgs, outputTerm]
  };
  const sourceId = `${sourcePrefix}:${expected}`;
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth,
      derivationStep: buildDerivedStep(`drv_${sourceId}`, sourceId, groundedAtom, truth, children)
    }
  ];
}

function resolveAggCount(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 2) return [];
  const predTerm = atom.args[0];
  const outTerm = atom.args[1];
  const targetPred = asNonEmptyString(predTerm);
  if (predTerm === undefined || outTerm === undefined || targetPred === undefined) return [];

  const snapshot = collectPredicateSnapshot(targetPred, context);
  if (!snapshot.complete || snapshot.hasUnknownBucket) return [];

  const trueBuckets = snapshot.buckets.filter((bucket) => bucket.truth === "true");
  const children = trueBuckets.map((bucket) => bucket.representative.derivationStep);
  return emitNumericAggregateAssertion(
    "agg_count",
    [predTerm],
    outTerm,
    trueBuckets.length,
    `agg:count:${targetPred}`,
    children
  );
}

function resolveAggCountWhere(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 4) return [];
  const predTerm = atom.args[0];
  const idxTerm = atom.args[1];
  const matchTerm = atom.args[2];
  const outTerm = atom.args[3];
  const targetPred = asNonEmptyString(predTerm);
  const argIdx = asNonNegativeInt(idxTerm);
  if (
    predTerm === undefined ||
    idxTerm === undefined ||
    matchTerm === undefined ||
    outTerm === undefined ||
    targetPred === undefined ||
    argIdx === undefined ||
    matchTerm.kind === "variable"
  ) {
    return [];
  }

  const snapshot = collectPredicateSnapshot(targetPred, context);
  if (!snapshot.complete) return [];

  let count = 0;
  const children: DerivationStep[] = [];
  for (const bucket of snapshot.buckets) {
    const candidate = bucket.atom.args[argIdx];
    if (candidate === undefined || !factTermsEqual(candidate, matchTerm)) continue;
    if (bucket.truth === "unknown") return [];
    if (bucket.truth === "true") {
      count += 1;
      children.push(bucket.representative.derivationStep);
    }
  }

  const serializedMatch = serializeFactTerm(matchTerm);
  return emitNumericAggregateAssertion(
    "agg_count_where",
    [predTerm, idxTerm, matchTerm],
    outTerm,
    count,
    `agg:count_where:${targetPred}:${argIdx}:${serializedMatch}`,
    children
  );
}

function resolveNumericAggregate(
  mode: "sum" | "min" | "max",
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 3) return [];
  const predTerm = atom.args[0];
  const idxTerm = atom.args[1];
  const outTerm = atom.args[2];
  const targetPred = asNonEmptyString(predTerm);
  const numArgIdx = asNonNegativeInt(idxTerm);
  if (
    predTerm === undefined ||
    idxTerm === undefined ||
    outTerm === undefined ||
    targetPred === undefined ||
    numArgIdx === undefined
  ) {
    return [];
  }

  const snapshot = collectPredicateSnapshot(targetPred, context);
  if (!snapshot.complete || snapshot.hasUnknownBucket) return [];

  const values: number[] = [];
  const children: DerivationStep[] = [];
  for (const bucket of snapshot.buckets) {
    if (bucket.truth !== "true") continue;
    const value = asFiniteNumber(bucket.atom.args[numArgIdx]);
    if (value === undefined) continue;
    values.push(value);
    children.push(bucket.representative.derivationStep);
  }

  if (values.length === 0) return [];

  let raw = values[0]!;
  if (mode === "sum") {
    raw = 0;
    for (const value of values) raw += value;
  } else if (mode === "min") {
    for (let i = 1; i < values.length; i += 1) {
      if (values[i]! < raw) raw = values[i]!;
    }
  } else {
    for (let i = 1; i < values.length; i += 1) {
      if (values[i]! > raw) raw = values[i]!;
    }
  }

  const computed = normalizeComputeNumber(raw);
  if (computed === undefined) return [];

  return emitNumericAggregateAssertion(
    atom.predicate,
    [predTerm, idxTerm],
    outTerm,
    computed,
    `agg:${mode}:${targetPred}:${numArgIdx}`,
    children
  );
}

function collectArg0MembershipIndex(
  snapshot: PredicateSnapshot
): ReadonlyMap<string, { readonly trueStep?: DerivationStep; readonly falseStep?: DerivationStep; readonly hasUnknown: boolean }> {
  const index = new Map<
    string,
    { trueStep?: DerivationStep; falseStep?: DerivationStep; hasUnknown: boolean }
  >();
  for (const bucket of snapshot.buckets) {
    const arg0 = bucket.atom.args[0];
    if (arg0 === undefined) continue;
    const key = serializeFactTerm(arg0);
    let entry = index.get(key);
    if (entry === undefined) {
      entry = { hasUnknown: false };
      index.set(key, entry);
    }
    if (bucket.truth === "true" && entry.trueStep === undefined) {
      entry.trueStep = bucket.representative.derivationStep;
    } else if (bucket.truth === "false" && entry.falseStep === undefined) {
      entry.falseStep = bucket.representative.derivationStep;
    } else if (bucket.truth === "unknown") {
      entry.hasUnknown = true;
    }
  }
  return index;
}

function evaluateArg0Inclusion(
  leftPred: string,
  rightPred: string,
  requireNonEmptyLeft: boolean,
  context: UnificationContext
): { readonly truth: TruthValue; readonly children: readonly DerivationStep[] } {
  const leftSnapshot = collectPredicateSnapshot(leftPred, context);
  const rightSnapshot = collectPredicateSnapshot(rightPred, context);
  if (!leftSnapshot.complete || !rightSnapshot.complete) {
    return { truth: "unknown", children: [] };
  }

  const leftMembers = new Map<string, DerivationStep>();
  for (const bucket of leftSnapshot.buckets) {
    if (bucket.truth !== "true") continue;
    const arg0 = bucket.atom.args[0];
    if (arg0 === undefined) continue;
    const key = serializeFactTerm(arg0);
    if (!leftMembers.has(key)) {
      leftMembers.set(key, bucket.representative.derivationStep);
    }
  }

  if (leftMembers.size === 0) {
    if (leftSnapshot.hasUnknownBucket || requireNonEmptyLeft) {
      return { truth: "unknown", children: [] };
    }
    return { truth: "true", children: [] };
  }

  const rightIndex = collectArg0MembershipIndex(rightSnapshot);
  const memberTruths: TruthValue[] = [];
  const children: DerivationStep[] = [];

  for (const key of [...leftMembers.keys()].sort(compareCodeUnits)) {
    const leftStep = leftMembers.get(key);
    if (leftStep !== undefined) children.push(leftStep);

    const rightEntry = rightIndex.get(key);
    if (rightEntry === undefined) {
      memberTruths.push("false");
    } else if (rightEntry.falseStep !== undefined && rightEntry.trueStep === undefined) {
      children.push(rightEntry.falseStep);
      memberTruths.push("false");
    } else if (rightEntry.trueStep !== undefined) {
      if (rightEntry.falseStep !== undefined) {
        children.push(rightEntry.falseStep);
        memberTruths.push("false");
      } else {
        children.push(rightEntry.trueStep);
        memberTruths.push("true");
      }
    } else if (rightEntry.hasUnknown) {
      memberTruths.push("unknown");
    } else {
      memberTruths.push("false");
    }
  }

  let truth = k3AndAll(memberTruths);
  if (leftSnapshot.hasUnknownBucket) {
    truth = k3And(truth, "unknown");
  }
  return { truth, children };
}

function resolveSetSubset(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 2) return [];
  const predATerm = atom.args[0];
  const predBTerm = atom.args[1];
  const predA = asNonEmptyString(predATerm);
  const predB = asNonEmptyString(predBTerm);
  if (predATerm === undefined || predBTerm === undefined || predA === undefined || predB === undefined) {
    return [];
  }

  const outcome = evaluateArg0Inclusion(predA, predB, false, context);
  if (outcome.truth === "unknown") return [];

  const sourceId = `agg:set_subset:${predA}:${predB}`;
  const groundedAtom: FactAtom = { predicate: "set_subset", args: [predATerm, predBTerm] };
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth: outcome.truth,
      derivationStep: buildDerivedStep(
        `drv_${sourceId}`,
        sourceId,
        groundedAtom,
        outcome.truth,
        outcome.children
      )
    }
  ];
}

function resolveForallMatching(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 2) return [];
  const domainTerm = atom.args[0];
  const checkTerm = atom.args[1];
  const domainPred = asNonEmptyString(domainTerm);
  const checkPred = asNonEmptyString(checkTerm);
  if (
    domainTerm === undefined ||
    checkTerm === undefined ||
    domainPred === undefined ||
    checkPred === undefined
  ) {
    return [];
  }

  const outcome = evaluateArg0Inclusion(domainPred, checkPred, true, context);
  if (outcome.truth === "unknown") return [];

  const sourceId = `agg:forall_matching:${domainPred}:${checkPred}`;
  const groundedAtom: FactAtom = {
    predicate: "forall_matching",
    args: [domainTerm, checkTerm]
  };
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth: outcome.truth,
      derivationStep: buildDerivedStep(
        `drv_${sourceId}`,
        sourceId,
        groundedAtom,
        outcome.truth,
        outcome.children
      )
    }
  ];
}

/**
 * Dispatches K3-safe deterministic aggregate, set-inclusion, and bounded universal quantifier
 * built-ins (`agg_count`, `agg_count_where`, `agg_sum`, `agg_min`, `agg_max`, `set_subset`,
 * `forall_matching`), failing closed to K3 `"unknown"` (`[]`) on incomplete predicates or empty numeric sets.
 */
export function resolveAggregateBuiltin(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  switch (atom.predicate) {
    case "agg_count":
      return resolveAggCount(atom, context);
    case "agg_count_where":
      return resolveAggCountWhere(atom, context);
    case "agg_sum":
      return resolveNumericAggregate("sum", atom, context);
    case "agg_min":
      return resolveNumericAggregate("min", atom, context);
    case "agg_max":
      return resolveNumericAggregate("max", atom, context);
    case "set_subset":
      return resolveSetSubset(atom, context);
    case "forall_matching":
      return resolveForallMatching(atom, context);
    default:
      return [];
  }
}
