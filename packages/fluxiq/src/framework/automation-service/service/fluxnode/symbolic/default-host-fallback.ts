import {
  computeKnowledgePackDigest,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type GoalFilterExpr,
  type GoalSpec,
  type KnowledgeFact,
  type KnowledgeLayer,
  type KnowledgePack,
  type KnowledgePackDigestInput
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { NativeFxkmStore } from "@fluxiq/fxkm";
import {
  analyzeText,
  compileKnowledgeBase,
  isPureAddressString,
  MAX_PROSE_GROUNDING_CHARS,
  type CompiledKnowledgeBase,
  type ResolveSymbolicStepInput
} from "../../../../../runtime/connections/index.ts";
import {
  decodeFactFromFxkm,
  decodeLexiconFromFxkm,
  decodeRuleFromFxkm
} from "../../../../persistence/automation/connections/model-db/index.ts";

const LAYER_ORDER: readonly KnowledgeLayer[] = ["l1_global", "l2_environment", "l2_5_workspace", "l3_task"];
const CURRENCY_CODE_RE = /^[A-Z]{3}$/u;
const CURRENCY_TRIGGER_NAMES: ReadonlySet<string> = new Set([
  "parsed_currency",
  "container_price",
  "price",
  "currency"
]);
const MAX_ISA_EXPAND_HOPS = 3;
const MAX_TRIGGER_CLOSURE_PASSES = 8;
const MAX_FALLBACK_FIELD_ALIAS_FACTS = 4096;
const MAX_FALLBACK_ACTION_POLICY_FACTS = 1024;
const NON_TRIGGER_STRUCTURAL_ATTRIBUTES = new Set<string>(["kind", "layer"]);

type IndexedLexiconEntry = {
  readonly entry: ConceptLexiconEntry;
  readonly matchTokens: readonly string[];
  readonly alwaysInclude: boolean;
};

type StoreFallbackIndex = {
  readonly store: NativeFxkmStore;
  readonly epochKey: string;
  readonly ruleConcepts: ReadonlySet<string>;
  readonly baseLexicon: readonly IndexedLexiconEntry[];
  readonly currencyLexicon: readonly ConceptLexiconEntry[];
  readonly currencyLexiconIds: ReadonlySet<string>;
  readonly nonL1EquivalentFacts: readonly KnowledgeFact[];
  readonly tokenNegatingLexCache: Map<string, readonly IndexedLexiconEntry[]>;
};

/** Per-session memoization cache for triggered TS-reference fallback knowledge bases. */
export type FallbackKbCache = {
  fastKey?: string | undefined;
  triggerKey?: string | undefined;
  kb?: CompiledKnowledgeBase | undefined;
  storeIndex?: StoreFallbackIndex | undefined;
};

/** Clears memoized fallback knowledge-base keys after learning or gap updates. */
export function clearFallbackKbCache(cache: FallbackKbCache): void {
  cache.fastKey = undefined;
  cache.triggerKey = undefined;
  cache.kb = undefined;
  cache.storeIndex = undefined;
}

function collectAtomLiteralConcepts(
  atom: {
    readonly predicate: string;
    readonly args: readonly { readonly kind: string; readonly value?: unknown }[];
  },
  concepts: Set<string>,
  preds?: Set<string>
): void {
  preds?.add(atom.predicate);
  for (const arg of atom.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) {
      concepts.add(arg.value);
    }
  }
}

function collectRuleLiteralConcepts(rule: ConnectionRule, concepts: Set<string>): void {
  for (const clause of rule.when) collectAtomLiteralConcepts(clause.atom, concepts);
  if (rule.kind === "fact") {
    collectAtomLiteralConcepts(rule.assert, concepts);
  } else if (rule.kind === "transition") {
    for (const clause of rule.expect ?? []) {
      if (clause.kind === "fact") collectAtomLiteralConcepts(clause.atom, concepts);
    }
  } else {
    collectAtomLiteralConcepts(rule.goal, concepts);
    for (const clause of rule.verify) collectAtomLiteralConcepts(clause.atom, concepts);
    for (const step of rule.steps) {
      if (step.kind === "subgoal") collectAtomLiteralConcepts(step.goal, concepts);
    }
  }
}

