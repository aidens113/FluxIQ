import type {
  ConditionClause, DerivationStep, FactAtom, FactRule, GoalSpec, KnowledgeFact, TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { RELATIONAL_PREDICATE_NAMES } from "../knowledge-base/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { AGGREGATE_BUILTIN_PREDICATES } from "./aggregate-builtins.ts";
import { createFactIndex, fastAtomKey } from "./fact-index.ts";
import type { FactIndex } from "./fact-index.ts";
import { resolveExtraFactsForGoalKind } from "./goal-context.ts";
import { isGroundAtom, sortBindings, substituteAtom } from "./terms.ts";
import type { DerivedFact, InferenceState, StratifiedInferenceInput, UnificationContext } from "./types.ts";
import { evaluateConditionClauses } from "./unify.ts";

/** Input accepted by `runStratifiedInference`, extending `StratifiedInferenceInput` with optional K3 slice guard and active goal kind. */
export type StratifiedForwardChainInput = StratifiedInferenceInput & {
  /**
   * Optional K3 completeness guard from a materialized `SnapshotKnowledgeSlice`.
   * Forwarded into forward-chaining unification and retained for downstream `buildUnificationContext` calls.
   */
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
  /**
   * Optional active goal kind (`extract_data`, `achieve_facts`, `for_each`, etc.) seeded as
   * `active_goal_kind(kind)` for stratified fact rules while keeping invariant cache keys sound.
   */
  readonly activeGoalKind?: GoalSpec["kind"];
};

type BindingDependencyPlan = {
  readonly dependentPredicates: ReadonlySet<string>;
  readonly dependentRuleIds: ReadonlySet<string>;
  readonly dependentRulesByStratum: ReadonlyMap<number, readonly FactRule[]>;
  readonly dependentReadPredicates: ReadonlySet<string>;
  readonly dependentReadsDynamicPredicate: boolean;
  readonly hasDependentRules: boolean;
  readonly lastDependentStratum: number | undefined;
};

type CachedInvariantStratum = {
  readonly stratum: number;
  readonly facts: readonly DerivedFact[];
  readonly dedupeKeys: readonly string[];
};

type InvariantBaseCache = {
  readonly strata: readonly CachedInvariantStratum[];
  readonly allDerivedFacts: readonly DerivedFact[];
  readonly allDerivedByPredicate: ReadonlyMap<string, readonly DerivedFact[]>;
  readonly allDerivationSteps: readonly DerivationStep[];
  readonly allDerivationByFactId: ReadonlyMap<string, DerivationStep>;
  readonly seenKeyStratum: ReadonlyMap<string, number>;
  readonly nextSequence: number;
  readonly baseFactIndex: FactIndex;
};

type WmKbInvariantCache = {
  plain?: InvariantBaseCache;
  byCompleteness?: WeakMap<(atom: FactAtom) => boolean, InvariantBaseCache>;
  byExtraFacts?: WeakMap<readonly KnowledgeFact[], InvariantBaseCache>;
  byCompletenessAndExtra?: WeakMap<
    (atom: FactAtom) => boolean,
    WeakMap<readonly KnowledgeFact[], InvariantBaseCache>
  >;
};

const EMPTY_INPUT_BINDINGS: Readonly<Record<string, JsonValue>> = Object.freeze({});
const INITIAL_DEPENDENT_PREDICATES: readonly string[] = Object.freeze([
  "input_binding",
  "active_goal_kind"
]);
const RELATIONAL_OVERLAY_PREDICATES: ReadonlySet<string> = new Set<string>([
  "is_a",
  ...RELATIONAL_PREDICATE_NAMES
]);

const completenessByInferenceState = new WeakMap<InferenceState, (atom: FactAtom) => boolean>();
const factIndexByInferenceState = new WeakMap<InferenceState, FactIndex>();
const bindingPlanByKb = new WeakMap<CompiledKnowledgeBase, BindingDependencyPlan>();
const invariantCacheByWm = new WeakMap<
  WorkingMemoryState,
  WeakMap<CompiledKnowledgeBase, WmKbInvariantCache>
>();

/**
 * Returns an `InferenceState` associated with `isAtomComplete` so downstream callers
 * (including `evaluateGoalSatisfaction`) enforce truncated-slice K3 soundness without mutating `state`.
 */
export function attachInferenceCompleteness(
  state: InferenceState,
  isAtomComplete: (atom: FactAtom) => boolean
): InferenceState {
  if (completenessByInferenceState.get(state) === isAtomComplete) {
    return state;
  }
  const bound: InferenceState = { ...state };
  completenessByInferenceState.set(bound, isAtomComplete);
  const existingIndex = factIndexByInferenceState.get(state);
  if (existingIndex !== undefined) {
    factIndexByInferenceState.set(bound, existingIndex);
  }
  return bound;
}

function isFactRuleActive(rule: FactRule): boolean {
  if (rule.enabled === false) return false;
  if (rule.evidenceGrade === "refuted" || rule.evidenceGrade === "needs_refinement") {
    return false;
  }
  return true;
}

function averageMatchStrength(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  let sum = 0;
  for (const value of values) {
    sum += value;
  }
  return sum / values.length;
}

function clauseDependsOnBindings(
  clause: ConditionClause,
  dependentPredicates: ReadonlySet<string>,
  anyRelationalDependent: boolean,
  hasDerivedDependentPredicate: boolean
): boolean {
  const { predicate, args } = clause.atom;
  if (dependentPredicates.has(predicate)) return true;
  if (anyRelationalDependent && RELATIONAL_OVERLAY_PREDICATES.has(predicate)) {
    return true;
  }
  if (
    (predicate === "unit_convert" || predicate === "currency_convert") &&
    dependentPredicates.has("fx_rate")
  ) {
    return true;
  }
  if (AGGREGATE_BUILTIN_PREDICATES.has(predicate)) {
    const predArgIndices =
      predicate === "set_subset" || predicate === "forall_matching" ? [0, 1] : [0];
    for (const idx of predArgIndices) {
      const arg = args[idx];
      if (arg === undefined) continue;
      if (arg.kind === "literal" && typeof arg.value === "string") {
        if (dependentPredicates.has(arg.value)) return true;
      } else if (hasDerivedDependentPredicate) {
        return true;
      }
    }
  }
  return false;
}

function collectClauseReadPredicates(
  clause: ConditionClause,
  readPredicates: Set<string>
): boolean {
  const { predicate, args } = clause.atom;
  readPredicates.add(predicate);
  if (RELATIONAL_OVERLAY_PREDICATES.has(predicate)) {
    for (const rel of RELATIONAL_OVERLAY_PREDICATES) {
      readPredicates.add(rel);
    }
  }
  if (predicate === "unit_convert" || predicate === "currency_convert") {
    readPredicates.add("fx_rate");
  }
  if (AGGREGATE_BUILTIN_PREDICATES.has(predicate)) {
    const predArgIndices =
      predicate === "set_subset" || predicate === "forall_matching" ? [0, 1] : [0];
    for (const idx of predArgIndices) {
      const arg = args[idx];
      if (arg === undefined) continue;
      if (arg.kind === "literal" && typeof arg.value === "string") {
        readPredicates.add(arg.value);
      } else {
        return true;
      }
    }
  }
  return false;
}

function getBindingDependencyPlan(kb: CompiledKnowledgeBase): BindingDependencyPlan {
  const cached = bindingPlanByKb.get(kb);
  if (cached !== undefined) return cached;

  const activeRules: FactRule[] = [];
  for (const rule of kb.factRules) {
    if (isFactRuleActive(rule)) {
      activeRules.push(rule);
    }
  }

  const dependentPredicates = new Set<string>(INITIAL_DEPENDENT_PREDICATES);
  const dependentRuleIds = new Set<string>();
  let anyRelationalDependent = false;
  let hasDerivedDependentPredicate = false;
  let changed = true;

  while (changed) {
    changed = false;
    for (const rule of activeRules) {
      if (dependentRuleIds.has(rule.id)) continue;
      const isDependent = rule.when.some((clause) =>
        clauseDependsOnBindings(clause, dependentPredicates, anyRelationalDependent, hasDerivedDependentPredicate)
      );
      if (!isDependent) continue;
      dependentRuleIds.add(rule.id);
      if (!dependentPredicates.has(rule.assert.predicate)) {
        dependentPredicates.add(rule.assert.predicate);
        hasDerivedDependentPredicate = true;
      }
      if (RELATIONAL_OVERLAY_PREDICATES.has(rule.assert.predicate)) {
        anyRelationalDependent = true;
      }
      changed = true;
    }
  }

  const dependentRulesByStratum = new Map<number, FactRule[]>();
  const dependentReadPredicates = new Set<string>();
  let dependentReadsDynamicPredicate = false;
  let lastDependentStratum: number | undefined;

  for (const bucket of kb.factRulesByStratum) {
    const depRules: FactRule[] = [];
    for (const rule of bucket.rules) {
      if (!dependentRuleIds.has(rule.id)) continue;
      depRules.push(rule);
      for (const clause of rule.when) {
        if (collectClauseReadPredicates(clause, dependentReadPredicates)) {
          dependentReadsDynamicPredicate = true;
        }
      }
    }
    if (depRules.length > 0) {
      dependentRulesByStratum.set(bucket.stratum, depRules);
      if (lastDependentStratum === undefined || bucket.stratum > lastDependentStratum) {
        lastDependentStratum = bucket.stratum;
      }
    }
  }

  const plan: BindingDependencyPlan = {
    dependentPredicates,
    dependentRuleIds,
    dependentRulesByStratum,
    dependentReadPredicates,
    dependentReadsDynamicPredicate,
    hasDependentRules: dependentRuleIds.size > 0,
    lastDependentStratum
  };
  bindingPlanByKb.set(kb, plan);
  return plan;
}

function getOrCreateWmKbCache(
  workingMemory: WorkingMemoryState,
  kb: CompiledKnowledgeBase
): WmKbInvariantCache {
  let byKb = invariantCacheByWm.get(workingMemory);
  if (byKb === undefined) {
    byKb = new WeakMap<CompiledKnowledgeBase, WmKbInvariantCache>();
    invariantCacheByWm.set(workingMemory, byKb);
  }
  let entry = byKb.get(kb);
  if (entry === undefined) {
    entry = {};
    byKb.set(kb, entry);
  }
  return entry;
}

function lookupCachedInvariantBase(
  cache: WmKbInvariantCache,
  extraFacts: readonly KnowledgeFact[],
  isAtomComplete: ((atom: FactAtom) => boolean) | undefined
): InvariantBaseCache | undefined {
  if (extraFacts.length === 0) {
    if (isAtomComplete === undefined) return cache.plain;
    return cache.byCompleteness?.get(isAtomComplete);
  }
  if (!Object.isFrozen(extraFacts)) return undefined;
  if (isAtomComplete === undefined) {
    return cache.byExtraFacts?.get(extraFacts);
  }
  return cache.byCompletenessAndExtra?.get(isAtomComplete)?.get(extraFacts);
}

function storeCachedInvariantBase(
  cache: WmKbInvariantCache,
  extraFacts: readonly KnowledgeFact[],
  isAtomComplete: ((atom: FactAtom) => boolean) | undefined,
  value: InvariantBaseCache
): void {
  if (extraFacts.length === 0) {
    if (isAtomComplete === undefined) {
      cache.plain = value;
    } else {
      cache.byCompleteness ??= new WeakMap<(atom: FactAtom) => boolean, InvariantBaseCache>();
      cache.byCompleteness.set(isAtomComplete, value);
    }
    return;
  }
  if (isAtomComplete === undefined) {
    cache.byExtraFacts ??= new WeakMap<readonly KnowledgeFact[], InvariantBaseCache>();
    cache.byExtraFacts.set(extraFacts, value);
    return;
  }
  cache.byCompletenessAndExtra ??= new WeakMap<
    (atom: FactAtom) => boolean,
    WeakMap<readonly KnowledgeFact[], InvariantBaseCache>
  >();
  let inner = cache.byCompletenessAndExtra.get(isAtomComplete);
  if (inner === undefined) {
    inner = new WeakMap<readonly KnowledgeFact[], InvariantBaseCache>();
    cache.byCompletenessAndExtra.set(isAtomComplete, inner);
  }
  inner.set(extraFacts, value);
}

function buildDerivedFact(
  rule: FactRule,
  stratum: number,
  stepIndex: number,
  sequence: number,
  groundedAtom: FactAtom,
  assertedTruth: TruthValue,
  match: {
    readonly bindings: Readonly<Record<string, FactAtom["args"][number]>>;
    readonly derivationSteps: readonly DerivationStep[];
    readonly supportingIds: readonly string[];
    readonly matchStrengths: readonly number[];
  }
): DerivedFact {
  const factId = `derived_${String(stepIndex)}_s${String(stratum)}_${String(sequence)}`;
  const sortedBindings = sortBindings(match.bindings);
  const matchStrength = averageMatchStrength(match.matchStrengths);
  const derivationStep: DerivationStep = {
    id: `drv_${factId}`,
    kind: "fact_rule",
    sourceId: rule.id,
    atom: groundedAtom,
    truth: assertedTruth,
    bindings: { ...sortedBindings },
    layer: rule.layer,
    evidenceGrade: rule.evidenceGrade,
    children: [...match.derivationSteps]
  };
  return {
    id: factId,
    predicate: groundedAtom.predicate,
    args: groundedAtom.args,
    truth: assertedTruth,
    ruleId: rule.id,
    stratum,
    layer: rule.layer,
    evidenceGrade: rule.evidenceGrade,
    bindings: sortedBindings,
    supportingIds: [...match.supportingIds],
    ...(matchStrength !== undefined ? { matchStrength } : {}),
    derivationStep
  };
}

function computeInvariantBase(
  kb: CompiledKnowledgeBase,
  workingMemory: WorkingMemoryState,
  extraFacts: readonly KnowledgeFact[],
  isAtomComplete: ((atom: FactAtom) => boolean) | undefined,
  plan: BindingDependencyPlan
): InvariantBaseCache {
  const derivedFacts: DerivedFact[] = [];
  const derivedFactsByPredicate = new Map<string, DerivedFact[]>();
  const derivationSteps: DerivationStep[] = [];
  const derivationByFactId = new Map<string, DerivationStep>();
  const seenKeyStratum = new Map<string, number>();
  const strata: CachedInvariantStratum[] = [];
  const baseFactIndex = createFactIndex(kb, workingMemory, extraFacts);
  let sequence = 0;

  for (const bucket of kb.factRulesByStratum) {
    // Evaluate binding-invariant rules in this stratum against strictly lower-stratum derived facts.
    const stratumContext: UnificationContext = {
      kb,
      workingMemory,
      derivedFacts,
      derivedFactsByPredicate,
      extraFacts,
      inputBindings: EMPTY_INPUT_BINDINGS,
      factIndex: baseFactIndex,
      ...(isAtomComplete !== undefined ? { isAtomComplete } : {})
    };

    const stratumDerived: DerivedFact[] = [];
    const stratumDedupeKeys: string[] = [];

    for (const rule of bucket.rules) {
      if (!isFactRuleActive(rule) || plan.dependentRuleIds.has(rule.id)) continue;

      const evaluation = evaluateConditionClauses(rule.when, stratumContext);
      if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
        continue;
      }

      const assertedTruth: TruthValue = rule.assertTruth ?? "true";

      for (const match of evaluation.matches) {
        const groundedAtom = substituteAtom(rule.assert, match.bindings);
        if (!isGroundAtom(groundedAtom)) continue;

        const dedupeKey = fastAtomKey(groundedAtom, assertedTruth);
        if (seenKeyStratum.has(dedupeKey)) continue;
        seenKeyStratum.set(dedupeKey, bucket.stratum);

        const derivedFact = buildDerivedFact(
          rule,
          bucket.stratum,
          workingMemory.stepIndex,
          sequence,
          groundedAtom,
          assertedTruth,
          match
        );
        sequence += 1;
        stratumDerived.push(derivedFact);
        stratumDedupeKeys.push(dedupeKey);
      }
    }

    for (const fact of stratumDerived) {
      derivedFacts.push(fact);
      derivationSteps.push(fact.derivationStep);
      derivationByFactId.set(fact.id, fact.derivationStep);

      const list = derivedFactsByPredicate.get(fact.predicate);
      if (list !== undefined) {
        list.push(fact);
      } else {
        derivedFactsByPredicate.set(fact.predicate, [fact]);
      }
      baseFactIndex.addDerivedFact(fact);
    }

    strata.push({
      stratum: bucket.stratum,
      facts: stratumDerived,
      dedupeKeys: stratumDedupeKeys
    });
  }

  return {
    strata,
    allDerivedFacts: Object.freeze(derivedFacts),
    allDerivedByPredicate: derivedFactsByPredicate,
    allDerivationSteps: Object.freeze(derivationSteps),
    allDerivationByFactId: derivationByFactId,
    seenKeyStratum,
    nextSequence: sequence,
    baseFactIndex
  };
}

