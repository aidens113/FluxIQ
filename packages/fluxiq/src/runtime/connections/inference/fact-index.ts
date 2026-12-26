import type {
  FactAtom,
  FactTerm,
  KnowledgeFact,
  TruthValue
} from "@fluxiq/contracts/connections";
import { RELATIONAL_PREDICATE_NAMES } from "../knowledge-base/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { AGGREGATE_BUILTIN_PREDICATES } from "./aggregate-builtins.ts";
import { COMPUTE_BUILTIN_PREDICATES } from "./compute-builtins.ts";
import { FUZZY_BUILTIN_PREDICATES } from "./fuzzy-builtins.ts";
import { buildAtomKey } from "./terms.ts";
import type { CandidateAssertion, DerivedFact, UnificationContext } from "./types.ts";

const MAX_INDEX_KEY_LEN = 256;
const EMPTY_ASSERTIONS: readonly IndexedAssertion[] = Object.freeze([]);

const CORE_BUILTIN_PREDICATES: ReadonlySet<string> = new Set([
  "is_a",
  "input_binding",
  "text_contains",
  "matches_query",
  "context_matches",
  ...COMPUTE_BUILTIN_PREDICATES,
  ...AGGREGATE_BUILTIN_PREDICATES,
  ...FUZZY_BUILTIN_PREDICATES,
  ...RELATIONAL_PREDICATE_NAMES
]);

/** Indexed assertion carrying precomputed collision-free ground and per-argument hash keys. */
export type IndexedAssertion = CandidateAssertion & {
  readonly groundKey: string;
  readonly argKeys: readonly (string | undefined)[];
};

type PredicateFactIndex = {
  readonly all: IndexedAssertion[];
  readonly byArg0: Map<string, IndexedAssertion[]>;
  byArg1?: Map<string, IndexedAssertion[]>;
  byArg2?: Map<string, IndexedAssertion[]>;
  byArg01?: Map<string, IndexedAssertion[]>;
  byArg02?: Map<string, IndexedAssertion[]>;
  byArg12?: Map<string, IndexedAssertion[]>;
  readonly seenIds: Set<string>;
  seenDedup?: Set<string>;
  hasVariables: boolean;
  readonly overlayBase?: PredicateFactIndex;
};

const SMALL_BUCKET_THRESHOLD = 4;

/** Cardinality estimate used by selective conjunction ordering. */
export type AtomCardinalityEstimate = {
  readonly count: number;
  readonly avgFanOut: number;
  readonly indexedJoin: boolean;
};

/** Returns true when `predicate` may emit assertions from a built-in resolver. */
export function isBuiltinPredicate(predicate: string): boolean {
  return CORE_BUILTIN_PREDICATES.has(predicate);
}

/** Fast collision-free string key for a ground FactTerm without JSON serialization. */
export function fastTermKey(term: FactTerm): string | undefined {
  if (term.kind === "nodeId") return `n:${term.nodeId}`;
  if (term.kind === "literal") {
    const { value } = term;
    if (typeof value === "string") return `s:${value}`;
    if (typeof value === "number") return `d:${Object.is(value, -0) ? 0 : value}`;
    if (typeof value === "boolean") return value ? "b:1" : "b:0";
    return "z";
  }
  return undefined;
}

/** Fast collision-free key for a ground FactAtom (falls back to `buildAtomKey` if non-ground). */
export function fastAtomKey(atom: FactAtom, truth?: TruthValue): string {
  const { args } = atom;
  let key = `${atom.predicate}(`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) return buildAtomKey(atom, truth);
    const termKey = fastTermKey(arg);
    if (termKey === undefined) return buildAtomKey(atom, truth);
    key += `${termKey.length}:${termKey},`;
  }
  key += ")";
  return truth !== undefined ? `${key}=${truth}` : key;
}

function pairKey(left: string, right: string): string {
  return `${left.length}:${left}|${right}`;
}

function pushBucket(map: Map<string, IndexedAssertion[]>, key: string, entry: IndexedAssertion): void {
  const existing = map.get(key);
  if (existing !== undefined) {
    existing.push(entry);
  } else {
    map.set(key, [entry]);
  }
}