function indexLexiconEntry(entry: ConceptLexiconEntry): IndexedLexiconEntry {
  const tokenSet = new Set<string>();
  let hasSymbolOnlySurface = false;
  const scanPhrase = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    const analyzed = analyzeText(trimmed);
    if (analyzed.tokens.length === 0) {
      hasSymbolOnlySurface = true;
      return;
    }
    for (const tok of analyzed.tokens) tokenSet.add(tok);
    for (const lem of analyzed.lemmas) tokenSet.add(lem);
  };
  for (const sf of entry.surfaceForms) scanPhrase(sf);
  for (const syn of entry.synonyms ?? []) scanPhrase(syn);
  return {
    entry,
    matchTokens: [...tokenSet],
    alwaysInclude: entry.layer !== "l1_global" || hasSymbolOnlySurface
  };
}

function getOrBuildStoreIndex(store: NativeFxkmStore, cache: FallbackKbCache): StoreFallbackIndex {
  const stats = typeof store.getStats === "function" ? store.getStats() : undefined;
  const epochKey = stats !== undefined
    ? `${stats.l1DigestHex}|${stats.l2DigestHexes.join(",")}|${stats.l25BaseDigestHex ?? ""}|${String(stats.workspaceEpoch)}`
    : "";
  if (
    cache.storeIndex !== undefined &&
    cache.storeIndex.store === store &&
    cache.storeIndex.epochKey === epochKey
  ) {
    return cache.storeIndex;
  }

  const seedConcepts = new Set<string>();
  for (const rawRule of store.getAllRules(false)) {
    collectRuleLiteralConcepts(decodeRuleFromFxkm(rawRule), seedConcepts);
  }

  const ruleConcepts = new Set<string>(seedConcepts);
  let frontier = [...seedConcepts];
  for (let hop = 0; hop < MAX_ISA_EXPAND_HOPS && frontier.length > 0; hop += 1) {
    const next: string[] = [];
    const enqueue = (value: string | undefined): void => {
      if (value === undefined || value.length === 0 || ruleConcepts.has(value)) return;
      ruleConcepts.add(value);
      next.push(value);
    };
    for (const concept of frontier) {
      for (const fact of store.lookupFactsForConcept(concept, "in", "is_a", 64)) enqueue(fact.arg0);
      for (const fact of store.lookupFactsForConcept(concept, "both", "negates", 128)) {
        enqueue(fact.arg0 === concept ? fact.arg1 : fact.arg0);
      }
      if (hop === 0) {
        for (const fact of store.lookupFactsForConcept(concept, "in", "indicates", 32)) enqueue(fact.arg0);
        for (const fact of store.lookupFactsForConcept(concept, "both", "equivalent_to", 32)) {
          enqueue(fact.arg0 === concept ? fact.arg1 : fact.arg0);
        }
      }
    }
    frontier = next;
  }

  const baseLexById = new Map<string, IndexedLexiconEntry>();
  const addBaseLexConcept = (concept: string): void => {
    for (const raw of store.lookupLexiconByConcept(concept, 32)) {
      if (!baseLexById.has(raw.id)) baseLexById.set(raw.id, indexLexiconEntry(decodeLexiconFromFxkm(raw)));
    }
  };
  for (const concept of ruleConcepts) addBaseLexConcept(concept);
  if (stats !== undefined && typeof store.getItemDetail === "function") {
    const scannedNeg = new Set<string>(ruleConcepts);
    const scanLayer = (prefix: "l2" | "l2_5", count: number): void => {
      for (let seq = 0; seq < count; seq += 1) {
        const detail = store.getItemDetail(`${prefix}:l:${String(seq)}`);
        if (detail === null || detail.kind !== "lexicon") continue;
        const parsed = JSON.parse(detail.payloadJson) as { concept?: string; negatesConcepts?: string[] };
        if (typeof parsed.concept !== "string" || parsed.concept.length === 0 || scannedNeg.has(parsed.concept)) continue;
        if (!Array.isArray(parsed.negatesConcepts) || parsed.negatesConcepts.length === 0) continue;
        scannedNeg.add(parsed.concept);
        addBaseLexConcept(parsed.concept);
      }
    };
    scanLayer("l2", stats.l2Count > 0 ? (stats.l2LayerStats[0]?.lexCount ?? 0) : 0);
    scanLayer("l2_5", stats.l25BaseLexicon);
  }

  const currencyById = new Map<string, ConceptLexiconEntry>();
  for (const rawFact of store.lookupFacts("currency_kind", undefined, 512)) {
    if (!CURRENCY_CODE_RE.test(rawFact.arg0)) continue;
    for (const rawLex of store.lookupLexiconByConcept(rawFact.arg0, 8)) {
      if (rawLex.partOfSpeech !== "symbol" || currencyById.has(rawLex.id)) continue;
      currencyById.set(rawLex.id, decodeLexiconFromFxkm(rawLex));
    }
  }

  const nonL1EquivalentFacts: KnowledgeFact[] = [];
  for (const rawFact of store.lookupFacts("equivalent_to", undefined, 8192)) {
    if (rawFact.layer !== "l1_global") {
      nonL1EquivalentFacts.push(decodeFactFromFxkm(rawFact));
    }
  }

  const built: StoreFallbackIndex = {
    store,
    epochKey,
    ruleConcepts,
    baseLexicon: [...baseLexById.values()],
    currencyLexicon: [...currencyById.values()],
    currencyLexiconIds: new Set(currencyById.keys()),
    nonL1EquivalentFacts,
    tokenNegatingLexCache: new Map()
  };
  cache.storeIndex = built;
  return built;
}

