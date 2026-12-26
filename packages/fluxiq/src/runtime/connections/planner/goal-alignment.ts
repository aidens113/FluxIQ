import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  TransitionRule,
  TruthValue
} from "@fluxiq/contracts/connections";
import {
  factTermsEqual,
  substituteAtom,
  termMatchesValueType,
  type Bindings,
  type UnificationContext
} from "../inference/index.ts";
import { compareCodeUnits, getLayerRank } from "../knowledge-base/index.ts";
import { compareScoredCandidates, type ScoredCandidate } from "./candidate-eval.ts";

/** Causal goal-alignment metadata computed for one candidate `TransitionRule` without mutating `ScoreBreakdown`. */
export type GoalAlignmentResult = {
  readonly aligned: boolean;
  readonly expectMatchCount: number;
  readonly frameEffectMatchCount: number;
  readonly totalMatchCount: number;
  readonly matchedSources: readonly string[];
};

export const EMPTY_GOAL_ALIGNMENT: GoalAlignmentResult = Object.freeze({
  aligned: false,
  expectMatchCount: 0,
  frameEffectMatchCount: 0,
  totalMatchCount: 0,
  matchedSources: Object.freeze([])
});

function atomsPotentiallyAlign(
  expectedAtom: FactAtom,
  goalAtom: FactAtom,
  isSubtypeOf: (child: string, ancestor: string) => boolean
): boolean {
  if (expectedAtom.predicate !== goalAtom.predicate || expectedAtom.args.length !== goalAtom.args.length) {
    return false;
  }
  const expVarMap = new Map<string, FactTerm>();
  const goalVarMap = new Map<string, FactTerm>();
  for (let i = 0; i < expectedAtom.args.length; i += 1) {
    const expArg = expectedAtom.args[i];
    const goalArg = goalAtom.args[i];
    if (expArg === undefined || goalArg === undefined) return false;
    if (expArg.kind === "variable" && goalArg.kind === "variable") {
      if (
        expArg.valueType !== undefined &&
        goalArg.valueType !== undefined &&
        expArg.valueType !== goalArg.valueType &&
        !isSubtypeOf(expArg.valueType, goalArg.valueType) &&
        !isSubtypeOf(goalArg.valueType, expArg.valueType)
      ) {
        return false;
      }
      continue;
    }
    if (expArg.kind === "variable") {
      const bound = expVarMap.get(expArg.name);
      if (bound !== undefined) {
        if (!factTermsEqual(bound, goalArg)) return false;
      } else {
        if (!termMatchesValueType(goalArg, expArg.valueType, isSubtypeOf)) return false;
        expVarMap.set(expArg.name, goalArg);
      }
      continue;
    }
    if (goalArg.kind === "variable") {
      const bound = goalVarMap.get(goalArg.name);
      if (bound !== undefined) {
        if (!factTermsEqual(bound, expArg)) return false;
      } else {
        if (!termMatchesValueType(expArg, goalArg.valueType, isSubtypeOf)) return false;
        goalVarMap.set(goalArg.name, expArg);
      }
      continue;
    }
    if (!factTermsEqual(expArg, goalArg)) return false;
  }
  return true;
}

function resolveActionConceptAliases(actionName: string, context: UnificationContext): ReadonlySet<string> {
  const concepts = new Set<string>([actionName, actionName.toLowerCase()]);
  const queue: string[] = [...concepts];
  const aliasFacts: readonly KnowledgeFact[] = [
    ...(context.kb.factsByPredicate.get("action_alias") ?? []),
    ...context.extraFacts.filter((fact) => fact.predicate === "action_alias")
  ];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    for (const fact of aliasFacts) {
      if ((fact.truth ?? "true") !== "true" || fact.args.length !== 2) continue;
      const [fromArg, toArg] = fact.args;
      if (
        fromArg?.kind !== "literal" ||
        typeof fromArg.value !== "string" ||
        toArg?.kind !== "literal" ||
        typeof toArg.value !== "string"
      ) {
        continue;
      }
      if (fromArg.value !== current && fromArg.value.toLowerCase() !== current) continue;
      for (const next of [toArg.value, toArg.value.toLowerCase()]) {
        if (!concepts.has(next)) {
          concepts.add(next);
          queue.push(next);
        }
      }
    }
  }
  return concepts;
}