function finalizeState(
  kb: CompiledKnowledgeBase,
  workingMemory: WorkingMemoryState,
  extraFacts: readonly KnowledgeFact[],
  inputBindings: Readonly<Record<string, JsonValue>>,
  derivedFacts: readonly DerivedFact[],
  derivedFactsByPredicate: ReadonlyMap<string, readonly DerivedFact[]>,
  derivationSteps: readonly DerivationStep[],
  derivationByFactId: ReadonlyMap<string, DerivationStep>,
  factIndex: FactIndex,
  isAtomComplete: ((atom: FactAtom) => boolean) | undefined
): InferenceState {
  const state: InferenceState = {
    snapshotId: workingMemory.snapshotId,
    modelDigest: kb.modelDigest,
    stepIndex: workingMemory.stepIndex,
    derivedFacts,
    derivedFactsByPredicate,
    derivationSteps,
    derivationByFactId,
    extraFacts,
    inputBindings,
    kb
  };
  factIndexByInferenceState.set(state, factIndex);
  if (isAtomComplete !== undefined) {
    completenessByInferenceState.set(state, isAtomComplete);
  }
  return state;
}

/**
 * Runs stratified K3 forward chaining over `kb.factRulesByStratum` in ascending stratum order.
 * Caches binding-invariant rule results per `(kb, workingMemory)` so subsequent calls with
 * different `inputBindings` only re-evaluate rules transitively dependent on `input_binding`.
 */
