import type { FxkmStoreStats, NativeFxkmStore } from "@fluxiq/fxkm";
import type {
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactRule,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import {
  buildRelationClosureIndex,
  getEvidenceGradeRank,
  getLayerRank,
  type CompiledKnowledgeBase,
  type FactRuleStratumBucket,
  type MountedLayerDigest
} from "../../../../../runtime/connections/knowledge-base/index.ts";
import { compareCodeUnits } from "./indexing.ts";

const RESERVED_VALUE_TYPES = new Set(["nodeId", "string", "number", "boolean"]);
const EMPTY_STRING_SET: ReadonlySet<string> = Object.freeze(new Set<string>());

export function pushToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing !== undefined) existing.push(value);
  else map.set(key, [value]);
}

export function addBoundKey(target: Map<string, Set<string>>, predicate: string, key: string): void {
  const existing = target.get(predicate);
  if (existing !== undefined) existing.add(key);
  else target.set(predicate, new Set([key]));
}

export function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function normalizeSurface(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/gu, " ");
}

export function literalStringAt(fact: KnowledgeFact | undefined, index: number): string | undefined {
  const term = fact?.args[index];
  return term?.kind === "literal" && typeof term.value === "string" ? term.value : undefined;
}

export function termLookupKey(term: FactTerm): string | undefined {
  if (term.kind === "literal") {
    return typeof term.value === "string" ? term.value : String(term.value);
  }
  if (term.kind === "nodeId") return term.nodeId;
  return undefined;
}

export function factTermsMatch(left: FactTerm, right: FactTerm): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "nodeId" && right.kind === "nodeId") return left.nodeId === right.nodeId;
  if (left.kind === "literal" && right.kind === "literal") return left.value === right.value;
  if (left.kind === "variable" && right.kind === "variable") {
    return left.name === right.name && left.valueType === right.valueType;
  }
  return false;
}

export function compareRulePriority(left: ConnectionRule, right: ConnectionRule): number {
  const layerDiff = getLayerRank(right.layer) - getLayerRank(left.layer);
  if (layerDiff !== 0) return layerDiff;
  const gradeDiff = getEvidenceGradeRank(right.evidenceGrade) - getEvidenceGradeRank(left.evidenceGrade);
  if (gradeDiff !== 0) return gradeDiff;
  return compareCodeUnits(left.id, right.id);
}

export function collectAtomTerms(atom: FactAtom, concepts: Set<string>): void {
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) {
      concepts.add(arg.value);
    } else if (arg.kind === "variable" && arg.valueType !== undefined && !RESERVED_VALUE_TYPES.has(arg.valueType)) {
      concepts.add(arg.valueType);
    }
  }
}

export interface GoalSummary {
  readonly goalKinds: Set<string>;
  readonly goalPredicates: Set<string>;
  readonly goalClauses: ConditionClause[];
  readonly concepts: Set<string>;
}

export function summarizeGoal(goal: GoalSpec): GoalSummary {
  const goalKinds = new Set<string>();
  const goalPredicates = new Set<string>();
  const goalClauses: ConditionClause[] = [];
  const concepts = new Set<string>();

  const visit = (current: GoalSpec): void => {
    goalKinds.add(current.kind);
    for (const value of Object.values(current.inputBindings ?? {})) {
      if (typeof value === "string" && value.length > 0) concepts.add(value);
    }
    for (const constraint of current.constraints ?? []) {
      if (constraint.value.kind === "literal" && typeof constraint.value.value === "string") {
        concepts.add(constraint.value.value);
      }
    }
    for (const clause of current.verify ?? []) {
      goalPredicates.add(clause.atom.predicate);
      goalClauses.push(clause);
      collectAtomTerms(clause.atom, concepts);
    }
    if (current.kind === "achieve_facts") {
      for (const clause of current.facts) {
        goalPredicates.add(clause.atom.predicate);
        goalClauses.push(clause);
        collectAtomTerms(clause.atom, concepts);
      }
    } else if (current.kind === "extract_data") {
      if (current.fromPattern !== undefined) {
        goalPredicates.add(current.fromPattern.predicate);
        goalClauses.push({ atom: current.fromPattern });
        collectAtomTerms(current.fromPattern, concepts);
      }
    } else if (current.kind === "sequence") {
      for (const step of current.steps) visit(step);
    } else if (current.kind === "for_each") {
      visit(current.source);
      visit(current.itemGoal);
    } else {
      for (const alt of current.alternatives) visit(alt);
    }
  };

  visit(goal);
  return { goalKinds, goalPredicates, goalClauses, concepts };
}

