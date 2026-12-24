import type {
  ConnectionRule,
  FactRule,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type {
  ExpandChunkDerivationInput,
  ExpandedChunkDerivation,
  ExpandedChunkStep
} from "./types.ts";

function expandMethodRuleInternal(
  chunk: MethodRule,
  kb: CompiledKnowledgeBase,
  ancestorIds: ReadonlySet<string>
): ExpandedChunkDerivation {
  const nextAncestors = new Set<string>(ancestorIds);
  nextAncestors.add(chunk.id);

  const derivedFromRuleIdOrder: string[] = [];
  const seenDerivedFromRuleIds = new Set<string>();
  const recordRuleRef = (ruleId: string): void => {
    if (seenDerivedFromRuleIds.has(ruleId)) return;
    seenDerivedFromRuleIds.add(ruleId);
    derivedFromRuleIdOrder.push(ruleId);
  };

  for (const ruleId of chunk.lineage.derivedFromRules) {
    recordRuleRef(ruleId);
  }
  for (const step of chunk.steps) {
    if (step.kind === "action" && step.ruleId !== undefined) {
      recordRuleRef(step.ruleId);
    }
  }

  const resolvedRulesById = new Map<string, ConnectionRule>();
  const factRulesById = new Map<string, FactRule>();
  const transitionRulesById = new Map<string, TransitionRule>();
  const nestedById = new Map<string, ExpandedChunkDerivation>();
  const missingRuleIdSet = new Set<string>();
  const observationIdSet = new Set<string>(chunk.lineage.derivedFromObservationIds);
  const cycleRuleIdSet = new Set<string>();
  let cycleGuardTriggered = false;

  const absorbNested = (nested: ExpandedChunkDerivation): void => {
    for (const rule of nested.resolvedRules) {
      if (!resolvedRulesById.has(rule.id)) {
        resolvedRulesById.set(rule.id, rule);
      }
    }
    for (const factRule of nested.supportingFactRules) {
      if (!factRulesById.has(factRule.id)) {
        factRulesById.set(factRule.id, factRule);
      }
    }
    for (const transitionRule of nested.supportingTransitionRules) {
      if (!transitionRulesById.has(transitionRule.id)) {
        transitionRulesById.set(transitionRule.id, transitionRule);
      }
    }
    for (const obsId of nested.derivedFromObservationIds) {
      observationIdSet.add(obsId);
    }
    for (const missingId of nested.missingRuleIds) {
      missingRuleIdSet.add(missingId);
    }
    if (nested.cycleGuardTriggered) {
      cycleGuardTriggered = true;
      for (const cycleId of nested.cycleRuleIds) {
        cycleRuleIdSet.add(cycleId);
      }
    }
  };

  const resolveRuleId = (
    ruleId: string
  ): {
    readonly resolvedRule?: ConnectionRule;
    readonly nestedExpansion?: ExpandedChunkDerivation;
    readonly cycleDetected: boolean;
  } => {
    if (nextAncestors.has(ruleId)) {
      cycleGuardTriggered = true;
      cycleRuleIdSet.add(ruleId);
      return { cycleDetected: true };
    }

    const rule = kb.rulesById.get(ruleId);
    if (rule === undefined) {
      missingRuleIdSet.add(ruleId);
      return { cycleDetected: false };
    }

    if (!resolvedRulesById.has(rule.id)) {
      resolvedRulesById.set(rule.id, rule);
    }

    if (rule.kind === "fact") {
      if (!factRulesById.has(rule.id)) {
        factRulesById.set(rule.id, rule);
      }
      return { resolvedRule: rule, cycleDetected: false };
    }

    if (rule.kind === "transition") {
      if (!transitionRulesById.has(rule.id)) {
        transitionRulesById.set(rule.id, rule);
      }
      return { resolvedRule: rule, cycleDetected: false };
    }

    let nested = nestedById.get(rule.id);
    if (nested === undefined) {
      nested = expandMethodRuleInternal(rule, kb, nextAncestors);
      nestedById.set(rule.id, nested);
      absorbNested(nested);
    }
    return { resolvedRule: rule, nestedExpansion: nested, cycleDetected: false };
  };

  for (const ruleId of derivedFromRuleIdOrder) {
    resolveRuleId(ruleId);
  }

  const expandedSteps: ExpandedChunkStep[] = [];
  for (let stepIndex = 0; stepIndex < chunk.steps.length; stepIndex += 1) {
    const step = chunk.steps[stepIndex];
    if (step === undefined) continue;

    if (step.kind === "action") {
      if (step.ruleId !== undefined) {
        const outcome = resolveRuleId(step.ruleId);
        expandedSteps.push({
          stepIndex,
          kind: "action",
          action: step.action.action,
          ruleId: step.ruleId,
          ...(outcome.resolvedRule !== undefined ? { resolvedRule: outcome.resolvedRule } : {}),
          ...(outcome.nestedExpansion !== undefined
            ? { nestedExpansion: outcome.nestedExpansion }
            : {}),
          ...(outcome.cycleDetected ? { cycleDetected: true } : {})
        });
      } else {
        expandedSteps.push({
          stepIndex,
          kind: "action",
          action: step.action.action
        });
      }
      continue;
    }

    const matchingSubMethods = kb.methodRulesByGoalPredicate.get(step.goal.predicate) ?? [];
    const subMethod = matchingSubMethods.find((candidate) => candidate.enabled !== false);
    if (subMethod !== undefined) {
      recordRuleRef(subMethod.id);
      const outcome = resolveRuleId(subMethod.id);
      expandedSteps.push({
        stepIndex,
        kind: "subgoal",
        goalPredicate: step.goal.predicate,
        ruleId: subMethod.id,
        ...(outcome.resolvedRule !== undefined ? { resolvedRule: outcome.resolvedRule } : {}),
        ...(outcome.nestedExpansion !== undefined
          ? { nestedExpansion: outcome.nestedExpansion }
          : {}),
        ...(outcome.cycleDetected ? { cycleDetected: true } : {})
      });
    } else {
      expandedSteps.push({
        stepIndex,
        kind: "subgoal",
        goalPredicate: step.goal.predicate
      });
    }
  }

  return {
    chunkId: chunk.id,
    chunk,
    steps: expandedSteps,
    derivedFromRuleIds: derivedFromRuleIdOrder,
    resolvedRules: [...resolvedRulesById.values()],
    supportingFactRules: [...factRulesById.values()],
    supportingTransitionRules: [...transitionRulesById.values()],
    nestedMethodRules: [...nestedById.values()],
    missingRuleIds: [...missingRuleIdSet],
    derivedFromObservationIds: [...observationIdSet],
    cycleGuardTriggered,
    cycleRuleIds: [...cycleRuleIdSet]
  };
}

/**
 * Expands any learned `MethodRule` chunk back into its complete primitive derivation tree,
 * resolving every `derivedFromRules` ID from `kb.rulesById`, listing every supporting
 * `FactRule`, `TransitionRule`, and `derivedFromObservationIds` entry, and recursively
 * expanding nested `MethodRule` references with cycle protection.
 */
export function expandMethodRuleDerivation(
  input: ExpandChunkDerivationInput
): ExpandedChunkDerivation {
  return expandMethodRuleInternal(input.chunk, input.kb, new Set<string>());
}
