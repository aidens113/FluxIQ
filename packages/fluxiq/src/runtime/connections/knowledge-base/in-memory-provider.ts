import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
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
import { analyzeText, extractCurrencyCodes } from "../grounding/index.ts";
import { normalizeConditionClauses } from "./clause-signature.ts";
import type {
  ActionRiskClassification,
  FactLookupKey,
  KBQueryProvider,
  MaterializeWorkingSetInput,
  SnapshotKnowledgeSlice
} from "./query-provider.ts";
import { compareCodeUnits, getEvidenceGradeRank, getLayerRank } from "./ranking.ts";
import { buildRelationClosureIndex } from "./relation-closures.ts";
import {
  KB_SLICE_RETRIEVAL_POLICY_VERSION,
  computeSliceDigest,
  formatArg0BoundKey,
  formatArg1BoundKey,
  isAtomCompleteInManifest
} from "./slice-completeness.ts";
import type { MountedLayerDigest, SliceManifest } from "./slice-completeness.ts";
import type { CompiledKnowledgeBase, FactRuleStratumBucket } from "./types.ts";

const BUILTIN_PREDICATES = new Set(["is_a", "input_binding", "text_contains", "matches_query"]);
const RESERVED_VALUE_TYPES = new Set(["nodeId", "string", "number", "boolean"]);
const EXACT_SAFETY_PREDICATES = new Set(["action_alias", "action_risk"]);

/** Optional configuration for `createInMemoryKbQueryProvider`. */
export type InMemoryKbQueryProviderOptions = {
  readonly workspaceEpoch?: number;
  readonly getEpoch?: () => number;
};

type IndexedLexiconPhrase = {
  readonly entry: ConceptLexiconEntry;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
};

type LexiconPhraseIndex = {
  readonly currencyEntries: readonly ConceptLexiconEntry[];
  readonly byPivotLemma: ReadonlyMap<string, readonly IndexedLexiconPhrase[]>;
  readonly byPivotToken: ReadonlyMap<string, readonly IndexedLexiconPhrase[]>;
};

type GoalSummary = {
  readonly goalKinds: Set<string>;
  readonly goalPredicates: Set<string>;
  readonly goalClauses: ConditionClause[];
  readonly concepts: Set<string>;
};

function pushToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing !== undefined) existing.push(value);
  else map.set(key, [value]);
}

function addBoundKey(target: Map<string, Set<string>>, predicate: string, key: string): void {
  const existing = target.get(predicate);
  if (existing !== undefined) existing.add(key);
  else target.set(predicate, new Set([key]));
}

function uniqueSortedStrings(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function normalizeSurfaceForm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function compareRulePriority(left: ConnectionRule, right: ConnectionRule): number {
  const layerDiff = getLayerRank(right.layer) - getLayerRank(left.layer);
  if (layerDiff !== 0) return layerDiff;
  const gradeDiff = getEvidenceGradeRank(right.evidenceGrade) - getEvidenceGradeRank(left.evidenceGrade);
  if (gradeDiff !== 0) return gradeDiff;
  return compareCodeUnits(left.id, right.id);
}

function factTermsMatch(left: FactTerm, right: FactTerm): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "nodeId" && right.kind === "nodeId") return left.nodeId === right.nodeId;
  if (left.kind === "literal" && right.kind === "literal") return left.value === right.value;
  if (left.kind === "variable" && right.kind === "variable") {
    return left.name === right.name && left.valueType === right.valueType;
  }
  return false;
}

function literalStringAt(fact: KnowledgeFact | undefined, index: number): string | undefined {
  const term = fact?.args[index];
  return term?.kind === "literal" && typeof term.value === "string" ? term.value : undefined;
}