export function ruleMatchesActiveContext(
  clauses: readonly ConditionClause[],
  offeredActions: ReadonlySet<string>,
  activeLexiconConcepts: ReadonlySet<string>,
  activeGoalKinds: ReadonlySet<string>
): boolean {
  for (const clause of clauses) {
    if ((clause.expectedTruth ?? "true") !== "true") continue;
    if (clause.atom.predicate === "offers_action") {
      const actionArg = clause.atom.args[1];
      if (actionArg?.kind === "literal" && typeof actionArg.value === "string" && !offeredActions.has(actionArg.value)) {
        return false;
      }
    } else if (clause.atom.predicate === "phrase_concept") {
      const conceptArg = clause.atom.args[1];
      if (
        conceptArg?.kind === "literal" &&
        typeof conceptArg.value === "string" &&
        !activeLexiconConcepts.has(conceptArg.value)
      ) {
        return false;
      }
    } else if (clause.atom.predicate === "active_goal_kind") {
      const kindArg = clause.atom.args[0];
      if (kindArg?.kind === "literal" && typeof kindArg.value === "string" && !activeGoalKinds.has(kindArg.value)) {
        return false;
      }
    }
  }
  return true;
}

function createLazyClosure(
  edges: ReadonlyMap<string, ReadonlySet<string>>
): (concept: string) => ReadonlySet<string> {
  const memo = new Map<string, ReadonlySet<string>>();
  const inProgress = new Set<string>();
  const closureOf = (concept: string): ReadonlySet<string> => {
    const known = memo.get(concept);
    if (known !== undefined) return known;
    const direct = edges.get(concept);
    if (direct === undefined || direct.size === 0) {
      memo.set(concept, EMPTY_STRING_SET);
      return EMPTY_STRING_SET;
    }
    if (inProgress.has(concept)) return EMPTY_STRING_SET;
    inProgress.add(concept);
    const reached = new Set<string>();
    for (const next of direct) {
      if (next === concept) continue;
      reached.add(next);
      for (const beyond of closureOf(next)) {
        if (beyond !== concept) reached.add(beyond);
      }
    }
    inProgress.delete(concept);
    const frozen = reached.size === 0 ? EMPTY_STRING_SET : reached;
    memo.set(concept, frozen);
    return frozen;
  };
  return closureOf;
}

function invertEdges(edges: ReadonlyMap<string, ReadonlySet<string>>): Map<string, Set<string>> {
  const inverted = new Map<string, Set<string>>();
  for (const [child, parents] of edges) {
    for (const parent of parents) {
      const children = inverted.get(parent);
      if (children !== undefined) children.add(child);
      else inverted.set(parent, new Set([child]));
    }
  }
  return inverted;
}

