import {
  computeKnowledgePackDigest,
  type ConceptLexiconEntry,
  type ConnectionRule,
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
  type CompiledKnowledgeBase,
  type ResolveSymbolicStepInput
} from "../../../../../runtime/connections/index.ts";
import {
  decodeFactFromFxkm,
  decodeLexiconFromFxkm,
  decodeRuleFromFxkm
} from "../../../../persistence/automation/connections/model-db/index.ts";

const LAYER_ORDER: readonly KnowledgeLayer[] = ["l1_global", "l2_environment", "l2_5_workspace", "l3_task"];

/** Per-session memoization cache for triggered TS-reference fallback knowledge bases. */
export type FallbackKbCache = {
  fastKey?: string | undefined;
  triggerKey?: string | undefined;
  kb?: CompiledKnowledgeBase | undefined;
};

/** Clears memoized fallback knowledge-base keys after learning or gap updates. */
export function clearFallbackKbCache(cache: FallbackKbCache): void {
  cache.fastKey = undefined;
  cache.triggerKey = undefined;
  cache.kb = undefined;
}

function collectGoalSeeds(goal: GoalSpec, preds: Set<string>, concepts: Set<string>): void {
  const visitAtom = (atom: {
    readonly predicate: string;
    readonly args: readonly { readonly kind: string; readonly value?: unknown }[];
  }): void => {
    preds.add(atom.predicate);
    for (const arg of atom.args) {
      if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) {
        concepts.add(arg.value);
      }
    }
  };
  if (goal.kind === "achieve_facts") {
    for (const clause of goal.facts) visitAtom(clause.atom);
  } else if (goal.kind === "extract_data") {
    if (goal.fromPattern !== undefined) visitAtom(goal.fromPattern);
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

/** Materializes the lightweight L1/L2 `field_alias` slice for output shaping. */
export function buildFieldAliasKb(store: NativeFxkmStore, environment: Environment): CompiledKnowledgeBase {
  const byLayer = new Map<KnowledgeLayer, KnowledgeFact[]>();
  for (const raw of store.lookupFacts("field_alias")) {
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
  const latchedKey =
    stepInput.trackingState?.latchedStepIndices !== undefined
      ? [...stepInput.trackingState.latchedStepIndices].sort((a, b) => a - b).join(",")
      : "";
  const factPreds = new Set<string>(stepInput.workingMemory.observationsByPredicate.keys());
  const factPredsKey = [...factPreds].sort().join(",");
  const activeGoalKey = `${goal.id ?? goal.kind}:${latchedKey}:${stepInput.trackingState?.activeItemId ?? ""}`;
  const fastKey = `${stepInput.workingMemory.stateSignature}\0${activeGoalKey}\0${activeBindings !== undefined ? JSON.stringify(activeBindings) : ""}\0${factPredsKey}`;
  if (cache.fastKey === fastKey && cache.kb !== undefined) return cache.kb;

  const goalPreds = new Set<string>();
  const concepts = new Set<string>();
  collectGoalSeeds(goal, goalPreds, concepts);
  const tokens = new Set<string>();
  const offeredActions = new Set<string>();
  for (const [name, decl] of Object.entries(environment.actions)) {
    if (decl.offeredOn === "shown") offeredActions.add(name);
  }
  const addText = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    if (!/\s/u.test(trimmed)) concepts.add(trimmed);
    const analyzed = analyzeText(trimmed);
    for (const tok of analyzed.tokens) {
      tokens.add(tok);
      concepts.add(tok);
    }
    for (const lemma of analyzed.lemmas) {
      tokens.add(lemma);
      concepts.add(lemma);
    }
  };
  if (activeBindings !== undefined) {
    for (const val of Object.values(activeBindings)) {
      if (typeof val === "string") addText(val);
    }
  }
  for (const node of stepInput.workingMemory.nodes.values()) {
    for (const act of node.actions) offeredActions.add(act);
    for (const val of Object.values(node.attributes)) {
      if (typeof val === "string") addText(val);
      else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string") addText(item);
        }
      }
    }
  }
  for (const val of Object.values(stepInput.workingMemory.context)) addText(val);

  const joinSorted = (set: ReadonlySet<string>): string => [...set].sort().join("\u0001");
  const triggerKey = `${joinSorted(goalPreds)}\0${factPredsKey}\0${joinSorted(offeredActions)}\0${joinSorted(tokens)}\0${joinSorted(concepts)}`;
  if (cache.triggerKey === triggerKey && cache.kb !== undefined) {
    cache.fastKey = fastKey;
    return cache.kb;
  }

  const lexiconMap = new Map<string, ConceptLexiconEntry>();
  if (tokens.size > 0) {
    for (const bucket of Object.values(store.lookupLexiconByTokens([...tokens]))) {
      for (const raw of bucket) {
        const entry = decodeLexiconFromFxkm(raw);
        lexiconMap.set(entry.id, entry);
        concepts.add(entry.concept);
        for (const neg of entry.negatesConcepts ?? []) concepts.add(neg);
      }
    }
  }
  const ruleMap = new Map<string, ConnectionRule>();
  for (const raw of store.lookupRulesByTriggers([...goalPreds], [...factPreds], [...offeredActions], [...concepts])) {
    const rule = decodeRuleFromFxkm(raw);
    ruleMap.set(rule.id, rule);
  }
  const factMap = new Map<string, KnowledgeFact>();
  const addFact = (raw: Parameters<typeof decodeFactFromFxkm>[0]): KnowledgeFact => {
    const fact = decodeFactFromFxkm(raw);
    factMap.set(fact.id, fact);
    return fact;
  };
  for (const raw of store.lookupFacts("field_alias")) addFact(raw);
  const safetyConcepts = new Set<string>(offeredActions);
  for (const actionName of offeredActions) {
    for (const raw of store.lookupFacts("action_alias", actionName)) {
      const fact = addFact(raw);
      const aliased =
        fact.args[1]?.kind === "literal" && typeof fact.args[1].value === "string"
          ? fact.args[1].value
          : undefined;
      if (aliased !== undefined) safetyConcepts.add(aliased);
    }
  }
  for (const concept of safetyConcepts) {
    for (const raw of store.lookupFacts("action_risk", concept)) addFact(raw);
  }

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