function collectFilterSeeds(expr: GoalFilterExpr, concepts: Set<string>): void {
  if (expr.kind === "predicate") {
    concepts.add(expr.field);
    for (const field of expr.targetFields ?? []) concepts.add(field);
    if (expr.value.kind === "literal" && typeof expr.value.value === "string" && expr.value.value.length > 0) {
      concepts.add(expr.value.value);
    }
  } else if (expr.kind === "not") {
    collectFilterSeeds(expr.expr, concepts);
  } else {
    for (const child of expr.exprs) collectFilterSeeds(child, concepts);
  }
}

function collectGoalSeeds(goal: GoalSpec, preds: Set<string>, concepts: Set<string>): void {
  const visitAtom = (atom: {
    readonly predicate: string;
    readonly args: readonly { readonly kind: string; readonly value?: unknown }[];
  }): void => {
    collectAtomLiteralConcepts(atom, concepts, preds);
  };
  for (const constraint of goal.constraints ?? []) {
    concepts.add(constraint.field);
    for (const field of constraint.targetFields ?? []) concepts.add(field);
    if (
      constraint.value.kind === "literal" &&
      typeof constraint.value.value === "string" &&
      constraint.value.value.length > 0
    ) {
      concepts.add(constraint.value.value);
    }
  }
  if (goal.kind === "achieve_facts") {
    for (const clause of goal.facts) visitAtom(clause.atom);
  } else if (goal.kind === "extract_data") {
    if (goal.fromPattern !== undefined) visitAtom(goal.fromPattern);
    if (goal.filter !== undefined) collectFilterSeeds(goal.filter, concepts);
    for (const field of goal.fields) concepts.add(field);
    if (goal.extraction?.sourceHint !== undefined) concepts.add(goal.extraction.sourceHint);
    if (goal.extraction?.sort?.field !== undefined) concepts.add(goal.extraction.sort.field);
  } else if (goal.kind === "sequence") {
    for (const step of goal.steps) collectGoalSeeds(step, preds, concepts);
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) collectGoalSeeds(alt, preds, concepts);
  } else {
    collectGoalSeeds(goal.source, preds, concepts);
    collectGoalSeeds(goal.itemGoal, preds, concepts);
  }
  for (const clause of goal.verify ?? []) visitAtom(clause.atom);
}

function factArgLiteralString(
  arg: { readonly kind: string; readonly value?: unknown } | undefined
): string | undefined {
  return arg?.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0 ? arg.value : undefined;
}

function collectFieldAliasSets(factMap: ReadonlyMap<string, KnowledgeFact>): {
  readonly priceFields: ReadonlySet<string>;
  readonly truthOrPhraseFields: ReadonlyMap<string, string>;
} {
  const priceFields = new Set<string>(CURRENCY_TRIGGER_NAMES);
  const canonicalPhrase = new Set<string>(["available"]);
  for (const fact of factMap.values()) {
    if (fact.predicate !== "field_projection") continue;
    const fieldName = factArgLiteralString(fact.args[0]);
    if (factArgLiteralString(fact.args[3]) === "truth_or_phrase" && fieldName !== undefined) {
      canonicalPhrase.add(fieldName);
    }
  }
  const truthOrPhraseFields = new Map<string, string>();
  for (const concept of canonicalPhrase) truthOrPhraseFields.set(concept, concept);
  for (const fact of factMap.values()) {
    if (fact.predicate !== "field_alias") continue;
    const left = factArgLiteralString(fact.args[0]);
    const right = factArgLiteralString(fact.args[1]);
    if (left === undefined || right === undefined) continue;
    if (left === "price" || left === "currency") priceFields.add(right);
    if (right === "price" || right === "currency") priceFields.add(left);
    if (canonicalPhrase.has(left) && !truthOrPhraseFields.has(right)) truthOrPhraseFields.set(right, left);
    if (canonicalPhrase.has(right) && !truthOrPhraseFields.has(left)) truthOrPhraseFields.set(left, right);
  }
  return { priceFields, truthOrPhraseFields };
}