function buildIndexedAssertion(candidate: CandidateAssertion): IndexedAssertion {
  const { predicate, args } = candidate.atom;
  const len = args.length;
  const argKeys: (string | undefined)[] = new Array(len);
  let key = `${predicate}(`;
  let allGround = true;
  for (let i = 0; i < len; i += 1) {
    const arg = args[i];
    const termKey = arg !== undefined ? fastTermKey(arg) : undefined;
    argKeys[i] = termKey;
    if (termKey !== undefined) {
      key += `${termKey.length}:${termKey},`;
    } else {
      allGround = false;
    }
  }
  return {
    ...candidate,
    groundKey: allGround ? `${key})` : buildAtomKey(candidate.atom),
    argKeys
  };
}

function createPredicateIndex(): PredicateFactIndex {
  return {
    all: [],
    byArg0: new Map(),
    seenIds: new Set(),
    hasVariables: false
  };
}

function getOrBuildArgIndex(
  index: PredicateFactIndex,
  argIdx: 1 | 2
): Map<string, IndexedAssertion[]> {
  if (argIdx === 1) {
    if (index.byArg1 !== undefined) return index.byArg1;
    const map = new Map<string, IndexedAssertion[]>();
    for (const entry of index.all) {
      const k = entry.argKeys[1];
      if (k !== undefined && k.length <= MAX_INDEX_KEY_LEN) {
        pushBucket(map, k, entry);
      }
    }
    index.byArg1 = map;
    return map;
  }
  if (index.byArg2 !== undefined) return index.byArg2;
  const map = new Map<string, IndexedAssertion[]>();
  for (const entry of index.all) {
    const k = entry.argKeys[2];
    if (k !== undefined && k.length <= MAX_INDEX_KEY_LEN) {
      pushBucket(map, k, entry);
    }
  }
  index.byArg2 = map;
  return map;
}

function getOrBuildPairIndex(
  index: PredicateFactIndex,
  firstIdx: 0 | 1,
  secondIdx: 1 | 2
): Map<string, IndexedAssertion[]> {
  if (firstIdx === 0 && secondIdx === 1) {
    if (index.byArg01 !== undefined) return index.byArg01;
    const map = new Map<string, IndexedAssertion[]>();
    for (const entry of index.all) {
      const a = entry.argKeys[0];
      const b = entry.argKeys[1];
      if (a !== undefined && b !== undefined && a.length <= MAX_INDEX_KEY_LEN && b.length <= MAX_INDEX_KEY_LEN) {
        pushBucket(map, pairKey(a, b), entry);
      }
    }
    index.byArg01 = map;
    return map;
  }
  if (firstIdx === 0 && secondIdx === 2) {
    if (index.byArg02 !== undefined) return index.byArg02;
    const map = new Map<string, IndexedAssertion[]>();
    for (const entry of index.all) {
      const a = entry.argKeys[0];
      const b = entry.argKeys[2];
      if (a !== undefined && b !== undefined && a.length <= MAX_INDEX_KEY_LEN && b.length <= MAX_INDEX_KEY_LEN) {
        pushBucket(map, pairKey(a, b), entry);
      }
    }
    index.byArg02 = map;
    return map;
  }
  if (index.byArg12 !== undefined) return index.byArg12;
  const map = new Map<string, IndexedAssertion[]>();
  for (const entry of index.all) {
    const a = entry.argKeys[1];
    const b = entry.argKeys[2];
    if (a !== undefined && b !== undefined && a.length <= MAX_INDEX_KEY_LEN && b.length <= MAX_INDEX_KEY_LEN) {
      pushBucket(map, pairKey(a, b), entry);
    }
  }
  index.byArg12 = map;
  return map;
}