export function runStratifiedInference(input: StratifiedForwardChainInput): InferenceState {
  const { kb, workingMemory, isAtomComplete, activeGoalKind } = input;
  const { baseExtraFacts, effectiveExtraFacts } = resolveExtraFactsForGoalKind(
    input.extraFacts,
    activeGoalKind
  );
  const inputBindings: Readonly<Record<string, JsonValue>> =
    input.inputBindings !== undefined && Object.keys(input.inputBindings).length > 0
      ? Object.freeze({ ...input.inputBindings })
      : EMPTY_INPUT_BINDINGS;

  const plan = getBindingDependencyPlan(kb);
  const cache = getOrCreateWmKbCache(workingMemory, kb);
  let invariantBase = lookupCachedInvariantBase(cache, baseExtraFacts, isAtomComplete);
  if (invariantBase === undefined) {
    invariantBase = computeInvariantBase(kb, workingMemory, baseExtraFacts, isAtomComplete, plan);
    storeCachedInvariantBase(cache, baseExtraFacts, isAtomComplete, invariantBase);
  }
  const resolvedBase = invariantBase;
  const baseOrEffectiveFactIndex = (): FactIndex =>
    effectiveExtraFacts === baseExtraFacts
      ? resolvedBase.baseFactIndex
      : createFactIndex(kb, workingMemory, effectiveExtraFacts, resolvedBase.allDerivedByPredicate);

  const lastDependentStratum = plan.lastDependentStratum;
  if (!plan.hasDependentRules || lastDependentStratum === undefined) {
    return finalizeState(
      kb,
      workingMemory,
      effectiveExtraFacts,
      inputBindings,
      invariantBase.allDerivedFacts,
      invariantBase.allDerivedByPredicate,
      invariantBase.allDerivationSteps,
      invariantBase.allDerivationByFactId,
      baseOrEffectiveFactIndex(),
      isAtomComplete
    );
  }

  const workingDerivedFacts: DerivedFact[] = [];
  const workingDerivedByPredicate = new Map<string, DerivedFact[]>();
  const depFactIndex = createFactIndex(kb, workingMemory, effectiveExtraFacts);
  const depSeenKeys = new Set<string>();
  const allDependentFacts: DerivedFact[] = [];
  const allDependentSteps: DerivationStep[] = [];
  const dependentByPredicate = new Map<string, DerivedFact[]>();
  let sequence = invariantBase.nextSequence;
  let hadCollision = false;

  for (const stratumEntry of invariantBase.strata) {
    const { stratum } = stratumEntry;
    if (stratum > lastDependentStratum) break;

    const depRules = plan.dependentRulesByStratum.get(stratum);
    const stratumDepFacts: DerivedFact[] = [];

    if (depRules !== undefined && depRules.length > 0) {
      const stratumContext: UnificationContext = {
        kb,
        workingMemory,
        derivedFacts: workingDerivedFacts,
        derivedFactsByPredicate: workingDerivedByPredicate,
        extraFacts: effectiveExtraFacts,
        inputBindings,
        factIndex: depFactIndex,
        ...(isAtomComplete !== undefined ? { isAtomComplete } : {})
      };

      for (const rule of depRules) {
        const evaluation = evaluateConditionClauses(rule.when, stratumContext);
        if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
          continue;
        }

        const assertedTruth: TruthValue = rule.assertTruth ?? "true";

        for (const match of evaluation.matches) {
          const groundedAtom = substituteAtom(rule.assert, match.bindings);
          if (!isGroundAtom(groundedAtom)) continue;

          const dedupeKey = fastAtomKey(groundedAtom, assertedTruth);
          if (depSeenKeys.has(dedupeKey)) continue;
          const invStratum = invariantBase.seenKeyStratum.get(dedupeKey);
          if (invStratum !== undefined && invStratum <= stratum) continue;
          if (invStratum !== undefined) {
            hadCollision = true;
          }
          depSeenKeys.add(dedupeKey);

          const derivedFact = buildDerivedFact(
            rule,
            stratum,
            workingMemory.stepIndex,
            sequence,
            groundedAtom,
            assertedTruth,
            match
          );
          sequence += 1;
          stratumDepFacts.push(derivedFact);
          allDependentFacts.push(derivedFact);
          allDependentSteps.push(derivedFact.derivationStep);

          const depList = dependentByPredicate.get(derivedFact.predicate);
          if (depList !== undefined) {
            depList.push(derivedFact);
          } else {
            dependentByPredicate.set(derivedFact.predicate, [derivedFact]);
          }
        }
      }
    }

    if (stratum < lastDependentStratum) {
      for (const fact of stratumDepFacts) {
        workingDerivedFacts.push(fact);
        const list = workingDerivedByPredicate.get(fact.predicate);
        if (list !== undefined) {
          list.push(fact);
        } else {
          workingDerivedByPredicate.set(fact.predicate, [fact]);
        }
        depFactIndex.addDerivedFact(fact);
      }

      for (let i = 0; i < stratumEntry.facts.length; i += 1) {
        const fact = stratumEntry.facts[i]!;
        if (
          !plan.dependentReadsDynamicPredicate &&
          !plan.dependentReadPredicates.has(fact.predicate)
        ) {
          continue;
        }
        if (depSeenKeys.has(stratumEntry.dedupeKeys[i]!)) continue;
        workingDerivedFacts.push(fact);
        const list = workingDerivedByPredicate.get(fact.predicate);
        if (list !== undefined) {
          list.push(fact);
        } else {
          workingDerivedByPredicate.set(fact.predicate, [fact]);
        }
        depFactIndex.addDerivedFact(fact);
      }
    }
  }

  if (allDependentFacts.length === 0) {
    return finalizeState(
      kb,
      workingMemory,
      effectiveExtraFacts,
      inputBindings,
      invariantBase.allDerivedFacts,
      invariantBase.allDerivedByPredicate,
      invariantBase.allDerivationSteps,
      invariantBase.allDerivationByFactId,
      baseOrEffectiveFactIndex(),
      isAtomComplete
    );
  }

  if (!hadCollision) {
    const mergedDerivedFacts = Object.freeze([
      ...invariantBase.allDerivedFacts,
      ...allDependentFacts
    ]);
    const mergedDerivationSteps = Object.freeze([
      ...invariantBase.allDerivationSteps,
      ...allDependentSteps
    ]);
    const mergedByPredicate = new Map<string, readonly DerivedFact[]>(
      invariantBase.allDerivedByPredicate
    );
    for (const [pred, depList] of dependentByPredicate) {
      const baseList = mergedByPredicate.get(pred);
      mergedByPredicate.set(pred, baseList !== undefined ? [...baseList, ...depList] : depList);
    }
    const mergedByFactId = new Map<string, DerivationStep>(invariantBase.allDerivationByFactId);
    for (const fact of allDependentFacts) {
      mergedByFactId.set(fact.id, fact.derivationStep);
    }
    const mergedFactIndex = createFactIndex(kb, workingMemory, effectiveExtraFacts, mergedByPredicate);
    return finalizeState(
      kb,
      workingMemory,
      effectiveExtraFacts,
      inputBindings,
      mergedDerivedFacts,
      mergedByPredicate,
      mergedDerivationSteps,
      mergedByFactId,
      mergedFactIndex,
      isAtomComplete
    );
  }

  const rebuiltDerivedFacts: DerivedFact[] = [];
  const rebuiltByPredicate = new Map<string, DerivedFact[]>();
  const rebuiltSteps: DerivationStep[] = [];
  const rebuiltByFactId = new Map<string, DerivationStep>();

  for (const stratumEntry of invariantBase.strata) {
    for (let i = 0; i < stratumEntry.facts.length; i += 1) {
      if (depSeenKeys.has(stratumEntry.dedupeKeys[i]!)) continue;
      const fact = stratumEntry.facts[i]!;
      rebuiltDerivedFacts.push(fact);
      rebuiltSteps.push(fact.derivationStep);
      rebuiltByFactId.set(fact.id, fact.derivationStep);
      const list = rebuiltByPredicate.get(fact.predicate);
      if (list !== undefined) {
        list.push(fact);
      } else {
        rebuiltByPredicate.set(fact.predicate, [fact]);
      }
    }
  }
  for (const fact of allDependentFacts) {
    rebuiltDerivedFacts.push(fact);
    rebuiltSteps.push(fact.derivationStep);
    rebuiltByFactId.set(fact.id, fact.derivationStep);
    const list = rebuiltByPredicate.get(fact.predicate);
    if (list !== undefined) {
      list.push(fact);
    } else {
      rebuiltByPredicate.set(fact.predicate, [fact]);
    }
  }

  const rebuiltFactIndex = createFactIndex(kb, workingMemory, effectiveExtraFacts, rebuiltByPredicate);
  return finalizeState(
    kb,
    workingMemory,
    effectiveExtraFacts,
    inputBindings,
    Object.freeze(rebuiltDerivedFacts),
    rebuiltByPredicate,
    Object.freeze(rebuiltSteps),
    rebuiltByFactId,
    rebuiltFactIndex,
    isAtomComplete
  );
}