function createLazyClosure(
  edges: ReadonlyMap<string, ReadonlySet<string>>
): (concept: string) => ReadonlySet<string> {
  const memo = new Map<string, ReadonlySet<string>>();
  const inProgress = new Set<string>();
  const closureOf = (concept: string): ReadonlySet<string> => {
    const known = memo.get(concept);
    if (known !== undefined) return known;
    if (inProgress.has(concept)) return new Set<string>();
    inProgress.add(concept);
    const reached = new Set<string>();
    for (const next of edges.get(concept) ?? []) {
      if (next === concept) continue;
      reached.add(next);
      for (const beyond of closureOf(next)) {
        if (beyond !== concept) reached.add(beyond);
      }
    }
    inProgress.delete(concept);
    memo.set(concept, reached);
    return reached;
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

function pickPivotTerm(terms: readonly string[], counts: ReadonlyMap<string, number>): string | undefined {
  let best = terms[0];
  let bestCount = best !== undefined ? (counts.get(best) ?? 0) : Number.POSITIVE_INFINITY;
  for (let index = 1; index < terms.length; index += 1) {
    const candidate = terms[index];
    if (candidate === undefined) continue;
    const count = counts.get(candidate) ?? 0;
    if (count < bestCount || (count === bestCount && compareCodeUnits(candidate, best ?? "") < 0)) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function buildLexiconPhraseIndex(lexicon: readonly ConceptLexiconEntry[]): LexiconPhraseIndex {
  const currencyCodeSet = new Set(extractCurrencyCodes(lexicon));
  const currencyEntries: ConceptLexiconEntry[] = [];
  const analyzedPhrases: IndexedLexiconPhrase[] = [];
  const lemmaCounts = new Map<string, number>();
  const tokenCounts = new Map<string, number>();

  for (const entry of lexicon) {
    if (entry.partOfSpeech === "symbol" && currencyCodeSet.has(entry.concept)) {
      currencyEntries.push(entry);
    }
    const forms = entry.synonyms?.length ? [...entry.surfaceForms, ...entry.synonyms] : entry.surfaceForms;
    const seenNormalized = new Set<string>();
    for (const rawForm of forms) {
      const analyzed = analyzeText(rawForm);
      if (analyzed.tokens.length === 0 || seenNormalized.has(analyzed.normalized)) continue;
      seenNormalized.add(analyzed.normalized);
      analyzedPhrases.push({ entry, tokens: analyzed.tokens, lemmas: analyzed.lemmas });
      for (const lemma of new Set(analyzed.lemmas)) lemmaCounts.set(lemma, (lemmaCounts.get(lemma) ?? 0) + 1);
      for (const token of new Set(analyzed.tokens)) tokenCounts.set(token, (tokenCounts.get(token) ?? 0) + 1);
    }
  }

  const byPivotLemma = new Map<string, IndexedLexiconPhrase[]>();
  const byPivotToken = new Map<string, IndexedLexiconPhrase[]>();
  for (const indexed of analyzedPhrases) {
    const pivotLemma = pickPivotTerm(indexed.lemmas, lemmaCounts);
    if (pivotLemma !== undefined) pushToMapArray(byPivotLemma, pivotLemma, indexed);
    const pivotToken = pickPivotTerm(indexed.tokens, tokenCounts);
    if (pivotToken !== undefined) pushToMapArray(byPivotToken, pivotToken, indexed);
  }
  return { currencyEntries, byPivotLemma, byPivotToken };
}

function collectAtomTerms(atom: FactAtom, concepts: Set<string>): void {
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) {
      concepts.add(arg.value);
    } else if (arg.kind === "variable" && arg.valueType !== undefined && !RESERVED_VALUE_TYPES.has(arg.valueType)) {
      concepts.add(arg.valueType);
    }
  }
}

function summarizeGoal(goal: GoalSpec): GoalSummary {
  const summary: GoalSummary = {
    goalKinds: new Set(),
    goalPredicates: new Set(),
    goalClauses: [],
    concepts: new Set()
  };
  const visit = (current: GoalSpec): void => {
    summary.goalKinds.add(current.kind);
    for (const value of Object.values(current.inputBindings ?? {})) {
      if (typeof value === "string" && value.length > 0) summary.concepts.add(value);
    }
    for (const constraint of current.constraints ?? []) {
      if (constraint.value.kind === "literal" && typeof constraint.value.value === "string") {
        summary.concepts.add(constraint.value.value);
      }
    }
    for (const clause of current.verify ?? []) {
      summary.goalPredicates.add(clause.atom.predicate);
      summary.goalClauses.push(clause);
      collectAtomTerms(clause.atom, summary.concepts);
    }
    if (current.kind === "achieve_facts") {
      for (const clause of current.facts) {
        summary.goalPredicates.add(clause.atom.predicate);
        summary.goalClauses.push(clause);
        collectAtomTerms(clause.atom, summary.concepts);
      }
    } else if (current.kind === "extract_data") {
      if (current.fromPattern !== undefined) {
        summary.goalPredicates.add(current.fromPattern.predicate);
        summary.goalClauses.push({ atom: current.fromPattern });
        collectAtomTerms(current.fromPattern, summary.concepts);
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
  return summary;
}

function ruleMatchesActiveContext(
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

function collectClauseConcepts(clauses: readonly ConditionClause[], target: Set<string>): void {
  for (const clause of clauses) collectAtomTerms(clause.atom, target);
}

function buildSliceKnowledgeBase(
  baseKb: CompiledKnowledgeBase,
  selectedFacts: readonly KnowledgeFact[],
  selectedLexicon: readonly ConceptLexiconEntry[],
  selectedRules: readonly ConnectionRule[]
): CompiledKnowledgeBase {
  const factsById = new Map<string, KnowledgeFact>();
  const factsByPredicate = new Map<string, KnowledgeFact[]>();
  const directParentsByConcept = new Map<string, Set<string>>();
  for (const fact of selectedFacts) {
    factsById.set(fact.id, fact);
    pushToMapArray(factsByPredicate, fact.predicate, fact);
    if (fact.predicate === "is_a" && fact.args.length === 2) {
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
  const descendantsOf = createLazyClosure(invertEdges(directParentsByConcept));
  const lexiconById = new Map<string, ConceptLexiconEntry>();
  const lexiconByConcept = new Map<string, ConceptLexiconEntry[]>();
  const lexiconBySurfaceForm = new Map<string, ConceptLexiconEntry[]>();
  for (const entry of selectedLexicon) {
    lexiconById.set(entry.id, entry);
    pushToMapArray(lexiconByConcept, entry.concept, entry);
    const seenForms = new Set<string>();
    for (const rawForm of [...entry.surfaceForms, ...(entry.synonyms ?? [])]) {
      const normalized = normalizeSurfaceForm(rawForm);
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
    } else if (rule.kind === "transition") transitionRules.push(rule);
    else methodRules.push(rule);
  }
  const factRulesByStratum: FactRuleStratumBucket[] = [...stratumMap.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([stratum, bucketRules]) => ({ stratum, rules: Object.freeze([...bucketRules].sort(compareRulePriority)) }));
  const sortedFactRules = [...factRules].sort((a, b) =>
    a.stratum !== b.stratum ? a.stratum - b.stratum : compareRulePriority(a, b)
  );
  const sortedTransitionRules = [...transitionRules].sort(compareRulePriority);
  const transitionRulesByAction = new Map<string, TransitionRule[]>();
  for (const rule of sortedTransitionRules) pushToMapArray(transitionRulesByAction, rule.do.action, rule);
  const sortedMethodRules = [...methodRules].sort(compareRulePriority);
  const methodRulesByGoalPredicate = new Map<string, MethodRule[]>();
  for (const rule of sortedMethodRules) pushToMapArray(methodRulesByGoalPredicate, rule.goal.predicate, rule);
  return Object.freeze({
    modelDigest: baseKb.modelDigest, packIds: baseKb.packIds, packs: baseKb.packs,
    ...(baseKb.environmentId !== undefined ? { environmentId: baseKb.environmentId } : {}),
    facts: Object.freeze([...selectedFacts]), factsById, factsByPredicate, directParentsByConcept,
    ancestorsOf, descendantsOf,
    relations: buildRelationClosureIndex(selectedFacts, directParentsByConcept),
    isSubtypeOf: (child: string, ancestor: string) => child === ancestor || ancestorsOf(child).has(ancestor),
    lexicon: Object.freeze([...selectedLexicon]), lexiconById, lexiconByConcept, lexiconBySurfaceForm,
    factRules: Object.freeze(sortedFactRules), factRulesByStratum: Object.freeze(factRulesByStratum),
    factRulesByPredicate, transitionRules: Object.freeze(sortedTransitionRules), transitionRulesByAction,
    methodRules: Object.freeze(sortedMethodRules), methodRulesByGoalPredicate, rulesById
  });
}

/**
 * Reference `KBQueryProvider` wrapping an existing `CompiledKnowledgeBase` with deterministic
 * two-phase working-set materialization:
 * 1. Token/lemma-filtered lexicon slice (currency symbol entries always exact & unbudgeted).
 * 2. Active goal/action/concept-triggered rules (including stratum-ordered `FactRule` closure).
 * 3. Exact, unbudgeted safety/risk lookups (`action_alias`, `action_risk`).
 * 4. Exact, unbudgeted `is_a` ancestor closures for active concepts (cycle-safe).
 * 5. Exact, unbudgeted bound rule-body facts (and verified-empty predicates for K3 soundness).
 * 6. Optional bounded advisory expansion isolated in `advisoryFacts` and marked `"truncated"`.
 */
export function createInMemoryKbQueryProvider(
  kb: CompiledKnowledgeBase,
  options?: InMemoryKbQueryProviderOptions
): KBQueryProvider {
  const staticEpoch = options?.workspaceEpoch ?? 0;
  const readEpoch = (): number => options?.getEpoch?.() ?? staticEpoch;

  const mountedLayerDigests: readonly MountedLayerDigest[] = Object.freeze(
    kb.packs
      .map((pack) => ({
        layer: pack.layer,
        packId: pack.id,
        digest: pack.digest ?? computeKnowledgePackDigest(pack)
      }))
      .sort((left, right) => {
        const rankDiff = getLayerRank(left.layer) - getLayerRank(right.layer);
        if (rankDiff !== 0) return rankDiff;
        const packDiff = compareCodeUnits(left.packId, right.packId);
        return packDiff !== 0 ? packDiff : compareCodeUnits(left.digest, right.digest);
      })
  );

  const factOrderIndex = new Map<string, number>();
  kb.facts.forEach((fact, index) => {
    if (!factOrderIndex.has(fact.id)) factOrderIndex.set(fact.id, index);
  });
  const lexiconOrderIndex = new Map<string, number>();
  kb.lexicon.forEach((entry, index) => {
    if (!lexiconOrderIndex.has(entry.id)) lexiconOrderIndex.set(entry.id, index);
  });

  const lexiconIndex = buildLexiconPhraseIndex(kb.lexicon);
  const isAFactsByChild = new Map<string, KnowledgeFact[]>();
  const factsByStringEndpoint = new Map<string, KnowledgeFact[]>();

  for (const fact of kb.facts) {
    if (fact.predicate === "is_a" && fact.args.length === 2) {
      const child = literalStringAt(fact, 0);
      if (child !== undefined) pushToMapArray(isAFactsByChild, child, fact);
      continue;
    }
    if (EXACT_SAFETY_PREDICATES.has(fact.predicate)) continue;
    const seenEndpoints = new Set<string>();
    for (const arg of fact.args) {
      if (arg.kind !== "literal" || typeof arg.value !== "string" || arg.value.length === 0) continue;
      if (seenEndpoints.has(arg.value)) continue;
      seenEndpoints.add(arg.value);
      pushToMapArray(factsByStringEndpoint, arg.value, fact);
    }
  }

  const whenSigCache = new Map<string, string>();
  const getNormalizedWhenSig = (rule: TransitionRule): string => {
    const cached = whenSigCache.get(rule.id);
    if (cached !== undefined) return cached;
    const { signature } = normalizeConditionClauses(rule.when);
    whenSigCache.set(rule.id, signature);
    return signature;
  };

  const materializeWorkingSet = async (
    input: MaterializeWorkingSetInput
  ): Promise<SnapshotKnowledgeSlice> => {
    const workspaceEpoch = readEpoch();
    const goalSummary = summarizeGoal(input.goal);

    const offeredActions = new Set<string>();
    for (const action of input.offeredActions) {
      if (Object.hasOwn(input.environment.actions, action)) offeredActions.add(action);
    }
    for (const [actionName, declaration] of Object.entries(input.environment.actions)) {
      if (declaration.offeredOn === "shown") offeredActions.add(actionName);
    }

    // Phase 1A: Exact, unbudgeted token/lemma-filtered lexicon slice (+ currency symbol entries).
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

    const selectedLexiconMap = new Map<string, ConceptLexiconEntry>();
    for (const currencyEntry of lexiconIndex.currencyEntries) {
      selectedLexiconMap.set(currencyEntry.id, currencyEntry);
    }
    const candidatePhrases = new Set<IndexedLexiconPhrase>();
    for (const lemma of activeLemmas) {
      for (const phrase of lexiconIndex.byPivotLemma.get(lemma) ?? []) candidatePhrases.add(phrase);
    }
    for (const token of activeTokens) {
      for (const phrase of lexiconIndex.byPivotToken.get(token) ?? []) candidatePhrases.add(phrase);
    }
    for (const phrase of candidatePhrases) {
      if (selectedLexiconMap.has(phrase.entry.id)) continue;
      if (
        phrase.tokens.every((token) => activeTokens.has(token)) ||
        phrase.lemmas.every((lemma) => activeLemmas.has(lemma))
      ) {
        selectedLexiconMap.set(phrase.entry.id, phrase.entry);
      }
    }

    const selectedLexicon = [...selectedLexiconMap.values()].sort(
      (left, right) => (lexiconOrderIndex.get(left.id) ?? 0) - (lexiconOrderIndex.get(right.id) ?? 0)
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

    // Phase 1B: Exact, unbudgeted triggered rules.
    const selectedRulesMap = new Map<string, ConnectionRule>();
    const activeRuleClauses: ConditionClause[] = [...goalSummary.goalClauses];
    const safetyActionNames = new Set<string>(offeredActions);

    for (const rule of kb.methodRules) {
      if (rule.enabled === false || !goalSummary.goalPredicates.has(rule.goal.predicate)) continue;
      selectedRulesMap.set(rule.id, rule);
      activeRuleClauses.push(...rule.when, ...rule.verify);
      collectAtomTerms(rule.goal, activeConcepts);
      collectClauseConcepts(rule.when, activeConcepts);
      collectClauseConcepts(rule.verify, activeConcepts);
      for (const step of rule.steps) {
        if (step.kind === "action") safetyActionNames.add(step.action.action);
        else collectAtomTerms(step.goal, activeConcepts);
      }
    }
    for (const rule of kb.transitionRules) {
      if (rule.enabled === false || !offeredActions.has(rule.do.action)) continue;
      if (!ruleMatchesActiveContext(rule.when, offeredActions, activeLexiconConcepts, goalSummary.goalKinds)) continue;
      selectedRulesMap.set(rule.id, rule);
      safetyActionNames.add(rule.do.action);
      activeRuleClauses.push(...rule.when);
      collectClauseConcepts(rule.when, activeConcepts);
    }
    const producedByActiveFactRules = new Set<string>();
    for (const bucket of kb.factRulesByStratum) {
      for (const rule of bucket.rules) {
        if (rule.enabled === false || rule.evidenceGrade === "refuted" || rule.evidenceGrade === "needs_refinement") continue;
        if (!ruleMatchesActiveContext(rule.when, offeredActions, activeLexiconConcepts, goalSummary.goalKinds)) continue;
        const missingDerivedDep = rule.when.some((clause) => {
          if ((clause.expectedTruth ?? "true") === "unknown") return false;
          const pred = clause.atom.predicate;
          if (BUILTIN_PREDICATES.has(pred)) return false;
          return kb.factRulesByPredicate.has(pred) && !kb.factsByPredicate.has(pred) && !producedByActiveFactRules.has(pred);
        });
        if (missingDerivedDep) continue;
        selectedRulesMap.set(rule.id, rule);
        producedByActiveFactRules.add(rule.assert.predicate);
        activeRuleClauses.push(...rule.when);
        collectAtomTerms(rule.assert, activeConcepts);
        collectClauseConcepts(rule.when, activeConcepts);
      }
    }

    const selectedRules = [...selectedRulesMap.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
    const selectedFactsMap = new Map<string, KnowledgeFact>();
    const completePredicates = new Set<string>();
    const completeBoundKeys = new Map<string, Set<string>>();

    // Phase 1C: Exact, unbudgeted safety/risk lookups (`action_alias`, `action_risk`).
    const sortedSafetyActions = [...safetyActionNames].sort(compareCodeUnits);
    const safetyConcepts = new Set<string>(sortedSafetyActions);
    const aliasFacts = kb.factsByPredicate.get("action_alias") ?? [];
    for (const actionName of sortedSafetyActions) {
      for (const fact of aliasFacts) {
        if (literalStringAt(fact, 0) !== actionName) continue;
        selectedFactsMap.set(fact.id, fact);
        const aliased = literalStringAt(fact, 1);
        if (aliased !== undefined) {
          safetyConcepts.add(aliased);
          activeConcepts.add(aliased);
        }
      }
      addBoundKey(completeBoundKeys, "action_alias", formatArg0BoundKey({ kind: "literal", value: actionName }));
    }
    const riskFacts = kb.factsByPredicate.get("action_risk") ?? [];
    for (const concept of [...safetyConcepts].sort(compareCodeUnits)) {
      for (const fact of riskFacts) {
        if (literalStringAt(fact, 0) === concept) selectedFactsMap.set(fact.id, fact);
      }
      addBoundKey(completeBoundKeys, "action_risk", formatArg0BoundKey({ kind: "literal", value: concept }));
    }

    // Phase 1D: Exact, unbudgeted `is_a` ancestor closure (cycle-safe iterative BFS).
    const visitedConcepts = new Set<string>();
    const queue = [...activeConcepts].sort(compareCodeUnits);
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || visitedConcepts.has(current)) continue;
      visitedConcepts.add(current);
      for (const fact of isAFactsByChild.get(current) ?? []) {
        selectedFactsMap.set(fact.id, fact);
        const parent = literalStringAt(fact, 1);
        if (parent !== undefined && !visitedConcepts.has(parent)) queue.push(parent);
      }
      addBoundKey(completeBoundKeys, "is_a", formatArg0BoundKey({ kind: "literal", value: current }));
    }

    // Phase 1E: Exact, unbudgeted rule-body & goal fact lookups (+ empty-predicate completeness).
    for (const clause of activeRuleClauses) {
      const pred = clause.atom.predicate;
      if (BUILTIN_PREDICATES.has(pred) || EXACT_SAFETY_PREDICATES.has(pred)) continue;
      const predFacts = kb.factsByPredicate.get(pred);
      if (predFacts === undefined || predFacts.length === 0) {
        completePredicates.add(pred);
        continue;
      }
      const arg0 = clause.atom.args[0];
      const arg1 = clause.atom.args[1];
      if (arg0 !== undefined && arg0.kind !== "variable") {
        for (const fact of predFacts) {
          if (fact.args[0] !== undefined && factTermsMatch(fact.args[0], arg0)) selectedFactsMap.set(fact.id, fact);
        }
        if (!completePredicates.has(pred)) addBoundKey(completeBoundKeys, pred, formatArg0BoundKey(arg0));
      } else if (arg1 !== undefined && arg1.kind !== "variable") {
        for (const fact of predFacts) {
          if (fact.args[1] !== undefined && factTermsMatch(fact.args[1], arg1)) selectedFactsMap.set(fact.id, fact);
        }
        if (!completePredicates.has(pred)) addBoundKey(completeBoundKeys, pred, formatArg1BoundKey(arg1));
      } else {
        for (const fact of predFacts) selectedFactsMap.set(fact.id, fact);
        completePredicates.add(pred);
      }
    }

    // Phase 1F: Optional bounded advisory expansion (isolated in `advisoryFacts`, marked truncated).
    const advisoryFacts: KnowledgeFact[] = [];
    const advisoryFactIds = new Set<string>();
    const truncatedPredicates = new Set<string>();
    let activationHopsUsed = 0;

    if (input.budget.maxAdvisoryFacts > 0 && input.budget.maxActivationHops > 0) {
      const sortedSeeds = [...activeConcepts].sort(compareCodeUnits);
      const seedLimit = input.budget.maxAdvisorySeeds ?? sortedSeeds.length;
      let frontier = sortedSeeds.slice(0, Math.max(0, seedLimit));
      const visitedAdvisory = new Set<string>(frontier);

      for (let hop = 0; hop < input.budget.maxActivationHops && frontier.length > 0; hop += 1) {
        const hopCandidates = new Map<string, KnowledgeFact>();
        for (const concept of frontier) {
          for (const fact of factsByStringEndpoint.get(concept) ?? []) {
            if (selectedFactsMap.has(fact.id) || advisoryFactIds.has(fact.id)) continue;
            if (completePredicates.has(fact.predicate)) continue;
            hopCandidates.set(fact.id, fact);
          }
        }
        const sortedCandidates = [...hopCandidates.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
        if (sortedCandidates.length === 0) break;

        activationHopsUsed += 1;
        const nextFrontier = new Set<string>();
        for (const fact of sortedCandidates) {
          truncatedPredicates.add(fact.predicate);
          if (advisoryFacts.length >= input.budget.maxAdvisoryFacts) continue;
          advisoryFacts.push(fact);
          advisoryFactIds.add(fact.id);
          for (const arg of fact.args) {
            if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0 && !visitedAdvisory.has(arg.value)) {
              visitedAdvisory.add(arg.value);
              nextFrontier.add(arg.value);
            }
          }
        }
        frontier = [...nextFrontier].sort(compareCodeUnits);
      }

      for (const pred of truncatedPredicates) {
        completePredicates.delete(pred);
        completeBoundKeys.delete(pred);
      }
    }

    const selectedFacts = [...selectedFactsMap.values()].sort(
      (left, right) => (factOrderIndex.get(left.id) ?? 0) - (factOrderIndex.get(right.id) ?? 0)
    );
    const frozenCompletePredicates = Object.freeze([...completePredicates].sort(compareCodeUnits));
    const frozenTruncatedPredicates = Object.freeze([...truncatedPredicates].sort(compareCodeUnits));
    const frozenBoundKeys = new Map<string, readonly string[]>();
    for (const pred of [...completeBoundKeys.keys()].sort(compareCodeUnits)) {
      const keys = completeBoundKeys.get(pred);
      if (keys === undefined || keys.size === 0) continue;
      frozenBoundKeys.set(pred, Object.freeze([...keys].sort(compareCodeUnits)));
    }

    const sliceDigest = computeSliceDigest({
      retrievalPolicyVersion: KB_SLICE_RETRIEVAL_POLICY_VERSION,
      mountedLayerDigests,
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
      mountedLayerDigests,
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

    return Object.freeze({
      kb: buildSliceKnowledgeBase(kb, selectedFacts, selectedLexicon, selectedRules),
      manifest,
      advisoryFacts: Object.freeze(advisoryFacts),
      isAtomComplete: (atom: FactAtom) => isAtomCompleteInManifest(manifest, atom)
    });
  };

  const lookupExactFacts = async (queries: readonly FactLookupKey[]): Promise<readonly KnowledgeFact[]> => {
    const matched = new Map<string, KnowledgeFact>();
    for (const query of queries) {
      for (const fact of kb.factsByPredicate.get(query.predicate) ?? []) {
        if (query.arg0 !== undefined && (fact.args[0] === undefined || !factTermsMatch(fact.args[0], query.arg0))) continue;
        if (query.arg1 !== undefined && (fact.args[1] === undefined || !factTermsMatch(fact.args[1], query.arg1))) continue;
        matched.set(fact.id, fact);
      }
    }
    return [...matched.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  };

  const lookupExactActionRisk = async (
    actionNames: readonly string[]
  ): Promise<ReadonlyMap<string, ActionRiskClassification>> => {
    const result = new Map<string, ActionRiskClassification>();
    const aliases = kb.factsByPredicate.get("action_alias") ?? [];
    const risks = kb.factsByPredicate.get("action_risk") ?? [];
    for (const actionName of uniqueSortedStrings(actionNames)) {
      const aliasFact = aliases.find((fact) => literalStringAt(fact, 0) === actionName);
      const concept = literalStringAt(aliasFact, 1) ?? actionName;
      const riskFact = risks.find((fact) => literalStringAt(fact, 0) === concept);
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
  };

  const lookupRulesForIncrementalVerify = async (rule: ConnectionRule): Promise<readonly ConnectionRule[]> => {
    const matched = new Map<string, ConnectionRule>();
    const existingSameId = kb.rulesById.get(rule.id);
    if (existingSameId !== undefined) matched.set(existingSameId.id, existingSameId);
    if (rule.kind === "fact") {
      const targetPred = rule.assert.predicate;
      for (const candidate of kb.factRules) {
        if (candidate.assert.predicate === targetPred || candidate.when.some((c) => c.atom.predicate === targetPred)) {
          matched.set(candidate.id, candidate);
        }
      }
    } else if (rule.kind === "transition") {
      const whenSig = getNormalizedWhenSig(rule);
      for (const candidate of kb.transitionRules) {
        if (candidate.do.action === rule.do.action || getNormalizedWhenSig(candidate) === whenSig) {
          matched.set(candidate.id, candidate);
        }
      }
    } else {
      for (const candidate of kb.methodRulesByGoalPredicate.get(rule.goal.predicate) ?? []) {
        matched.set(candidate.id, candidate);
      }
    }
    return [...matched.values()].sort((left, right) => compareCodeUnits(left.id, right.id));
  };

  return {
    epoch: async () => readEpoch(),
    materializeWorkingSet,
    lookupExactFacts,
    lookupExactActionRisk,
    lookupRulesForIncrementalVerify,
    checkIsA: async (child: string, ancestor: string) => kb.isSubtypeOf(child, ancestor),
    close: async () => {}
  };
}