function insertIntoPredicateIndex(index: PredicateFactIndex, candidate: CandidateAssertion): void {
  const entry = buildIndexedAssertion(candidate);
  if (!index.seenIds.has(entry.id)) {
    index.seenIds.add(entry.id);
    if (index.seenDedup !== undefined) {
      index.seenDedup.add(`${entry.groundKey}=${entry.truth}::${entry.id}`);
    }
  } else {
    if (index.seenDedup === undefined) {
      const dedup = new Set<string>();
      for (const existing of index.all) {
        dedup.add(`${existing.groundKey}=${existing.truth}::${existing.id}`);
      }
      index.seenDedup = dedup;
    }
    const dedupKey = `${entry.groundKey}=${entry.truth}::${entry.id}`;
    if (index.seenDedup.has(dedupKey)) return;
    index.seenDedup.add(dedupKey);
  }
  index.all.push(entry);

  const len = entry.argKeys.length;
  for (let i = 0; i < len; i += 1) {
    if (entry.argKeys[i] === undefined) {
      index.hasVariables = true;
    }
  }

  const k0 = len >= 1 ? entry.argKeys[0] : undefined;
  const k1 = len >= 2 ? entry.argKeys[1] : undefined;
  const k2 = len >= 3 ? entry.argKeys[2] : undefined;
  const ok0 = k0 !== undefined && k0.length <= MAX_INDEX_KEY_LEN;
  const ok1 = k1 !== undefined && k1.length <= MAX_INDEX_KEY_LEN;
  const ok2 = k2 !== undefined && k2.length <= MAX_INDEX_KEY_LEN;

  if (ok0) pushBucket(index.byArg0, k0, entry);
  if (index.byArg1 !== undefined && ok1) pushBucket(index.byArg1, k1, entry);
  if (index.byArg2 !== undefined && ok2) pushBucket(index.byArg2, k2, entry);
  if (index.byArg01 !== undefined && ok0 && ok1) pushBucket(index.byArg01, pairKey(k0, k1), entry);
  if (index.byArg02 !== undefined && ok0 && ok2) pushBucket(index.byArg02, pairKey(k0, k2), entry);
  if (index.byArg12 !== undefined && ok1 && ok2) pushBucket(index.byArg12, pairKey(k1, k2), entry);
}

function indexableKey(term: FactTerm | undefined): string | undefined {
  if (term === undefined) return undefined;
  const key = fastTermKey(term);
  return key !== undefined && key.length <= MAX_INDEX_KEY_LEN ? key : undefined;
}

function hasExactDedupMatch(index: PredicateFactIndex, entry: IndexedAssertion): boolean {
  if (!index.seenIds.has(entry.id)) return false;
  const dedupKey = `${entry.groundKey}=${entry.truth}::${entry.id}`;
  if (index.seenDedup !== undefined) return index.seenDedup.has(dedupKey);
  for (const existing of index.all) {
    if (
      existing.id === entry.id &&
      existing.truth === entry.truth &&
      existing.groundKey === entry.groundKey
    ) {
      return true;
    }
  }
  return false;
}

function selectSmallestBucketDirect(
  index: PredicateFactIndex,
  args: readonly FactTerm[]
): readonly IndexedAssertion[] {
  if (index.all.length === 0) return EMPTY_ASSERTIONS;
  if (index.hasVariables) return index.all;

  const len = args.length;
  const k0 = len >= 1 ? indexableKey(args[0]) : undefined;
  const k1 = len >= 2 ? indexableKey(args[1]) : undefined;
  const k2 = len >= 3 ? indexableKey(args[2]) : undefined;

  let best: readonly IndexedAssertion[] | undefined;

  const consider = (bucket: readonly IndexedAssertion[] | undefined): boolean => {
    if (bucket === undefined) {
      best = EMPTY_ASSERTIONS;
      return true;
    }
    if (best === undefined || bucket.length < best.length) {
      best = bucket;
    }
    return best.length === 0;
  };

  if (k0 !== undefined && consider(index.byArg0.get(k0))) {
    return best ?? EMPTY_ASSERTIONS;
  }
  if (best !== undefined && best.length <= SMALL_BUCKET_THRESHOLD) {
    return best;
  }
  if (k1 !== undefined && consider(getOrBuildArgIndex(index, 1).get(k1))) {
    return best ?? EMPTY_ASSERTIONS;
  }
  if (k2 !== undefined && consider(getOrBuildArgIndex(index, 2).get(k2))) {
    return best ?? EMPTY_ASSERTIONS;
  }
  if (best !== undefined && best.length <= SMALL_BUCKET_THRESHOLD) {
    return best;
  }

  if (k0 !== undefined && k1 !== undefined && consider(getOrBuildPairIndex(index, 0, 1).get(pairKey(k0, k1)))) {
    return best ?? EMPTY_ASSERTIONS;
  }
  if (k0 !== undefined && k2 !== undefined && consider(getOrBuildPairIndex(index, 0, 2).get(pairKey(k0, k2)))) {
    return best ?? EMPTY_ASSERTIONS;
  }
  if (k1 !== undefined && k2 !== undefined && consider(getOrBuildPairIndex(index, 1, 2).get(pairKey(k1, k2)))) {
    return best ?? EMPTY_ASSERTIONS;
  }

  return best ?? index.all;
}

