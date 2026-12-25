import type { FxkmLexiconEntry, FxkmRule, NativeFxkmStore } from "@fluxiq/fxkm";
import type {
  ConceptLexiconEntry,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactRule,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import { analyzeText } from "../../../../../runtime/connections/grounding/index.ts";
import {
  KB_SLICE_RETRIEVAL_POLICY_VERSION,
  computeSliceDigest,
  formatArg0BoundKey,
  formatArg1BoundKey,
  formatExactBoundKey,
  isAtomCompleteInManifest,
  normalizeConditionClauses,
  type ActionRiskClassification,
  type FactLookupKey,
  type KBQueryProvider,
  type MaterializeWorkingSetInput,
  type MountedLayerDigest,
  type SliceManifest,
  type SnapshotKnowledgeSlice
} from "../../../../../runtime/connections/knowledge-base/index.ts";
import {
  decodeFactFromFxkm,
  decodeLexiconFromFxkm,
  decodeRuleFromFxkm
} from "./codec.ts";
import { compareCodeUnits } from "./indexing.ts";
import {
  addBoundKey,
  buildMountedLayerDigests,
  buildSliceKnowledgeBase,
  collectAtomTerms,
  compareRulePriority,
  createEpochSliceCache,
  factTermsMatch,
  literalStringAt,
  ruleMatchesActiveContext,
  summarizeGoal,
  termLookupKey,
  uniqueSorted,
  type CachedIsAEdge,
  type CachedLexiconPhrase,
  type CachedSliceLexiconEntry
} from "./slice-builder.ts";
import type { LayeredModelDatabase } from "./types.ts";

const BUILTIN_PREDICATES = new Set(["is_a", "input_binding", "text_contains", "matches_query"]);
const EXACT_SAFETY_PREDICATES = new Set(["action_alias", "action_risk"]);
const MAX_ISA_DIRECT_PER_CONCEPT = 16;
const MAX_ISA_SLICE_FACTS = 128;
const EMPTY_ISA_EDGES: readonly CachedIsAEdge[] = Object.freeze([]);
const EMPTY_LEXICON_BUCKET: readonly CachedSliceLexiconEntry[] = Object.freeze([]);
const EMPTY_FACTS: readonly KnowledgeFact[] = Object.freeze([]);

function isGroundStringIsAAtom(atom: FactAtom): boolean {
  return (
    atom.predicate === "is_a" &&
    atom.args.length === 2 &&
    atom.args[0]?.kind === "literal" &&
    typeof atom.args[0].value === "string" &&
    atom.args[1]?.kind === "literal" &&
    typeof atom.args[1].value === "string"
  );
}

/** Optional settings for `createFxkmKbQueryProvider`. */
export interface FxkmKbQueryProviderOptions {
  readonly ownsStore?: boolean;
  readonly lexiconLimitPerToken?: number;
  readonly factLimitPerLookup?: number;
  readonly packIds?: readonly string[];
  readonly tokenCacheMaxEntries?: number;
}

function unwrapNativeStore(db: NativeFxkmStore | LayeredModelDatabase): NativeFxkmStore {
  return "getNativeStore" in db ? db.getNativeStore() : db;
}

/**
 * Live two-phase `KBQueryProvider` directly over Rust `@fluxiq/fxkm` zero-copy `mmap`:
 * - Exact, unbudgeted safety/risk (`action_alias`, `action_risk`)
 * - Single batched FFI lexicon lookup + epoch-cached currency symbols
 * - Role-split rule trigger lookup (`[S6]`)
 * - Sub-microsecond `isSubtypeOf` via `[S7]` Tarjan SCC + Euler-tour + BFL-128 oracle
 * - Exact bound rule-body fact retrieval with K3 fail-closed `SliceManifest` completeness
 */
export function createFxkmKbQueryProvider(
  db: NativeFxkmStore | LayeredModelDatabase,
  options: FxkmKbQueryProviderOptions = {}
): KBQueryProvider {
  const store = unwrapNativeStore(db);
  const ownsStore = options.ownsStore ?? false;
  const requestedLexPerToken = options.lexiconLimitPerToken;
  const requestedFactsPerKey = options.factLimitPerLookup;
  const cache = createEpochSliceCache(options.tokenCacheMaxEntries);

  function getOrDecodeLexicon(raw: FxkmLexiconEntry): CachedSliceLexiconEntry {
    const existing = cache.lexiconById.get(raw.id);
    if (existing !== undefined) return existing;
    const entry = decodeLexiconFromFxkm(raw);
    const phrases: CachedLexiconPhrase[] = [];
    for (const form of entry.surfaceForms) {
      const analyzed = analyzeText(form);
      if (analyzed.tokens.length > 0) {
        phrases.push({ tokens: analyzed.tokens, lemmas: analyzed.lemmas });
      }
    }
    if (entry.synonyms !== undefined) {
      for (const synonym of entry.synonyms) {
        const analyzed = analyzeText(synonym);
        if (analyzed.tokens.length > 0) {
          phrases.push({ tokens: analyzed.tokens, lemmas: analyzed.lemmas });
        }
      }
    }
    const cached: CachedSliceLexiconEntry = { entry, phrases };
    cache.lexiconById.set(raw.id, cached);
    return cached;
  }

  function getOrDecodeRule(raw: FxkmRule): ConnectionRule {
    const existing = cache.rulesById.get(raw.id);
    if (existing !== undefined) return existing;
    const decoded = decodeRuleFromFxkm(raw);
    cache.rulesById.set(raw.id, decoded);
    return decoded;
  }

  function isPredicateSparseCached(predicate: string): boolean {
    const cached = cache.sparsePredicates.get(predicate);
    if (cached !== undefined) return cached;
    const sparse = store.isPredicateSparseOrAbsent(predicate);
    cache.sparsePredicates.set(predicate, sparse);
    return sparse;
  }

  function isPredicateEmptyCached(predicate: string): boolean {
    const cached = cache.emptyPredicates.get(predicate);
    if (cached !== undefined) return cached;
    const empty = store.lookupFacts(predicate, undefined, 1).length === 0;
    cache.emptyPredicates.set(predicate, empty);
    return empty;
  }

  function lookupExactCached(predicate: string, key: string): readonly KnowledgeFact[] {
    const cacheKey = `${predicate}::${key}`;
    const cached = cache.exactFactsByKey.get(cacheKey);
    if (cached !== undefined) return cached;
    const rawRows = store.lookupFacts(predicate, key, requestedFactsPerKey);
    const rows = rawRows.length === 0 ? EMPTY_FACTS : rawRows.map(decodeFactFromFxkm);
    cache.exactFactsByKey.set(cacheKey, rows);
    return rows;
  }

  function lookupExactProbeCached(
    predicate: string,
    key: string,
    probeLimit: number | undefined
  ): readonly KnowledgeFact[] {
    const cacheKey = `probe::${predicate}::${key}`;
    const cached = cache.exactFactsByKey.get(cacheKey);
    if (cached !== undefined) return cached;
    const rawRows = store.lookupFacts(predicate, key, probeLimit);
    const rows = rawRows.length === 0 ? EMPTY_FACTS : rawRows.map(decodeFactFromFxkm);
    cache.exactFactsByKey.set(cacheKey, rows);
    return rows;
  }

  function lookupExactInProbeCached(
    predicate: string,
    key: string,
    probeLimit: number | undefined
  ): readonly KnowledgeFact[] {
    const cacheKey = `probe-in::${predicate}::${key}`;
    const cached = cache.exactFactsByKey.get(cacheKey);
    if (cached !== undefined) return cached;
    const rawRows = store.lookupFactsForConcept(key, "in", predicate, probeLimit);
    const rows = rawRows.length === 0 ? EMPTY_FACTS : rawRows.map(decodeFactFromFxkm);
    cache.exactFactsByKey.set(cacheKey, rows);
    return rows;
  }

  function lookupSparsePredicateCached(predicate: string): readonly KnowledgeFact[] {
    const cacheKey = `all::${predicate}`;
    const cached = cache.exactFactsByKey.get(cacheKey);
    if (cached !== undefined) return cached;
    const rawRows = store.lookupFacts(predicate, undefined, 4096);
    const rows = rawRows.length === 0 ? EMPTY_FACTS : rawRows.map(decodeFactFromFxkm);
    cache.exactFactsByKey.set(cacheKey, rows);
    return rows;
  }

  function lookupIsAEdgesCached(concept: string, limit: number): readonly CachedIsAEdge[] {
    const cached = cache.isAEdgesByConcept.get(concept);
    if (cached !== undefined) return cached;
    const rows = store.lookupFacts("is_a", concept, limit);
    if (rows.length === 0) {
      cache.isAEdgesByConcept.set(concept, EMPTY_ISA_EDGES);
      return EMPTY_ISA_EDGES;
    }
    const edges: CachedIsAEdge[] = rows.map((raw) => {
      const fact = decodeFactFromFxkm(raw);
      const parent = literalStringAt(fact, 1);
      return parent !== undefined ? { fact, parent } : { fact };
    });
    cache.isAEdgesByConcept.set(concept, edges);
    return edges;
  }

  function ensureEpochCache(): {
    readonly workspaceEpoch: number;
    readonly mountedLayers: readonly MountedLayerDigest[];
  } {
    const stats = store.getStats();
    const key = `${stats.l1DigestHex}|${stats.l2DigestHexes.join(",")}|${stats.l25BaseDigestHex ?? ""}|${String(stats.workspaceEpoch)}`;
    if (key === cache.epochKey) {
      return { workspaceEpoch: cache.workspaceEpoch, mountedLayers: cache.mountedLayers };
    }

    const mountedLayers = buildMountedLayerDigests(stats);
    cache.reset(key, stats.workspaceEpoch, mountedLayers);

    const currencyFacts = store.lookupFacts("currency_kind", undefined, 512).map(decodeFactFromFxkm);
    const currencyCodes = uniqueSorted(
      currencyFacts
        .map((fact) => literalStringAt(fact, 0))
        .filter((code): code is string => code !== undefined && /^[A-Z]{3}$/u.test(code))
    );
    const currencyMap = new Map<string, ConceptLexiconEntry>();
    for (const code of currencyCodes) {
      for (const raw of store.lookupLexiconByConcept(code, 8)) {
        const cached = getOrDecodeLexicon(raw);
        if (cached.entry.partOfSpeech === "symbol") {
          currencyMap.set(cached.entry.id, cached.entry);
        }
      }
    }
    cache.currencyEntries = [...currencyMap.values()];

    const allRules = store.getAllRules(false).map(getOrDecodeRule);
    cache.factRules = allRules
      .filter((rule): rule is FactRule => rule.kind === "fact")
      .sort((a, b) => (a.stratum !== b.stratum ? a.stratum - b.stratum : compareRulePriority(a, b)));
    cache.factRulePredicates = new Set(cache.factRules.map((rule) => rule.assert.predicate));
    return { workspaceEpoch: cache.workspaceEpoch, mountedLayers: cache.mountedLayers };
  }

  async function materializeWorkingSet(
    input: MaterializeWorkingSetInput
  ): Promise<SnapshotKnowledgeSlice> {
    const { workspaceEpoch, mountedLayers } = ensureEpochCache();
    const goalSummary = summarizeGoal(input.goal);

    const offeredActions = new Set<string>();
    for (const action of input.offeredActions) {
      if (Object.hasOwn(input.environment.actions, action)) offeredActions.add(action);
    }
    for (const [actionName, declaration] of Object.entries(input.environment.actions)) {
      if (declaration.offeredOn === "shown") offeredActions.add(actionName);
    }

    const activeTokens = new Set<string>();
    const activeLemmas = new Set<string>();
    const activeConcepts = new Set<string>(goalSummary.concepts);
    for (const hint of input.previousSliceHints ?? []) {
      if (hint.length > 0) activeConcepts.add(hint);
    }

    const addTextSeeds = (raw: string): void => {
      const trimmed = raw.trim();
      if (trimmed.length === 0) return;
      if (!/\s/u.test(trimmed)) {
        activeConcepts.add(trimmed);
        const lowered = trimmed.toLowerCase();
        if (lowered !== trimmed) activeConcepts.add(lowered);
      }
      const analyzed = analyzeText(raw);
      for (const token of analyzed.tokens) {
        activeTokens.add(token);
        activeConcepts.add(token);
      }
      for (const lemma of analyzed.lemmas) {
        activeLemmas.add(lemma);
        activeConcepts.add(lemma);
      }
    };
    for (const item of input.viewNodeTexts) addTextSeeds(item.text);
    for (const value of input.viewContextValues) addTextSeeds(value);

    // Phase 1A: Epoch-cached normalized token -> lexicon entries + single batched FFI miss fetch.
    const selectedLexiconMap = new Map<string, ConceptLexiconEntry>();
    for (const entry of cache.currencyEntries) {
      selectedLexiconMap.set(entry.id, entry);
    }
    const queryTokens = uniqueSorted([...activeTokens, ...activeLemmas]);
    if (queryTokens.length > 0) {
      const candidateEntries = new Map<string, CachedSliceLexiconEntry>();
      const uncachedTokens: string[] = [];
      for (const token of queryTokens) {
        const cachedBucket = cache.getTokenLexicon(token);
        if (cachedBucket !== undefined) {
          for (const cached of cachedBucket) {
            if (!selectedLexiconMap.has(cached.entry.id)) {
              candidateEntries.set(cached.entry.id, cached);
            }
          }
        } else {
          uncachedTokens.push(token);
        }
      }

      if (uncachedTokens.length > 0) {
        const grouped = store.lookupLexiconByTokens(uncachedTokens, requestedLexPerToken);
        for (const token of uncachedTokens) {
          const rawEntries = grouped[token];
          if (rawEntries === undefined || rawEntries.length === 0) {
            cache.setTokenLexicon(token, EMPTY_LEXICON_BUCKET);
            continue;
          }
          const decodedBucket: CachedSliceLexiconEntry[] = [];
          for (const raw of rawEntries) {
            const cached = getOrDecodeLexicon(raw);
            decodedBucket.push(cached);
            if (!selectedLexiconMap.has(cached.entry.id)) {
              candidateEntries.set(cached.entry.id, cached);
            }
          }
          cache.setTokenLexicon(token, decodedBucket);
        }
      }

      for (const cached of candidateEntries.values()) {
        if (cache.matchesTokens(cached, activeTokens, activeLemmas)) {
          selectedLexiconMap.set(cached.entry.id, cached.entry);
        }
      }
    }

    const selectedLexicon = [...selectedLexiconMap.values()].sort((left, right) =>
      compareCodeUnits(left.id, right.id)
    );
    const activeLexiconConcepts = new Set<string>();
    for (const entry of selectedLexicon) {
      activeLexiconConcepts.add(entry.concept);
      activeConcepts.add(entry.concept);
      for (const negated of entry.negatesConcepts ?? []) {
        activeLexiconConcepts.add(negated);
        activeConcepts.add(negated);
      }
    }

    // Phase 1B: Exact, unbudgeted triggered rules via `[S6]` role-split triggers.
    const selectedRulesMap = new Map<string, ConnectionRule>();
    const activeRuleClauses: ConditionClause[] = [...goalSummary.goalClauses];
    const safetyActionNames = new Set<string>(offeredActions);

    const triggeredRaw = store.lookupRulesByTriggers(
      [...goalSummary.goalPredicates],
      [],
      [...offeredActions],
      uniqueSorted([...activeConcepts, ...activeLexiconConcepts])
    );
    for (const rawRule of triggeredRaw) {
      const rule = getOrDecodeRule(rawRule);
      if (rule.enabled === false) continue;
      if (rule.kind === "method") {
        if (!goalSummary.goalPredicates.has(rule.goal.predicate)) continue;
        selectedRulesMap.set(rule.id, rule);
        activeRuleClauses.push(...rule.when, ...rule.verify);
        collectAtomTerms(rule.goal, activeConcepts);
        for (const clause of [...rule.when, ...rule.verify]) collectAtomTerms(clause.atom, activeConcepts);
        for (const step of rule.steps) {
          if (step.kind === "action") safetyActionNames.add(step.action.action);
          else collectAtomTerms(step.goal, activeConcepts);
        }
      } else if (rule.kind === "transition") {
        if (!offeredActions.has(rule.do.action)) continue;
        if (!ruleMatchesActiveContext(rule.when, offeredActions, activeLexiconConcepts, goalSummary.goalKinds)) continue;
        selectedRulesMap.set(rule.id, rule);
        safetyActionNames.add(rule.do.action);
        activeRuleClauses.push(...rule.when);
        for (const clause of rule.when) collectAtomTerms(clause.atom, activeConcepts);
      }
    }

    const producedByActiveFactRules = new Set<string>();
    for (const rule of cache.factRules) {
      if (rule.enabled === false || rule.evidenceGrade === "refuted" || rule.evidenceGrade === "needs_refinement") continue;
      if (!ruleMatchesActiveContext(rule.when, offeredActions, activeLexiconConcepts, goalSummary.goalKinds)) continue;
      const missingDerivedDep = rule.when.some((clause) => {
        if ((clause.expectedTruth ?? "true") === "unknown") return false;
        const pred = clause.atom.predicate;
        if (BUILTIN_PREDICATES.has(pred)) return false;
        return (
          cache.factRulePredicates.has(pred) &&
          isPredicateSparseCached(pred) &&
          isPredicateEmptyCached(pred) &&
          !producedByActiveFactRules.has(pred)
        );
      });
      if (missingDerivedDep) continue;
      selectedRulesMap.set(rule.id, rule);
      producedByActiveFactRules.add(rule.assert.predicate);
      activeRuleClauses.push(...rule.when);
      collectAtomTerms(rule.assert, activeConcepts);
      for (const clause of rule.when) collectAtomTerms(clause.atom, activeConcepts);
    }

    const selectedRules = [...selectedRulesMap.values()].sort((left, right) =>
      compareCodeUnits(left.id, right.id)
    );
    const selectedFactsMap = new Map<string, KnowledgeFact>();
    const completePredicates = new Set<string>();
    const completeBoundKeys = new Map<string, Set<string>>();

    // Phase 1C: Exact, unbudgeted safety/risk lookups (`action_alias`, `action_risk`).
    const sortedSafetyActions = uniqueSorted([...safetyActionNames]);
    const safetyConcepts = new Set<string>(sortedSafetyActions);
    for (const actionName of sortedSafetyActions) {
      for (const fact of lookupExactCached("action_alias", actionName)) {
        selectedFactsMap.set(fact.id, fact);
        const aliased = literalStringAt(fact, 1);
        if (aliased !== undefined) {
          safetyConcepts.add(aliased);
          activeConcepts.add(aliased);
        }
      }
      addBoundKey(completeBoundKeys, "action_alias", formatArg0BoundKey({ kind: "literal", value: actionName }));
    }
    for (const concept of uniqueSorted([...safetyConcepts])) {
      for (const fact of lookupExactCached("action_risk", concept)) {
        selectedFactsMap.set(fact.id, fact);
      }
      addBoundKey(completeBoundKeys, "action_risk", formatArg0BoundKey({ kind: "literal", value: concept }));
    }

    // Phase 1D: Delegate transitive `is_a` subsumption directly to FXKM `[S7]` (~2 µs oracle
    // across all mounted layers) instead of pulling thousands of WordNet `is_a` facts into JS.
    // Only pull bounded direct 1-hop `is_a` edges for goal concepts and non-ground `is_a`
    // rule clauses; ground `is_a(child, ancestor)` checks are certified complete via `[S7]`.
    const truncatedPredicates = new Set<string>();
    const maxIsAPerConcept = requestedFactsPerKey ?? MAX_ISA_DIRECT_PER_CONCEPT;
    const probeIsALimit = maxIsAPerConcept + 1;
    const directIsAConcepts = new Set<string>(goalSummary.concepts);
    const reverseIsAConcepts = new Set<string>();
    let hasFullyUnboundIsAClause = false;

    for (const clause of activeRuleClauses) {
      if (clause.atom.predicate !== "is_a") continue;
      const arg0 = clause.atom.args[0];
      const arg1 = clause.atom.args[1];
      if (arg0 !== undefined && arg0.kind !== "variable" && arg1 !== undefined && arg1.kind !== "variable") {
        addBoundKey(completeBoundKeys, "is_a", formatExactBoundKey(clause.atom.args));
      } else if (arg0 !== undefined && arg0.kind !== "variable") {
        const key = termLookupKey(arg0);
        if (key !== undefined) directIsAConcepts.add(key);
      } else if (arg1 !== undefined && arg1.kind !== "variable") {
        const key = termLookupKey(arg1);
        if (key !== undefined) reverseIsAConcepts.add(key);
      } else {
        hasFullyUnboundIsAClause = true;
      }
    }

    let isAFactsLoaded = 0;
    let isATruncated = hasFullyUnboundIsAClause;

    for (const concept of uniqueSorted([...directIsAConcepts])) {
      if (isAFactsLoaded >= MAX_ISA_SLICE_FACTS) {
        isATruncated = true;
        break;
      }
      const edges = lookupIsAEdgesCached(concept, probeIsALimit);
      if (edges.length > maxIsAPerConcept) {
        isATruncated = true;
      }
      const remaining = MAX_ISA_SLICE_FACTS - isAFactsLoaded;
      const takeCount = Math.min(edges.length, maxIsAPerConcept, remaining);
      if (takeCount < edges.length) {
        isATruncated = true;
      }
      for (let i = 0; i < takeCount; i += 1) {
        const edge = edges[i];
        if (edge === undefined || selectedFactsMap.has(edge.fact.id)) continue;
        selectedFactsMap.set(edge.fact.id, edge.fact);
        isAFactsLoaded += 1;
      }
      if (!isATruncated && takeCount === edges.length && edges.length <= maxIsAPerConcept) {
        addBoundKey(completeBoundKeys, "is_a", formatArg0BoundKey({ kind: "literal", value: concept }));
      }
    }

    for (const parent of uniqueSorted([...reverseIsAConcepts])) {
      if (isAFactsLoaded >= MAX_ISA_SLICE_FACTS) {
        isATruncated = true;
        break;
      }
      const rows = lookupExactInProbeCached("is_a", parent, probeIsALimit);
      if (rows.length > maxIsAPerConcept) {
        isATruncated = true;
      }
      const remaining = MAX_ISA_SLICE_FACTS - isAFactsLoaded;
      const takeCount = Math.min(rows.length, maxIsAPerConcept, remaining);
      if (takeCount < rows.length) {
        isATruncated = true;
      }
      for (let i = 0; i < takeCount; i += 1) {
        const fact = rows[i];
        if (fact === undefined || selectedFactsMap.has(fact.id)) continue;
        selectedFactsMap.set(fact.id, fact);
        isAFactsLoaded += 1;
      }
      if (!isATruncated && takeCount === rows.length && rows.length <= maxIsAPerConcept) {
        addBoundKey(completeBoundKeys, "is_a", formatArg1BoundKey({ kind: "literal", value: parent }));
      }
    }

    if (isATruncated) {
      truncatedPredicates.add("is_a");
    }

    // Phase 1E: Exact bound rule-body & goal fact lookups (K3 fail-closed completeness).
    for (const clause of activeRuleClauses) {
      const pred = clause.atom.predicate;
      if (BUILTIN_PREDICATES.has(pred) || EXACT_SAFETY_PREDICATES.has(pred)) continue;
      const arg0 = clause.atom.args[0];
      const arg1 = clause.atom.args[1];
      if (arg0 !== undefined && arg0.kind !== "variable") {
        const key = termLookupKey(arg0);
        if (key !== undefined) {
          const probeLimit = requestedFactsPerKey !== undefined ? requestedFactsPerKey + 1 : undefined;
          const rows = lookupExactProbeCached(pred, key, probeLimit);
          if (requestedFactsPerKey !== undefined && rows.length > requestedFactsPerKey) {
            truncatedPredicates.add(pred);
          } else {
            for (const fact of rows) {
              if (fact.args[0] !== undefined && factTermsMatch(fact.args[0], arg0)) {
                selectedFactsMap.set(fact.id, fact);
              }
            }
            if (!completePredicates.has(pred) && !truncatedPredicates.has(pred)) {
              addBoundKey(completeBoundKeys, pred, formatArg0BoundKey(arg0));
            }
          }
        }
      } else if (arg1 !== undefined && arg1.kind !== "variable") {
        const key = termLookupKey(arg1);
        if (key !== undefined) {
          const probeLimit = requestedFactsPerKey !== undefined ? requestedFactsPerKey + 1 : undefined;
          const rows = lookupExactInProbeCached(pred, key, probeLimit);
          if (requestedFactsPerKey !== undefined && rows.length > requestedFactsPerKey) {
            truncatedPredicates.add(pred);
          } else {
            for (const fact of rows) {
              if (fact.args[1] !== undefined && factTermsMatch(fact.args[1], arg1)) {
                selectedFactsMap.set(fact.id, fact);
              }
            }
            if (!completePredicates.has(pred) && !truncatedPredicates.has(pred)) {
              addBoundKey(completeBoundKeys, pred, formatArg1BoundKey(arg1));
            }
          }
        }
      } else if (isPredicateSparseCached(pred)) {
        for (const fact of lookupSparsePredicateCached(pred)) {
          selectedFactsMap.set(fact.id, fact);
        }
        completePredicates.add(pred);
      } else {
        truncatedPredicates.add(pred);
      }
    }

    // Phase 1F: Optional bounded advisory expansion (strictly isolated & marked truncated).
    const advisoryFacts: KnowledgeFact[] = [];
    const advisoryFactIds = new Set<string>();
    let activationHopsUsed = 0;

    if (input.budget.maxAdvisoryFacts > 0 && input.budget.maxActivationHops > 0) {
      const sortedSeeds = uniqueSorted([...activeConcepts]);
      const seedLimit = input.budget.maxAdvisorySeeds ?? sortedSeeds.length;
      let frontier = sortedSeeds.slice(0, Math.max(0, seedLimit));
      const visitedAdvisory = new Set<string>(frontier);

      for (let hop = 0; hop < input.budget.maxActivationHops && frontier.length > 0; hop += 1) {
        const hopCandidates = new Map<string, KnowledgeFact>();
        for (const concept of frontier) {
          const remaining = Math.max(1, input.budget.maxAdvisoryFacts - advisoryFacts.length + 8);
          for (const raw of store.lookupFactsForConcept(concept, "both", undefined, remaining)) {
            if (selectedFactsMap.has(raw.id) || advisoryFactIds.has(raw.id)) continue;
            if (completePredicates.has(raw.predicate)) continue;
            hopCandidates.set(raw.id, decodeFactFromFxkm(raw));
          }
        }
        const sortedCandidates = [...hopCandidates.values()].sort((left, right) =>
          compareCodeUnits(left.id, right.id)
        );
        if (sortedCandidates.length === 0) break;

        activationHopsUsed += 1;
        const nextFrontier = new Set<string>();
        for (const fact of sortedCandidates) {
          truncatedPredicates.add(fact.predicate);
          if (advisoryFacts.length >= input.budget.maxAdvisoryFacts) continue;
          advisoryFacts.push(fact);
          advisoryFactIds.add(fact.id);
          for (const arg of fact.args) {
            if (
              arg.kind === "literal" &&
              typeof arg.value === "string" &&
              arg.value.length > 0 &&
              !visitedAdvisory.has(arg.value)
            ) {
              visitedAdvisory.add(arg.value);
              nextFrontier.add(arg.value);
            }
          }
        }
        frontier = uniqueSorted([...nextFrontier]);
      }

      for (const pred of truncatedPredicates) {
        completePredicates.delete(pred);
        completeBoundKeys.delete(pred);
      }
    }

    const selectedFacts = [...selectedFactsMap.values()].sort((left, right) =>
      compareCodeUnits(left.id, right.id)
    );
    const frozenCompletePredicates = Object.freeze(uniqueSorted([...completePredicates]));
    const frozenTruncatedPredicates = Object.freeze(uniqueSorted([...truncatedPredicates]));
    const frozenBoundKeys = new Map<string, readonly string[]>();
    for (const pred of uniqueSorted([...completeBoundKeys.keys()])) {
      const keys = completeBoundKeys.get(pred);
      if (keys === undefined || keys.size === 0) continue;
      frozenBoundKeys.set(pred, Object.freeze(uniqueSorted([...keys])));
    }

    const sliceDigest = computeSliceDigest({
      retrievalPolicyVersion: KB_SLICE_RETRIEVAL_POLICY_VERSION,
      mountedLayerDigests: mountedLayers,
      workspaceEpoch,
      factIds: selectedFacts.map((fact) => fact.id),
      lexiconIds: selectedLexicon.map((entry) => entry.id),
      ruleIds: selectedRules.map((rule) => rule.id),
      advisoryFactIds: advisoryFacts.map((fact) => fact.id),
      completePredicates: frozenCompletePredicates,
      completeBoundKeys: frozenBoundKeys,
      truncatedPredicates: frozenTruncatedPredicates
    });

    const manifest: SliceManifest = Object.freeze({
      retrievalPolicyVersion: KB_SLICE_RETRIEVAL_POLICY_VERSION,
      mountedLayerDigests: mountedLayers,
      workspaceEpoch,
      sliceDigest,
      completePredicates: frozenCompletePredicates,
      completeBoundKeys: frozenBoundKeys,
      truncatedPredicates: frozenTruncatedPredicates,
      budgetUsed: Object.freeze({
        facts: selectedFacts.length,
        lexicon: selectedLexicon.length,
        rules: selectedRules.length,
        activationHops: activationHopsUsed
      })
    });

    const packIds = options.packIds ?? mountedLayers.map((layer) => layer.packId);
    const kbSlice = buildSliceKnowledgeBase(
      sliceDigest,
      packIds,
      selectedFacts,
      selectedLexicon,
      selectedRules,
      (child, ancestor) => store.isSubtypeOf(child, ancestor)
    );

    return Object.freeze({
      kb: kbSlice,
      manifest,
      advisoryFacts: Object.freeze(advisoryFacts),
      isAtomComplete: (atom: FactAtom) =>
        isGroundStringIsAAtom(atom) || isAtomCompleteInManifest(manifest, atom)
    });
  }

  async function lookupExactFacts(
    queries: readonly FactLookupKey[]
  ): Promise<readonly KnowledgeFact[]> {
    const matched = new Map<string, KnowledgeFact>();
    for (const query of queries) {
      const rows =
        query.arg0 !== undefined && query.arg0.kind !== "variable"
          ? store.lookupFacts(query.predicate, termLookupKey(query.arg0), requestedFactsPerKey)
          : query.arg1 !== undefined && query.arg1.kind !== "variable"
            ? store.lookupFactsForConcept(termLookupKey(query.arg1) ?? "", "in", query.predicate, requestedFactsPerKey)
            : store.lookupFacts(query.predicate, undefined, 4096);
      for (const raw of rows) {
        const fact = decodeFactFromFxkm(raw);
        if (query.arg0 !== undefined && (fact.args[0] === undefined || !factTermsMatch(fact.args[0], query.arg0))) continue;
        if (query.arg1 !== undefined && (fact.args[1] === undefined || !factTermsMatch(fact.args[1], query.arg1))) continue;
        matched.set(fact.id, fact);
      }
    }
    return [...matched.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  }

  async function lookupExactActionRisk(
    actionNames: readonly string[]
  ): Promise<ReadonlyMap<string, ActionRiskClassification>> {
    const result = new Map<string, ActionRiskClassification>();
    for (const actionName of uniqueSorted(actionNames)) {
      const aliasRaw = store.lookupFacts("action_alias", actionName, 8)[0];
      const aliasFact = aliasRaw !== undefined ? decodeFactFromFxkm(aliasRaw) : undefined;
      const concept = literalStringAt(aliasFact, 1) ?? actionName;
      const riskRaw = store.lookupFacts("action_risk", concept, 8)[0];
      const riskFact = riskRaw !== undefined ? decodeFactFromFxkm(riskRaw) : undefined;
      const risk = literalStringAt(riskFact, 1);
      if (risk === undefined) continue;
      const reqPermTerm = riskFact?.args[3];
      result.set(actionName, {
        actionName,
        concept,
        risk,
        requiresPermission: reqPermTerm?.kind === "literal" && reqPermTerm.value === true,
        ...(riskFact !== undefined ? { factId: riskFact.id } : {})
      });
    }
    return result;
  }

  async function lookupRulesForIncrementalVerify(
    rule: ConnectionRule
  ): Promise<readonly ConnectionRule[]> {
    const matched = new Map<string, ConnectionRule>();
    if (rule.kind === "fact") {
      const targetPred = rule.assert.predicate;
      for (const raw of store.lookupRulesByTriggers([targetPred], [targetPred], [], [])) {
        const candidate = decodeRuleFromFxkm(raw);
        matched.set(candidate.id, candidate);
      }
    } else if (rule.kind === "transition") {
      const whenPreds = rule.when.map((clause) => clause.atom.predicate);
      const { signature: whenSig } = normalizeConditionClauses(rule.when);
      for (const raw of store.lookupRulesByTriggers([], whenPreds, [rule.do.action], [])) {
        const candidate = decodeRuleFromFxkm(raw);
        if (
          candidate.id === rule.id ||
          (candidate.kind === "transition" &&
            (candidate.do.action === rule.do.action ||
              normalizeConditionClauses(candidate.when).signature === whenSig))
        ) {
          matched.set(candidate.id, candidate);
        }
      }
    } else {
      for (const raw of store.lookupRulesByTriggers([rule.goal.predicate], [], [], [])) {
        const candidate = decodeRuleFromFxkm(raw);
        matched.set(candidate.id, candidate);
      }
    }
    return [...matched.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  }

  return {
    epoch: async () => store.getStats().workspaceEpoch,
    materializeWorkingSet,
    lookupExactFacts,
    lookupExactActionRisk,
    lookupRulesForIncrementalVerify,
    checkIsA: async (child: string, ancestor: string) => store.isSubtypeOf(child, ancestor),
    close: async () => {
      cache.clear();
      if (ownsStore) {
        store.close();
      }
    }
  };
}