function pruneUnreferencedLexicon(
  lexiconMap: Map<string, ConceptLexiconEntry>,
  ruleMap: ReadonlyMap<string, ConnectionRule>,
  goal: GoalSpec,
  activeBindings: Readonly<Record<string, JsonValue>> | undefined,
  factMap: ReadonlyMap<string, KnowledgeFact>,
  currencyLexiconIds: ReadonlySet<string>
): void {
  const referencedPhraseConcepts = new Set<string>();
  const referencedRuleOrGoalConcepts = new Set<string>();
  const { priceFields, truthOrPhraseFields } = collectFieldAliasSets(factMap);
  let hasUnconstrainedPhraseConcept = false;
  let needsCurrency = false;
  let needsCountry = false;
  let needsRegion = false;

  const inspectAtom = (
    atom: { readonly predicate: string; readonly args: readonly { readonly kind: string; readonly value?: unknown }[] },
    checkCurrency: boolean
  ): void => {
    if (atom.predicate === "phrase_concept") {
      const conceptLit = factArgLiteralString(atom.args[1]);
      if (conceptLit !== undefined) referencedPhraseConcepts.add(conceptLit);
      else hasUnconstrainedPhraseConcept = true;
    } else if (atom.predicate === "parsed_country") {
      needsCountry = true;
    } else if (atom.predicate === "parsed_region") {
      needsRegion = true;
    }
    if (checkCurrency && CURRENCY_TRIGGER_NAMES.has(atom.predicate)) needsCurrency = true;
    for (const arg of atom.args) {
      const lit = factArgLiteralString(arg);
      if (lit === undefined) continue;
      referencedRuleOrGoalConcepts.add(lit);
      if (checkCurrency && CURRENCY_TRIGGER_NAMES.has(lit)) needsCurrency = true;
    }
  };

  for (const rule of ruleMap.values()) {
    const isL1CurrencyProp =
      rule.layer === "l1_global" && rule.kind === "fact" && rule.assert.predicate === "container_price";
    for (const clause of rule.when) {
      inspectAtom(clause.atom, !isL1CurrencyProp || clause.atom.predicate !== "parsed_currency");
    }
    if (rule.kind === "fact") {
      inspectAtom(rule.assert, !isL1CurrencyProp);
    } else if (rule.kind === "transition") {
      for (const exp of rule.expect ?? []) {
        if (exp.kind === "fact") inspectAtom(exp.atom, true);
        else if (exp.kind === "node_added" && exp.nodePattern !== undefined) inspectAtom(exp.nodePattern, true);
      }
    } else {
      inspectAtom(rule.goal, true);
      for (const clause of rule.verify) inspectAtom(clause.atom, true);
      for (const step of rule.steps) {
        if (step.kind === "subgoal") inspectAtom(step.goal, true);
      }
    }
  }

  const inspectField = (field: string): void => {
    referencedRuleOrGoalConcepts.add(field);
    if (priceFields.has(field)) needsCurrency = true;
    const phraseConcept = truthOrPhraseFields.get(field);
    if (phraseConcept !== undefined) referencedPhraseConcepts.add(phraseConcept);
    if (field === "country") needsCountry = true;
    if (field === "region") needsRegion = true;
  };

  const inspectPredicateValue = (
    operator: string,
    value: { readonly kind: string; readonly value?: unknown; readonly name?: string }
  ): void => {
    const lit = factArgLiteralString(value);
    if (lit !== undefined) {
      referencedRuleOrGoalConcepts.add(lit);
      if (priceFields.has(lit)) needsCurrency = true;
      if (operator === "matches_concept") referencedPhraseConcepts.add(lit);
      return;
    }
    if (
      operator === "matches_concept" &&
      value.kind === "variable" &&
      typeof value.name === "string" &&
      activeBindings !== undefined &&
      Object.hasOwn(activeBindings, value.name)
    ) {
      const bound = activeBindings[value.name];
      if (typeof bound === "string" && bound.length > 0) referencedPhraseConcepts.add(bound);
    }
  };

  const inspectFilter = (expr: GoalFilterExpr): void => {
    if (expr.kind === "predicate") {
      inspectField(expr.field);
      for (const target of expr.targetFields ?? []) inspectField(target);
      inspectPredicateValue(expr.operator, expr.value);
    } else if (expr.kind === "not") {
      inspectFilter(expr.expr);
    } else {
      for (const child of expr.exprs) inspectFilter(child);
    }
  };

  const inspectGoal = (current: GoalSpec): void => {
    for (const constraint of current.constraints ?? []) {
      inspectField(constraint.field);
      for (const target of constraint.targetFields ?? []) inspectField(target);
      inspectPredicateValue(constraint.operator, constraint.value);
    }
    if (current.kind === "achieve_facts") {
      for (const clause of current.facts) inspectAtom(clause.atom, true);
    } else if (current.kind === "extract_data") {
      referencedPhraseConcepts.add("next_batch");
      if (current.fromPattern !== undefined) inspectAtom(current.fromPattern, true);
      if (current.filter !== undefined) inspectFilter(current.filter);
      for (const field of current.fields) inspectField(field);
      if (current.extraction?.sourceHint !== undefined) referencedRuleOrGoalConcepts.add(current.extraction.sourceHint);
      if (current.extraction?.sort?.field !== undefined) inspectField(current.extraction.sort.field);
    } else if (current.kind === "sequence") {
      for (const step of current.steps) inspectGoal(step);
    } else if (current.kind === "any_of") {
      for (const alt of current.alternatives) inspectGoal(alt);
    } else {
      if (current.returnToSource !== false) referencedPhraseConcepts.add("previous_batch");
      inspectGoal(current.source);
      inspectGoal(current.itemGoal);
    }
    for (const clause of current.verify ?? []) inspectAtom(clause.atom, true);
  };

  inspectGoal(goal);
  if (hasUnconstrainedPhraseConcept) return;

  for (const [id, entry] of lexiconMap) {
    const keep =
      referencedPhraseConcepts.has(entry.concept) ||
      (entry.negatesConcepts?.some((neg) => referencedPhraseConcepts.has(neg)) ?? false) ||
      (entry.layer !== "l1_global" &&
        (referencedRuleOrGoalConcepts.has(entry.concept) ||
          (entry.negatesConcepts?.some((neg) => referencedRuleOrGoalConcepts.has(neg)) ?? false))) ||
      (needsCurrency && currencyLexiconIds.has(id)) ||
      (needsCountry && entry.concept.startsWith("country_")) ||
      (needsRegion && entry.concept.startsWith("region_"));
    if (!keep) lexiconMap.delete(id);
  }
}