function selectSmallestBucket(
  index: PredicateFactIndex,
  args: readonly FactTerm[]
): readonly IndexedAssertion[] {
  if (index.overlayBase === undefined) {
    return selectSmallestBucketDirect(index, args);
  }
  const baseBucket = selectSmallestBucketDirect(index.overlayBase, args);
  const deltaBucket = selectSmallestBucketDirect(index, args);
  if (deltaBucket.length === 0) return baseBucket;
  if (baseBucket.length === 0) return deltaBucket;
  return [...baseBucket, ...deltaBucket];
}

function estimatePredicateCardinalityDirect(
  index: PredicateFactIndex,
  atom: FactAtom,
  boundVars: ReadonlySet<string>
): AtomCardinalityEstimate {
  const total = index.all.length;
  if (total === 0) {
    return { count: 0, avgFanOut: 0, indexedJoin: false };
  }

  const len = atom.args.length;
  const isBoundArg = (idx: number): boolean => {
    if (idx >= len) return false;
    const term = atom.args[idx];
    if (term === undefined) return false;
    return term.kind !== "variable" || boundVars.has(term.name);
  };

  const b0 = isBoundArg(0);
  const b1 = isBoundArg(1);
  const b2 = isBoundArg(2);
  const hasVarJoin =
    (b0 && atom.args[0]?.kind === "variable") ||
    (b1 && atom.args[1]?.kind === "variable") ||
    (b2 && atom.args[2]?.kind === "variable");

  if (!hasVarJoin) {
    const bucket = selectSmallestBucketDirect(index, atom.args);
    return { count: bucket.length, avgFanOut: bucket.length, indexedJoin: false };
  }

  let bestFanOut = total;
  if (b0 && index.byArg0.size > 0) {
    bestFanOut = Math.min(bestFanOut, ratioFanOut(total, index.byArg0.size));
  }
  if (bestFanOut > SMALL_BUCKET_THRESHOLD && b1) {
    const arg1 = getOrBuildArgIndex(index, 1);
    if (arg1.size > 0) bestFanOut = Math.min(bestFanOut, ratioFanOut(total, arg1.size));
  }
  if (bestFanOut > SMALL_BUCKET_THRESHOLD && b2) {
    const arg2 = getOrBuildArgIndex(index, 2);
    if (arg2.size > 0) bestFanOut = Math.min(bestFanOut, ratioFanOut(total, arg2.size));
  }
  if (bestFanOut > SMALL_BUCKET_THRESHOLD) {
    if (b0 && b1) {
      const pair01 = getOrBuildPairIndex(index, 0, 1);
      if (pair01.size > 0) bestFanOut = Math.min(bestFanOut, ratioFanOut(total, pair01.size));
    }
    if (b0 && b2) {
      const pair02 = getOrBuildPairIndex(index, 0, 2);
      if (pair02.size > 0) bestFanOut = Math.min(bestFanOut, ratioFanOut(total, pair02.size));
    }
    if (b1 && b2) {
      const pair12 = getOrBuildPairIndex(index, 1, 2);
      if (pair12.size > 0) bestFanOut = Math.min(bestFanOut, ratioFanOut(total, pair12.size));
    }
  }

  return { count: total, avgFanOut: bestFanOut, indexedJoin: b0 || b1 || b2 };
}

function ratioFanOut(total: number, distinctKeys: number): number {
  return distinctKeys > 0 ? total / distinctKeys : total;
}

const latestBaseFactIndexByWm = new WeakMap<WorkingMemoryState, FactIndex>();
const latestDonorFactIndexByWm = new WeakMap<WorkingMemoryState, FactIndex>();