function collectVerbNetFrameEffects(
  actionName: string,
  context: UnificationContext
): readonly { readonly frameId: string; readonly predicate: string; readonly truth: TruthValue }[] {
  const actionConcepts = resolveActionConceptAliases(actionName, context);
  const frameIds = new Set<string>();
  const actionFrameFacts = [
    ...(context.kb.factsByPredicate.get("action_frame") ?? []),
    ...context.extraFacts.filter((fact) => fact.predicate === "action_frame")
  ];
  for (const fact of actionFrameFacts) {
    if ((fact.truth ?? "true") !== "true" || fact.args.length !== 2) continue;
    const [conceptArg, frameArg] = fact.args;
    if (
      conceptArg?.kind === "literal" &&
      typeof conceptArg.value === "string" &&
      frameArg?.kind === "literal" &&
      typeof frameArg.value === "string" &&
      (actionConcepts.has(conceptArg.value) || actionConcepts.has(conceptArg.value.toLowerCase()))
    ) {
      frameIds.add(frameArg.value);
    }
  }
  if (frameIds.size === 0) return [];
  const effectFacts = [
    ...(context.kb.factsByPredicate.get("action_frame_effect") ?? []),
    ...context.extraFacts.filter((fact) => fact.predicate === "action_frame_effect")
  ];
  const effects: { readonly frameId: string; readonly predicate: string; readonly truth: TruthValue }[] = [];
  const seen = new Set<string>();
  for (const fact of effectFacts) {
    if ((fact.truth ?? "true") !== "true" || fact.args.length < 2) continue;
    const [frameArg, predArg] = fact.args;
    if (
      frameArg?.kind !== "literal" ||
      typeof frameArg.value !== "string" ||
      predArg?.kind !== "literal" ||
      typeof predArg.value !== "string" ||
      !frameIds.has(frameArg.value) ||
      predArg.value.length === 0
    ) {
      continue;
    }
    const isNegated = predArg.value.startsWith("!");
    const predicate = isNegated ? predArg.value.slice(1) : predArg.value;
    if (predicate.length === 0) continue;
    const truth: TruthValue = isNegated ? "false" : "true";
    const dedupeKey = `${frameArg.value}\u0000${truth}\u0000${predicate}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    effects.push({ frameId: frameArg.value, predicate, truth });
  }
  return effects;
}

/**
 * Checks whether a candidate `TransitionRule`'s `expect` clauses or linked L1 VerbNet
 * `action_frame_effect` facts directly align with one or more unsatisfied goal clauses.
 */
export function evaluateRuleGoalAlignment(
  rule: TransitionRule,
  actionName: string,
  bindings: Bindings,
  unsatisfiedGoalClauses: readonly ConditionClause[],
  context: UnificationContext
): GoalAlignmentResult {
  if (unsatisfiedGoalClauses.length === 0) return EMPTY_GOAL_ALIGNMENT;
  const expectMatchedIndices = new Set<number>();
  const frameMatchedIndices = new Set<number>();
  const matchedSources = new Set<string>();

  for (const expectation of rule.expect) {
    let expectedTruth: TruthValue = "true";
    let candidateAtom: FactAtom | undefined;
    if (expectation.kind === "fact") {
      expectedTruth = expectation.truth ?? "true";
      candidateAtom = expectation.atom;
    } else if (expectation.kind === "node_added" && expectation.nodePattern !== undefined) {
      candidateAtom = expectation.nodePattern;
    } else if (expectation.kind === "attr_changed") {
      candidateAtom = {
        predicate: "node_attr",
        args: [
          expectation.target,
          { kind: "literal", value: expectation.attribute },
          expectation.expectedValue ?? { kind: "variable", name: "__expected_attr_value" }
        ]
      };
    } else if (expectation.kind === "context_changed") {
      candidateAtom = {
        predicate: "view_context",
        args: [
          { kind: "literal", value: expectation.field },
          expectation.expectedValue ?? { kind: "variable", name: "__expected_context_value" }
        ]
      };
    }
    if (candidateAtom === undefined) continue;
    const groundedExpect = substituteAtom(candidateAtom, bindings);
    for (let idx = 0; idx < unsatisfiedGoalClauses.length; idx += 1) {
      const goalClause = unsatisfiedGoalClauses[idx];
      if (goalClause === undefined || (goalClause.expectedTruth ?? "true") !== expectedTruth) continue;
      if (atomsPotentiallyAlign(groundedExpect, goalClause.atom, context.kb.isSubtypeOf)) {
        expectMatchedIndices.add(idx);
        matchedSources.add(`expect:${groundedExpect.predicate}`);
      }
    }
  }
  for (const effect of collectVerbNetFrameEffects(actionName, context)) {
    for (let idx = 0; idx < unsatisfiedGoalClauses.length; idx += 1) {
      const goalClause = unsatisfiedGoalClauses[idx];
      if (goalClause === undefined || (goalClause.expectedTruth ?? "true") !== effect.truth) continue;
      if (
        effect.predicate === goalClause.atom.predicate ||
        context.kb.isSubtypeOf(effect.predicate, goalClause.atom.predicate)
      ) {
        frameMatchedIndices.add(idx);
        matchedSources.add(`action_frame_effect:${effect.frameId}:${effect.predicate}`);
      }
    }
  }
  const combined = new Set<number>([...expectMatchedIndices, ...frameMatchedIndices]);
  if (combined.size === 0) return EMPTY_GOAL_ALIGNMENT;
  return {
    aligned: true,
    expectMatchCount: expectMatchedIndices.size,
    frameEffectMatchCount: frameMatchedIndices.size,
    totalMatchCount: combined.size,
    matchedSources: [...matchedSources].sort(compareCodeUnits)
  };
}

/** Compares two candidates by layer, causal goal alignment counts, then fallback rule score ordering. */
export function compareCandidatesWithGoalAlignment(
  left: ScoredCandidate,
  right: ScoredCandidate,
  alignmentByCandidate: ReadonlyMap<ScoredCandidate, GoalAlignmentResult>
): number {
  if (
    getLayerRank(left.layer) === getLayerRank(right.layer) &&
    left.ruleKind === "transition" &&
    right.ruleKind === "transition"
  ) {
    const la = alignmentByCandidate.get(left) ?? EMPTY_GOAL_ALIGNMENT;
    const ra = alignmentByCandidate.get(right) ?? EMPTY_GOAL_ALIGNMENT;
    if (la.totalMatchCount !== ra.totalMatchCount) return ra.totalMatchCount - la.totalMatchCount;
    if (la.expectMatchCount !== ra.expectMatchCount) return ra.expectMatchCount - la.expectMatchCount;
    if (la.frameEffectMatchCount !== ra.frameEffectMatchCount) {
      return ra.frameEffectMatchCount - la.frameEffectMatchCount;
    }
  }
  return compareScoredCandidates(left, right);
}