/** Materializes the lightweight L1/L2 `field_alias` slice for output shaping. */
export function buildFieldAliasKb(store: NativeFxkmStore, environment: Environment): CompiledKnowledgeBase {
  const byLayer = new Map<KnowledgeLayer, KnowledgeFact[]>();
  for (const raw of store.lookupFacts("field_alias", undefined, MAX_FALLBACK_FIELD_ALIAS_FACTS)) {
    const fact = decodeFactFromFxkm(raw);
    const list = byLayer.get(fact.layer) ?? [];
    list.push(fact);
    byLayer.set(fact.layer, list);
  }
  const packs: KnowledgePack[] = [];
  for (const layer of LAYER_ORDER) {
    const facts = byLayer.get(layer);
    if (facts === undefined || facts.length === 0) continue;
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: `fxkm.field-aliases.${layer}`,
      version: "0.1.0",
      name: `FXKM Field Aliases (${layer})`,
      description: "L1/L2 field_alias slice for symbolic output shaping.",
      layer,
      facts,
      lexicon: [],
      rules: []
    };
    packs.push({ ...payload, digest: computeKnowledgePackDigest(payload) });
  }
  return {
    ...compileKnowledgeBase(packs, environment),
    isSubtypeOf: (child, ancestor) => store.isSubtypeOf(child, ancestor)
  };
}