function sameDerivedFactList(
  left: readonly DerivedFact[] | undefined,
  right: readonly DerivedFact[] | undefined
): boolean {
  const leftLen = left?.length ?? 0;
  const rightLen = right?.length ?? 0;
  if (leftLen !== rightLen) return false;
  if (leftLen === 0 || left === right) return true;
  for (let i = 0; i < leftLen; i += 1) {
    if (left![i] !== right![i]) return false;
  }
  return true;
}

/**
 * Lazy, incremental per-predicate hash-join index covering KB facts, `extraFacts`,
 * working-memory observations, and derived facts added across strata.
 */
export class FactIndex {
  readonly kb: CompiledKnowledgeBase;
  readonly workingMemory: WorkingMemoryState;
  readonly extraFactsRef: readonly KnowledgeFact[];
  private readonly extraByPredicate = new Map<string, KnowledgeFact[]>();
  private readonly derivedByPredicate = new Map<string, DerivedFact[]>();
  private readonly predicateIndices = new Map<string, PredicateFactIndex>();
  private readonly sharedPredicates = new Set<string>();
  private readonly donor?: FactIndex;
  private readonly fallbackDonor?: FactIndex;
  private derivedTotal = 0;

  constructor(
    kb: CompiledKnowledgeBase,
    workingMemory: WorkingMemoryState,
    extraFacts: readonly KnowledgeFact[],
    initialDerived?: ReadonlyMap<string, readonly DerivedFact[]>
  ) {
    this.kb = kb;
    this.workingMemory = workingMemory;
    this.extraFactsRef = extraFacts;
    const baseDonor = latestBaseFactIndexByWm.get(workingMemory);
    const fallbackDonor = latestDonorFactIndexByWm.get(workingMemory);
    if (baseDonor !== undefined && baseDonor.kb === kb) {
      this.donor = baseDonor;
      if (fallbackDonor !== undefined && fallbackDonor !== baseDonor && fallbackDonor.kb === kb) {
        this.fallbackDonor = fallbackDonor;
      }
    } else if (fallbackDonor !== undefined && fallbackDonor.kb === kb) {
      this.donor = fallbackDonor;
    }
    for (const fact of extraFacts) {
      const list = this.extraByPredicate.get(fact.predicate);
      if (list !== undefined) {
        list.push(fact);
      } else {
        this.extraByPredicate.set(fact.predicate, [fact]);
      }
    }
    if (initialDerived !== undefined) {
      for (const [pred, list] of initialDerived) {
        if (list.length === 0) continue;
        this.derivedByPredicate.set(pred, [...list]);
        this.derivedTotal += list.length;
      }
    }
  }

  /** Verifies this index still matches the supplied unification context snapshot. */
  matchesContext(context: UnificationContext): boolean {
    return (
      this.kb === context.kb &&
      this.workingMemory === context.workingMemory &&
      this.extraFactsRef === context.extraFacts &&
      this.derivedTotal === context.derivedFacts.length
    );
  }

  /** Incrementally records a newly derived fact at the end of a stratum. */
  addDerivedFact(fact: DerivedFact): void {
    const list = this.derivedByPredicate.get(fact.predicate);
    if (list !== undefined) {
      list.push(fact);
    } else {
      this.derivedByPredicate.set(fact.predicate, [fact]);
    }
    this.derivedTotal += 1;

    const existingIndex = this.predicateIndices.get(fact.predicate);
    if (existingIndex !== undefined) {
      if (this.sharedPredicates.has(fact.predicate) || existingIndex.overlayBase !== undefined) {
        this.predicateIndices.delete(fact.predicate);
        this.sharedPredicates.delete(fact.predicate);
      } else {
        insertIntoPredicateIndex(existingIndex, {
          id: fact.id,
          atom: { predicate: fact.predicate, args: [...fact.args] },
          truth: fact.truth,
          ...(fact.matchStrength !== undefined ? { matchStrength: fact.matchStrength } : {}),
          derivationStep: fact.derivationStep
        });
      }
    }
  }