/** Builds a frozen `CompiledKnowledgeBase` view over one materialized FXKM slice. */
export function buildSliceKnowledgeBase(
  modelDigest: string,
  packIds: readonly string[],
  selectedFacts: readonly KnowledgeFact[],
  selectedLexicon: readonly ConceptLexiconEntry[],
  selectedRules: readonly ConnectionRule[],
  isSubtypeFallback: (child: string, ancestor: string) => boolean
): CompiledKnowledgeBase {
  const factsById = new Map<string, KnowledgeFact>();
  const factsByPredicate = new Map<string, KnowledgeFact[]>();
  const directParentsByConcept = new Map<string, Set<string>>();
  for (const fact of selectedFacts) {
    factsById.set(fact.id, fact);
    pushToMapArray(factsByPredicate, fact.predicate, fact);
    if (fact.predicate === "is_a" && fact.args.length === 2 && (fact.truth ?? "true") === "true") {
      const child = literalStringAt(fact, 0);
      const parent = literalStringAt(fact, 1);
      if (child !== undefined && parent !== undefined) {
        const parents = directParentsByConcept.get(child);
        if (parents !== undefined) parents.add(parent);
        else directParentsByConcept.set(child, new Set([parent]));
      }
    }
  }
  const ancestorsOf = createLazyClosure(directParentsByConcept);
  let lazyDescendantsOf: ((concept: string) => ReadonlySet<string>) | undefined;
  const descendantsOf = (concept: string): ReadonlySet<string> => {
    if (lazyDescendantsOf === undefined) {
      lazyDescendantsOf = createLazyClosure(invertEdges(directParentsByConcept));
    }
    return lazyDescendantsOf(concept);
  };

  const lexiconById = new Map<string, ConceptLexiconEntry>();
  const lexiconByConcept = new Map<string, ConceptLexiconEntry[]>();
  const lexiconBySurfaceForm = new Map<string, ConceptLexiconEntry[]>();
  for (const entry of selectedLexicon) {
    lexiconById.set(entry.id, entry);
    pushToMapArray(lexiconByConcept, entry.concept, entry);
    const seenForms = new Set<string>();
    for (const rawForm of [...entry.surfaceForms, ...(entry.synonyms ?? [])]) {
      const normalized = normalizeSurface(rawForm);
      if (normalized.length === 0 || seenForms.has(normalized)) continue;
      seenForms.add(normalized);
      pushToMapArray(lexiconBySurfaceForm, normalized, entry);
    }
  }

  const factRules: FactRule[] = [];
  const transitionRules: TransitionRule[] = [];
  const methodRules: MethodRule[] = [];
  const rulesById = new Map<string, ConnectionRule>();
  const stratumMap = new Map<number, FactRule[]>();
  const factRulesByPredicate = new Map<string, FactRule[]>();
  for (const rule of selectedRules) {
    rulesById.set(rule.id, rule);
    if (rule.kind === "fact") {
      factRules.push(rule);
      pushToMapArray(stratumMap, rule.stratum, rule);
      pushToMapArray(factRulesByPredicate, rule.assert.predicate, rule);
    } else if (rule.kind === "transition") {
      transitionRules.push(rule);
    } else {
      methodRules.push(rule);
    }
  }
  const factRulesByStratum: FactRuleStratumBucket[] = [...stratumMap.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([stratum, bucketRules]) => ({
      stratum,
      rules: Object.freeze([...bucketRules].sort(compareRulePriority))
    }));
  const sortedFactRules = [...factRules].sort((a, b) =>
    a.stratum !== b.stratum ? a.stratum - b.stratum : compareRulePriority(a, b)
  );
  const sortedTransitionRules = [...transitionRules].sort(compareRulePriority);
  const transitionRulesByAction = new Map<string, TransitionRule[]>();
  for (const rule of sortedTransitionRules) {
    pushToMapArray(transitionRulesByAction, rule.do.action, rule);
  }
  const sortedMethodRules = [...methodRules].sort(compareRulePriority);
  const methodRulesByGoalPredicate = new Map<string, MethodRule[]>();
  for (const rule of sortedMethodRules) {
    pushToMapArray(methodRulesByGoalPredicate, rule.goal.predicate, rule);
  }

  return Object.freeze({
    modelDigest,
    packIds: Object.freeze([...packIds]),
    packs: Object.freeze([]),
    facts: Object.freeze([...selectedFacts]),
    factsById,
    factsByPredicate,
    directParentsByConcept,
    ancestorsOf,
    descendantsOf,
    relations: buildRelationClosureIndex(selectedFacts, directParentsByConcept),
    isSubtypeOf: (child: string, ancestor: string) =>
      child === ancestor || isSubtypeFallback(child, ancestor) || ancestorsOf(child).has(ancestor),
    lexicon: Object.freeze([...selectedLexicon]),
    lexiconById,
    lexiconByConcept,
    lexiconBySurfaceForm,
    factRules: Object.freeze(sortedFactRules),
    factRulesByStratum: Object.freeze(factRulesByStratum),
    factRulesByPredicate,
    transitionRules: Object.freeze(sortedTransitionRules),
    transitionRulesByAction,
    methodRules: Object.freeze(sortedMethodRules),
    methodRulesByGoalPredicate,
    rulesById
  });
}

export interface CachedLexiconPhrase {
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
}

export interface CachedSliceLexiconEntry {
  readonly entry: ConceptLexiconEntry;
  readonly phrases: readonly CachedLexiconPhrase[];
}

export interface CachedIsAEdge {
  readonly fact: KnowledgeFact;
  readonly parent?: string;
}

export interface EpochSliceCache {
  epochKey: string;
  workspaceEpoch: number;
  mountedLayers: readonly MountedLayerDigest[];
  currencyEntries: ConceptLexiconEntry[];
  factRules: FactRule[];
  factRulePredicates: Set<string>;
  readonly lexiconById: Map<string, CachedSliceLexiconEntry>;
  readonly tokenLexicon: Map<string, readonly CachedSliceLexiconEntry[]>;
  readonly isAEdgesByConcept: Map<string, readonly CachedIsAEdge[]>;
  readonly exactFactsByKey: Map<string, readonly KnowledgeFact[]>;
  readonly sparsePredicates: Map<string, boolean>;
  readonly emptyPredicates: Map<string, boolean>;
  readonly rulesById: Map<string, ConnectionRule>;
  getTokenLexicon(token: string): readonly CachedSliceLexiconEntry[] | undefined;
  setTokenLexicon(token: string, entries: readonly CachedSliceLexiconEntry[]): void;
  matchesTokens(
    cached: CachedSliceLexiconEntry,
    activeTokens: ReadonlySet<string>,
    activeLemmas: ReadonlySet<string>
  ): boolean;
  reset(epochKey: string, workspaceEpoch: number, mountedLayers: readonly MountedLayerDigest[]): void;
  clear(): void;
}