/** Merges outer goal bindings with the active sequence step or for_each subgoal bindings. */
export function collectActiveInputBindings(
  goal: GoalSpec,
  outerBindings?: Readonly<Record<string, JsonValue>>,
  latchedStepIndices?: ReadonlySet<number>,
  activeItemActive?: boolean
): Readonly<Record<string, JsonValue>> | undefined {
  const merged: Record<string, JsonValue> = {};
  let hasAny = false;
  const apply = (bindings: Readonly<Record<string, JsonValue>> | undefined, overwrite = true): void => {
    if (bindings === undefined) return;
    for (const [k, v] of Object.entries(bindings)) {
      if (overwrite || !Object.hasOwn(merged, k)) {
        merged[k] = v;
        hasAny = true;
      }
    }
  };
  apply(outerBindings);
  apply(goal.inputBindings);
  if (goal.kind === "sequence") {
    const activeStep =
      goal.steps.find((_, i) => latchedStepIndices?.has(i) !== true) ?? goal.steps[goal.steps.length - 1];
    if (activeStep !== undefined) apply(collectActiveInputBindings(activeStep));
  } else if (goal.kind === "for_each") {
    apply(collectActiveInputBindings(activeItemActive ? goal.itemGoal : goal.source));
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) apply(collectActiveInputBindings(alt), false);
  }
  return hasAny ? merged : undefined;
}