  /** Fast check returning false when no base, extra, observed, or derived assertion exists for `predicate`. */
  hasAnyAssertions(predicate: string): boolean {
    const existing = this.predicateIndices.get(predicate);
    if (existing !== undefined) {
      return existing.all.length > 0 || (existing.overlayBase?.all.length ?? 0) > 0;
    }
    const extraFacts = this.extraByPredicate.get(predicate);
    if (extraFacts !== undefined && extraFacts.length > 0) return true;
    for (const donor of [this.donor, this.fallbackDonor]) {
      if (donor === undefined) continue;
      const donorIndex = donor.predicateIndices.get(predicate);
      if (
        donorIndex !== undefined &&
        donorIndex.overlayBase === undefined &&
        !donor.extraByPredicate.has(predicate) &&
        sameDerivedFactList(this.derivedByPredicate.get(predicate), donor.derivedByPredicate.get(predicate))
      ) {
        return donorIndex.all.length > 0;
      }
    }
    const kbFacts = this.kb.factsByPredicate.get(predicate);
    if (kbFacts !== undefined && kbFacts.length > 0) return true;
    const obs = this.workingMemory.observationsByPredicate.get(predicate);
    if (obs !== undefined && obs.length > 0) return true;
    const derived = this.derivedByPredicate.get(predicate);
    return derived !== undefined && derived.length > 0;
  }

  /** Returns the smallest indexed candidate bucket that can unify with `atom`. */
  lookupCandidates(atom: FactAtom): readonly IndexedAssertion[] {
    if (!this.hasAnyAssertions(atom.predicate)) return EMPTY_ASSERTIONS;
    const index = this.ensurePredicateIndex(atom.predicate);
    return selectSmallestBucket(index, atom.args);
  }

  /** Estimates exact bucket size (when unjoined) or average indexed fan-out (when joining on `boundVars`). */
  estimateCardinality(atom: FactAtom, boundVars: ReadonlySet<string>): AtomCardinalityEstimate {
    if (!this.hasAnyAssertions(atom.predicate)) {
      return { count: 0, avgFanOut: 0, indexedJoin: false };
    }
    const index = this.ensurePredicateIndex(atom.predicate);
    if (index.overlayBase === undefined) {
      return estimatePredicateCardinalityDirect(index, atom, boundVars);
    }
    if (index.all.length === 0) {
      return estimatePredicateCardinalityDirect(index.overlayBase, atom, boundVars);
    }
    if (index.overlayBase.all.length === 0) {
      return estimatePredicateCardinalityDirect(index, atom, boundVars);
    }
    const baseEst = estimatePredicateCardinalityDirect(index.overlayBase, atom, boundVars);
    const deltaEst = estimatePredicateCardinalityDirect(index, atom, boundVars);
    return {
      count: baseEst.count + deltaEst.count,
      avgFanOut: baseEst.avgFanOut + deltaEst.avgFanOut,
      indexedJoin: baseEst.indexedJoin || deltaEst.indexedJoin
    };
  }

  private tryBorrowPredicateIndex(predicate: string, donor: FactIndex): PredicateFactIndex | undefined {
    const donorIndex = donor.predicateIndices.get(predicate);
    if (donorIndex === undefined || donorIndex.overlayBase !== undefined) return undefined;
    if (donor.extraByPredicate.has(predicate)) return undefined;
    if (!sameDerivedFactList(this.derivedByPredicate.get(predicate), donor.derivedByPredicate.get(predicate))) {
      return undefined;
    }
    const extraFacts = this.extraByPredicate.get(predicate);
    if (extraFacts === undefined || extraFacts.length === 0) {
      donor.sharedPredicates.add(predicate);
      this.sharedPredicates.add(predicate);
      return donorIndex;
    }
    donor.sharedPredicates.add(predicate);
    const overlay: PredicateFactIndex = {
      ...createPredicateIndex(),
      overlayBase: donorIndex
    };
    for (const fact of extraFacts) {
      const candidate: CandidateAssertion = {
        id: fact.id,
        atom: { predicate: fact.predicate, args: fact.args },
        truth: fact.truth ?? "true",
        derivationStep: {
          id: `drv_extra_${fact.id}`,
          kind: "fact",
          sourceId: fact.id,
          atom: { predicate: fact.predicate, args: fact.args },
          truth: fact.truth ?? "true",
          layer: fact.layer,
          evidenceGrade: fact.evidenceGrade
        }
      };
      if (hasExactDedupMatch(donorIndex, buildIndexedAssertion(candidate))) continue;
      insertIntoPredicateIndex(overlay, candidate);
    }
    return overlay;
  }