/** Builds a read-only UnificationContext from a completed InferenceState and WorkingMemoryState. */
export function buildUnificationContext(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  overrideInputBindings?: Readonly<Record<string, JsonValue>>,
  isAtomComplete?: (atom: FactAtom) => boolean
): UnificationContext {
  const mergedInputs: Record<string, JsonValue> = {
    ...inferenceState.inputBindings,
    ...(overrideInputBindings ?? {})
  };
  const resolvedCompleteness = isAtomComplete ?? completenessByInferenceState.get(inferenceState);
  let factIndex = factIndexByInferenceState.get(inferenceState);
  if (
    factIndex === undefined ||
    factIndex.kb !== inferenceState.kb ||
    factIndex.workingMemory !== workingMemory ||
    factIndex.extraFactsRef !== inferenceState.extraFacts
  ) {
    factIndex = createFactIndex(
      inferenceState.kb,
      workingMemory,
      inferenceState.extraFacts,
      inferenceState.derivedFactsByPredicate
    );
    factIndexByInferenceState.set(inferenceState, factIndex);
  }
  return {
    kb: inferenceState.kb,
    workingMemory,
    derivedFacts: inferenceState.derivedFacts,
    derivedFactsByPredicate: inferenceState.derivedFactsByPredicate,
    extraFacts: inferenceState.extraFacts,
    inputBindings: Object.freeze(mergedInputs),
    factIndex,
    ...(resolvedCompleteness !== undefined ? { isAtomComplete: resolvedCompleteness } : {})
  };
}