/** Creates an epoch-scoped LRU-ordered slice cache invalidated on epoch change or `close()`. */
export function createEpochSliceCache(tokenCacheMaxEntries?: number): EpochSliceCache {
  const maxEntries =
    tokenCacheMaxEntries !== undefined && Number.isFinite(tokenCacheMaxEntries)
      ? Math.max(1, Math.floor(tokenCacheMaxEntries))
      : undefined;
  const lexiconById = new Map<string, CachedSliceLexiconEntry>();
  const tokenLexicon = new Map<string, readonly CachedSliceLexiconEntry[]>();
  const isAEdgesByConcept = new Map<string, readonly CachedIsAEdge[]>();
  const exactFactsByKey = new Map<string, readonly KnowledgeFact[]>();
  const sparsePredicates = new Map<string, boolean>();
  const emptyPredicates = new Map<string, boolean>();
  const rulesById = new Map<string, ConnectionRule>();

  const clearMaps = (): void => {
    lexiconById.clear();
    tokenLexicon.clear();
    isAEdgesByConcept.clear();
    exactFactsByKey.clear();
    sparsePredicates.clear();
    emptyPredicates.clear();
    rulesById.clear();
  };

  return {
    epochKey: "",
    workspaceEpoch: -1,
    mountedLayers: Object.freeze([]),
    currencyEntries: [],
    factRules: [],
    factRulePredicates: new Set<string>(),
    lexiconById,
    tokenLexicon,
    isAEdgesByConcept,
    exactFactsByKey,
    sparsePredicates,
    emptyPredicates,
    rulesById,
    getTokenLexicon(token: string): readonly CachedSliceLexiconEntry[] | undefined {
      const hit = tokenLexicon.get(token);
      if (hit === undefined) return undefined;
      // Move hit to MRU tail.
      tokenLexicon.delete(token);
      tokenLexicon.set(token, hit);
      return hit;
    },
    setTokenLexicon(token: string, entries: readonly CachedSliceLexiconEntry[]): void {
      if (tokenLexicon.has(token)) tokenLexicon.delete(token);
      while (maxEntries !== undefined && tokenLexicon.size >= maxEntries) {
        const oldestKey = tokenLexicon.keys().next().value;
        if (oldestKey === undefined) break;
        tokenLexicon.delete(oldestKey);
      }
      tokenLexicon.set(token, entries);
    },
    matchesTokens(
      cached: CachedSliceLexiconEntry,
      activeTokens: ReadonlySet<string>,
      activeLemmas: ReadonlySet<string>
    ): boolean {
      for (const phrase of cached.phrases) {
        if (phrase.tokens.length <= activeTokens.size) {
          let allTokens = true;
          for (const token of phrase.tokens) {
            if (!activeTokens.has(token)) {
              allTokens = false;
              break;
            }
          }
          if (allTokens) return true;
        }
        if (phrase.lemmas.length <= activeLemmas.size) {
          let allLemmas = true;
          for (const lemma of phrase.lemmas) {
            if (!activeLemmas.has(lemma)) {
              allLemmas = false;
              break;
            }
          }
          if (allLemmas) return true;
        }
      }
      return false;
    },
    reset(epochKey: string, workspaceEpoch: number, mountedLayers: readonly MountedLayerDigest[]): void {
      clearMaps();
      this.epochKey = epochKey;
      this.workspaceEpoch = workspaceEpoch;
      this.mountedLayers = mountedLayers;
      this.currencyEntries = [];
      this.factRules = [];
      this.factRulePredicates = new Set<string>();
    },
    clear(): void {
      clearMaps();
      this.epochKey = "";
      this.workspaceEpoch = -1;
      this.mountedLayers = Object.freeze([]);
      this.currencyEntries = [];
      this.factRules = [];
      this.factRulePredicates = new Set<string>();
    }
  };
}

/** Extracts sorted layer digest provenance records from an FXKM store or pre-read stats snapshot. */
export function buildMountedLayerDigests(
  source: NativeFxkmStore | FxkmStoreStats
): readonly MountedLayerDigest[] {
  const stats = "getStats" in source ? source.getStats() : source;
  const layers: MountedLayerDigest[] = [];
  if (stats.l1DigestHex.length > 0) {
    layers.push({ layer: "l1_global", packId: "l1_global", digest: stats.l1DigestHex });
  }
  stats.l2DigestHexes.forEach((digest, index) => {
    layers.push({ layer: "l2_environment", packId: `l2_${String(index)}`, digest });
  });
  if (stats.l25BaseDigestHex !== undefined && stats.l25BaseDigestHex.length > 0) {
    layers.push({ layer: "l2_5_workspace", packId: "l2_5_workspace", digest: stats.l25BaseDigestHex });
  }
  return Object.freeze(
    layers.sort((left, right) => {
      const rankDiff = getLayerRank(left.layer) - getLayerRank(right.layer);
      if (rankDiff !== 0) return rankDiff;
      return compareCodeUnits(left.packId, right.packId);
    })
  );
}