  private ensurePredicateIndex(predicate: string): PredicateFactIndex {
    const existing = this.predicateIndices.get(predicate);
    if (existing !== undefined) return existing;

    if (this.donor !== undefined) {
      const borrowed = this.tryBorrowPredicateIndex(predicate, this.donor);
      if (borrowed !== undefined) {
        this.predicateIndices.set(predicate, borrowed);
        return borrowed;
      }
    }
    if (this.fallbackDonor !== undefined) {
      const borrowed = this.tryBorrowPredicateIndex(predicate, this.fallbackDonor);
      if (borrowed !== undefined) {
        this.predicateIndices.set(predicate, borrowed);
        return borrowed;
      }
    }

    const index = createPredicateIndex();
    const kbFacts = this.kb.factsByPredicate.get(predicate);
    if (kbFacts !== undefined) {
      for (const fact of kbFacts) {
        const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
        const truth = fact.truth ?? "true";
        insertIntoPredicateIndex(index, {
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
    }

    const extraFacts = this.extraByPredicate.get(predicate);
    if (extraFacts !== undefined) {
      for (const fact of extraFacts) {
        const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
        const truth = fact.truth ?? "true";
        insertIntoPredicateIndex(index, {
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
    }

    const observations = this.workingMemory.observationsByPredicate.get(predicate);
    if (observations !== undefined) {
      for (const obs of observations) {
        const obsAtom: FactAtom = { predicate: obs.predicate, args: obs.args };
        insertIntoPredicateIndex(index, {
          id: obs.id,
          atom: obsAtom,
          truth: obs.truth,
          ...(obs.matchStrength !== undefined ? { matchStrength: obs.matchStrength } : {}),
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
    }

    const derived = this.derivedByPredicate.get(predicate);
    if (derived !== undefined) {
      for (const fact of derived) {
        insertIntoPredicateIndex(index, {
          id: fact.id,
          atom: { predicate: fact.predicate, args: [...fact.args] },
          truth: fact.truth,
          ...(fact.matchStrength !== undefined ? { matchStrength: fact.matchStrength } : {}),
          derivationStep: fact.derivationStep
        });
      }
    }

    this.predicateIndices.set(predicate, index);
    const targetCache =
      this.extraFactsRef.length === 0 ? latestBaseFactIndexByWm : latestDonorFactIndexByWm;
    const current = targetCache.get(this.workingMemory);
    if (
      current === undefined ||
      current.kb !== this.kb ||
      this.predicateIndices.size > current.predicateIndices.size
    ) {
      targetCache.set(this.workingMemory, this);
    }
    return index;
  }
}

const factIndexByContext = new WeakMap<UnificationContext, FactIndex>();

/** Creates a new lazy, incremental `FactIndex` for a KB, working memory, and optional extra/derived facts. */
export function createFactIndex(
  kb: CompiledKnowledgeBase,
  workingMemory: WorkingMemoryState,
  extraFacts: readonly KnowledgeFact[],
  initialDerived?: ReadonlyMap<string, readonly DerivedFact[]>
): FactIndex {
  return new FactIndex(kb, workingMemory, extraFacts, initialDerived);
}

/** Returns `context.factIndex` when valid for `context`, otherwise reuses a per-context cached index or constructs a fresh one. */
export function getOrCreateFactIndex(context: UnificationContext): FactIndex {
  if (context.factIndex !== undefined && context.factIndex.matchesContext(context)) {
    return context.factIndex;
  }
  const cached = factIndexByContext.get(context);
  if (cached !== undefined && cached.matchesContext(context)) {
    return cached;
  }
  const created = new FactIndex(
    context.kb,
    context.workingMemory,
    context.extraFacts,
    context.derivedFactsByPredicate
  );
  factIndexByContext.set(context, created);
  return created;
}