/** Builds or returns a cached triggered knowledge-base slice for the TS reference fallback. */
export function buildTriggeredFallbackKb(
  store: NativeFxkmStore,
  environment: Environment,
  goal: GoalSpec,
  stepInput: ResolveSymbolicStepInput,
  activeBindings: Readonly<Record<string, JsonValue>> | undefined,
  cache: FallbackKbCache
): CompiledKnowledgeBase {
  const storeIndex = getOrBuildStoreIndex(store, cache);
  const latchedKey =
    stepInput.trackingState?.latchedStepIndices !== undefined
      ? [...stepInput.trackingState.latchedStepIndices].sort((a, b) => a - b).join(",")
      : "";
  const factPreds = new Set<string>(stepInput.workingMemory.observationsByPredicate.keys());
  const factPredsKey = [...factPreds].sort().join(",");
  const activeGoalKey = `${goal.id ?? goal.kind}:${latchedKey}:${stepInput.trackingState?.activeItemId ?? ""}`;
  const fastKey = `${storeIndex.epochKey}\0${stepInput.workingMemory.stateSignature}\0${activeGoalKey}\0${activeBindings !== undefined ? JSON.stringify(activeBindings) : ""}\0${factPredsKey}`;
  if (cache.fastKey === fastKey && cache.kb !== undefined) return cache.kb;

  const goalPreds = new Set<string>();
  const goalConcepts = new Set<string>();
  collectGoalSeeds(goal, goalPreds, goalConcepts);
  const concepts = new Set<string>(goalConcepts);
  const tokens = new Set<string>();
  const querySeedTokens = new Set<string>();
  const offeredActions = new Set<string>();
  for (const [name, decl] of Object.entries(environment.actions)) {
    if (decl.offeredOn === "shown") offeredActions.add(name);
  }
  const seenGeneralTexts = new Set<string>();
  const seenSeedTexts = new Set<string>();
  const analyzedTextCache = new Map<string, ReturnType<typeof analyzeText>>();
  const addText = (raw: string, targetSeeds?: Set<string>, isViewAttribute = false): void => {
    if (raw.length === 0) return;
    if (targetSeeds === undefined && seenGeneralTexts.has(raw)) return;
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    if (isViewAttribute && isPureAddressString(trimmed)) {
      seenGeneralTexts.add(raw);
      return;
    }
    const effective =
      isViewAttribute && trimmed.length > MAX_PROSE_GROUNDING_CHARS
        ? trimmed.slice(0, MAX_PROSE_GROUNDING_CHARS)
        : trimmed;
    if (targetSeeds === undefined) {
      if (seenGeneralTexts.has(effective)) {
        seenGeneralTexts.add(raw);
        return;
      }
      seenGeneralTexts.add(raw);
      seenGeneralTexts.add(effective);
    } else {
      if (seenSeedTexts.has(effective)) return;
      seenSeedTexts.add(effective);
      seenGeneralTexts.add(effective);
    }
    if (!/\s/u.test(effective)) {
      concepts.add(effective);
      targetSeeds?.add(effective);
    }
    let analyzed = analyzedTextCache.get(effective);
    if (analyzed === undefined) {
      analyzed = analyzeText(effective);
      analyzedTextCache.set(effective, analyzed);
    }
    for (const tok of analyzed.tokens) {
      tokens.add(tok);
      concepts.add(tok);
      targetSeeds?.add(tok);
    }
    for (const lemma of analyzed.lemmas) {
      tokens.add(lemma);
      concepts.add(lemma);
      targetSeeds?.add(lemma);
    }
  };
  for (const concept of goalConcepts) {
    querySeedTokens.add(concept);
    addText(concept, querySeedTokens);
  }
  if (activeBindings !== undefined) {
    for (const [key, val] of Object.entries(activeBindings)) {
      if (key.length > 0) concepts.add(key);
      if (typeof val === "string") addText(val, querySeedTokens);
    }
  }
  for (const node of stepInput.workingMemory.nodes.values()) {
    for (const act of node.actions) offeredActions.add(act);
    for (const key in node.attributes) {
      if (!Object.hasOwn(node.attributes, key) || NON_TRIGGER_STRUCTURAL_ATTRIBUTES.has(key)) continue;
      const val = node.attributes[key];
      if (typeof val === "string") addText(val, undefined, true);
      else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string") addText(item, undefined, true);
        }
      }
    }
  }
  for (const [key, val] of Object.entries(stepInput.workingMemory.context)) {
    if (key.length > 0 && val.length > 0) concepts.add(key);
    addText(val, undefined, true);
  }

  const joinSorted = (set: ReadonlySet<string>): string => [...set].sort().join("\u0001");
  const triggerKey = `${storeIndex.epochKey}\0${goal.kind}\0${joinSorted(goalPreds)}\0${factPredsKey}\0${joinSorted(offeredActions)}\0${joinSorted(tokens)}\0${joinSorted(concepts)}`;
  if (cache.triggerKey === triggerKey && cache.kb !== undefined) {
    cache.fastKey = fastKey;
    return cache.kb;
  }

  const factMap = new Map<string, KnowledgeFact>();
  const addFact = (raw: Parameters<typeof decodeFactFromFxkm>[0]): KnowledgeFact => {
    const fact = decodeFactFromFxkm(raw);
    factMap.set(fact.id, fact);
    return fact;
  };
  for (const raw of store.lookupFacts("field_alias", undefined, MAX_FALLBACK_FIELD_ALIAS_FACTS)) {
    addFact(raw);
  }
  const safetyConcepts = new Set<string>(offeredActions);
  for (const actionName of offeredActions) {
    for (const raw of store.lookupFacts("action_alias", actionName, MAX_FALLBACK_ACTION_POLICY_FACTS)) {
      const fact = addFact(raw);
      const aliased =
        fact.args[1]?.kind === "literal" && typeof fact.args[1].value === "string"
          ? fact.args[1].value
          : undefined;
      if (aliased !== undefined) safetyConcepts.add(aliased);
    }
  }
  for (const concept of safetyConcepts) {
    for (const raw of store.lookupFacts("action_risk", concept, MAX_FALLBACK_ACTION_POLICY_FACTS)) {
      addFact(raw);
    }
  }
  for (const fact of storeIndex.nonL1EquivalentFacts) {
    factMap.set(fact.id, fact);
  }
  for (const tok of querySeedTokens) {
    for (const raw of store.lookupFactsForConcept(tok, "both", "equivalent_to", 32)) {
      addFact(raw);
    }
  }

  const lexiconMap = new Map<string, ConceptLexiconEntry>();
  for (const entry of storeIndex.currencyLexicon) {
    lexiconMap.set(entry.id, entry);
  }
  const addMatchingIndexed = (indexed: IndexedLexiconEntry): void => {
    if (lexiconMap.has(indexed.entry.id)) return;
    if (!indexed.alwaysInclude && !indexed.matchTokens.some((tok) => tokens.has(tok))) return;
    lexiconMap.set(indexed.entry.id, indexed.entry);
    concepts.add(indexed.entry.concept);
    for (const neg of indexed.entry.negatesConcepts ?? []) concepts.add(neg);
  };
  for (const indexed of storeIndex.baseLexicon) {
    addMatchingIndexed(indexed);
  }
  if (typeof store.lookupLexiconByTokens === "function" && tokens.size > 0) {
    const uncached = [...tokens].filter((tok) => !storeIndex.tokenNegatingLexCache.has(tok));
    if (uncached.length > 0) {
      const grouped = store.lookupLexiconByTokens(uncached, 64);
      for (const tok of uncached) {
        const hits = grouped[tok] ?? [];
        storeIndex.tokenNegatingLexCache.set(
          tok,
          hits.filter((raw) => raw.negatesConcepts.length > 0).map((raw) => indexLexiconEntry(decodeLexiconFromFxkm(raw)))
        );
      }
    }
    for (const tok of tokens) {
      for (const indexed of storeIndex.tokenNegatingLexCache.get(tok) ?? []) {
        if (indexed.entry.negatesConcepts?.some((neg) => storeIndex.ruleConcepts.has(neg) || concepts.has(neg))) {
          addMatchingIndexed(indexed);
        }
      }
    }
  }

  const dynamicConcepts = new Set<string>();
  for (const concept of querySeedTokens) {
    if (!storeIndex.ruleConcepts.has(concept)) dynamicConcepts.add(concept);
  }
  for (const concept of safetyConcepts) {
    if (!storeIndex.ruleConcepts.has(concept)) dynamicConcepts.add(concept);
  }
  const expandedDynamic = new Set<string>(dynamicConcepts);
  for (const concept of dynamicConcepts) {
    for (const fact of store.lookupFactsForConcept(concept, "in", "is_a", 32)) {
      if (fact.arg0.length > 0 && !storeIndex.ruleConcepts.has(fact.arg0)) {
        expandedDynamic.add(fact.arg0);
      }
    }
  }
  for (const concept of expandedDynamic) {
    for (const raw of store.lookupLexiconByConcept(concept, 16)) {
      if (lexiconMap.has(raw.id)) continue;
      addMatchingIndexed(indexLexiconEntry(decodeLexiconFromFxkm(raw)));
    }
  }

  const ruleMap = new Map<string, ConnectionRule>();
  factPreds.add("ancestor_of");
  for (let pass = 0; pass < MAX_TRIGGER_CLOSURE_PASSES; pass += 1) {
    let addedPred = false;
    for (const raw of store.lookupRulesByTriggers([...goalPreds], [...factPreds], [...offeredActions], [...concepts])) {
      if (ruleMap.has(raw.id)) continue;
      const rule = decodeRuleFromFxkm(raw);
      ruleMap.set(rule.id, rule);
      if (rule.kind === "fact" && !factPreds.has(rule.assert.predicate)) {
        factPreds.add(rule.assert.predicate);
        addedPred = true;
      }
    }
    if (!addedPred) break;
  }
  const extraRuleConcepts = new Set<string>();
  for (const rule of ruleMap.values()) collectRuleLiteralConcepts(rule, extraRuleConcepts);
  for (const concept of extraRuleConcepts) {
    if (storeIndex.ruleConcepts.has(concept) || expandedDynamic.has(concept)) continue;
    for (const raw of store.lookupLexiconByConcept(concept, 16)) {
      if (lexiconMap.has(raw.id)) continue;
      addMatchingIndexed(indexLexiconEntry(decodeLexiconFromFxkm(raw)));
    }
  }

  pruneUnreferencedLexicon(lexiconMap, ruleMap, goal, activeBindings, factMap, storeIndex.currencyLexiconIds);

  const byLayer = new Map<
    KnowledgeLayer,
    { facts: KnowledgeFact[]; lexicon: ConceptLexiconEntry[]; rules: ConnectionRule[] }
  >();
  const ensureLayer = (layer: KnowledgeLayer) => {
    let bucket = byLayer.get(layer);
    if (bucket === undefined) {
      bucket = { facts: [], lexicon: [], rules: [] };
      byLayer.set(layer, bucket);
    }
    return bucket;
  };
  for (const fact of factMap.values()) ensureLayer(fact.layer).facts.push(fact);
  for (const lex of lexiconMap.values()) ensureLayer(lex.layer).lexicon.push(lex);
  for (const rule of ruleMap.values()) ensureLayer(rule.layer).rules.push(rule);
  const packs: KnowledgePack[] = [];
  for (const layer of LAYER_ORDER) {
    const bucket = byLayer.get(layer);
    if (bucket === undefined) continue;
    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: `fxkm.ts-fallback.${layer}`,
      version: "0.1.0",
      name: `FXKM TS Fallback (${layer})`,
      description: "On-demand triggered slice materialized for TS reference fallback.",
      layer,
      facts: bucket.facts,
      lexicon: bucket.lexicon,
      rules: bucket.rules
    };
    packs.push({ ...payload, digest: computeKnowledgePackDigest(payload) });
  }
  const result = {
    ...compileKnowledgeBase(packs, environment),
    isSubtypeOf: (child: string, ancestor: string) => store.isSubtypeOf(child, ancestor)
  };
  cache.fastKey = fastKey;
  cache.triggerKey = triggerKey;
  cache.kb = result;
  return result;
}
