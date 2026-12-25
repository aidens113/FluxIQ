import type {
  ActionSafetyLevel,
  ConditionClause,
  ContrastiveProofTree,
  ContrastiveRunnerUp,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  TransitionRule,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  attachInferenceCompleteness,
  buildUnificationContext,
  evaluateConditionClauses,
  factTermsEqual,
  substituteAtom,
  termMatchesValueType,
  unifyAtomArgs
} from "../inference/index.ts";
import type { Bindings, UnificationContext } from "../inference/index.ts";
import { compareCodeUnits, getLayerRank } from "../knowledge-base/index.ts";
import { compareScoredCandidates, evaluateCandidateMatchesForRule } from "./candidate-eval.ts";
import type { ScoredCandidate } from "./candidate-eval.ts";
import { buildKnowledgeGap } from "./gap-builder.ts";
import { evaluateGoalSatisfaction } from "./goal-check.ts";
import { scoreCandidateRule } from "./scoring.ts";
import type { ResolveSymbolicStepInput, SymbolicDecision } from "./types.ts";

/** Causal goal-alignment metadata computed for one candidate `TransitionRule` without mutating `ScoreBreakdown`. */
export type GoalAlignmentResult = {
  readonly aligned: boolean;
  readonly expectMatchCount: number;
  readonly frameEffectMatchCount: number;
  readonly totalMatchCount: number;
  readonly matchedSources: readonly string[];
};

const EMPTY_GOAL_ALIGNMENT: GoalAlignmentResult = Object.freeze({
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
  if (expectedAtom.predicate !== goalAtom.predicate) return false;
  if (expectedAtom.args.length !== goalAtom.args.length) return false;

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

function resolveActionConceptAliases(
  actionName: string,
  context: UnificationContext
): ReadonlySet<string> {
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
      const fromArg = fact.args[0];
      const toArg = fact.args[1];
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
  const actionFrameFacts: readonly KnowledgeFact[] = [
    ...(context.kb.factsByPredicate.get("action_frame") ?? []),
    ...context.extraFacts.filter((fact) => fact.predicate === "action_frame")
  ];

  for (const fact of actionFrameFacts) {
    if ((fact.truth ?? "true") !== "true" || fact.args.length !== 2) continue;
    const conceptArg = fact.args[0];
    const frameArg = fact.args[1];
    if (
      conceptArg?.kind !== "literal" ||
      typeof conceptArg.value !== "string" ||
      frameArg?.kind !== "literal" ||
      typeof frameArg.value !== "string"
    ) {
      continue;
    }
    if (
      actionConcepts.has(conceptArg.value) ||
      actionConcepts.has(conceptArg.value.toLowerCase())
    ) {
      frameIds.add(frameArg.value);
    }
  }

  if (frameIds.size === 0) return [];

  const effectFacts: readonly KnowledgeFact[] = [
    ...(context.kb.factsByPredicate.get("action_frame_effect") ?? []),
    ...context.extraFacts.filter((fact) => fact.predicate === "action_frame_effect")
  ];

  const effects: { readonly frameId: string; readonly predicate: string; readonly truth: TruthValue }[] = [];
  const seen = new Set<string>();

  for (const fact of effectFacts) {
    if ((fact.truth ?? "true") !== "true" || fact.args.length < 2) continue;
    const frameArg = fact.args[0];
    const predArg = fact.args[1];
    if (
      frameArg?.kind !== "literal" ||
      typeof frameArg.value !== "string" ||
      predArg?.kind !== "literal" ||
      typeof predArg.value !== "string"
    ) {
      continue;
    }
    if (!frameIds.has(frameArg.value) || predArg.value.length === 0) continue;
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
 * `action_frame_effect` facts directly align with one or more unsatisfied `activeGoal.facts` clauses.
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
      if (goalClause === undefined) continue;
      if ((goalClause.expectedTruth ?? "true") !== expectedTruth) continue;
      if (atomsPotentiallyAlign(groundedExpect, goalClause.atom, context.kb.isSubtypeOf)) {
        expectMatchedIndices.add(idx);
        matchedSources.add(`expect:${groundedExpect.predicate}`);
      }
    }
  }

  const frameEffects = collectVerbNetFrameEffects(actionName, context);
  if (frameEffects.length > 0) {
    for (const effect of frameEffects) {
      for (let idx = 0; idx < unsatisfiedGoalClauses.length; idx += 1) {
        const goalClause = unsatisfiedGoalClauses[idx];
        if (goalClause === undefined) continue;
        if ((goalClause.expectedTruth ?? "true") !== effect.truth) continue;
        if (
          effect.predicate === goalClause.atom.predicate ||
          context.kb.isSubtypeOf(effect.predicate, goalClause.atom.predicate)
        ) {
          frameMatchedIndices.add(idx);
          matchedSources.add(`action_frame_effect:${effect.frameId}:${effect.predicate}`);
        }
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

function compareCandidatesWithGoalAlignment(
  left: ScoredCandidate,
  right: ScoredCandidate,
  alignmentByCandidate: ReadonlyMap<ScoredCandidate, GoalAlignmentResult>
): number {
  const leftLayerRank = getLayerRank(left.layer);
  const rightLayerRank = getLayerRank(right.layer);
  if (
    leftLayerRank === rightLayerRank &&
    left.ruleKind === "transition" &&
    right.ruleKind === "transition"
  ) {
    const leftAlign = alignmentByCandidate.get(left) ?? EMPTY_GOAL_ALIGNMENT;
    const rightAlign = alignmentByCandidate.get(right) ?? EMPTY_GOAL_ALIGNMENT;
    if (leftAlign.totalMatchCount !== rightAlign.totalMatchCount) {
      return rightAlign.totalMatchCount - leftAlign.totalMatchCount;
    }
    if (leftAlign.expectMatchCount !== rightAlign.expectMatchCount) {
      return rightAlign.expectMatchCount - leftAlign.expectMatchCount;
    }
    if (leftAlign.frameEffectMatchCount !== rightAlign.frameEffectMatchCount) {
      return rightAlign.frameEffectMatchCount - leftAlign.frameEffectMatchCount;
    }
  }
  return compareScoredCandidates(left, right);
}

function mergeActiveGoal(parent: GoalSpec, subgoal: GoalSpec | undefined): GoalSpec {
  if (subgoal === undefined || subgoal === parent) return parent;
  const mergedInputs: Record<string, JsonValue> = {
    ...(parent.inputBindings ?? {}),
    ...(subgoal.inputBindings ?? {})
  };
  return {
    ...subgoal,
    ...(Object.keys(mergedInputs).length > 0 ? { inputBindings: mergedInputs } : {}),
    ...(subgoal.constraints === undefined && parent.constraints !== undefined
      ? { constraints: parent.constraints }
      : {}),
    ...(subgoal.select === undefined && parent.select !== undefined
      ? { select: parent.select }
      : {})
  };
}

function buildGoalContextFact(activeGoal: GoalSpec): KnowledgeFact {
  return {
    id: `goal_context:active_goal_kind:${activeGoal.kind}`,
    predicate: "active_goal_kind",
    args: [{ kind: "literal", value: activeGoal.kind }],
    layer: "l3_task",
    evidenceGrade: "observed_fact",
    source: "planner.goal_context"
  };
}

function compareRunnerUps(left: ContrastiveRunnerUp, right: ContrastiveRunnerUp): number {
  const leftScore = left.scoreBreakdown?.totalScore ?? Number.NEGATIVE_INFINITY;
  const rightScore = right.scoreBreakdown?.totalScore ?? Number.NEGATIVE_INFINITY;
  if (leftScore !== rightScore) return rightScore - leftScore;
  const idOrder = compareCodeUnits(left.ruleId, right.ruleId);
  if (idOrder !== 0) return idOrder;
  const reasonOrder = compareCodeUnits(left.reason, right.reason);
  if (reasonOrder !== 0) return reasonOrder;
  return compareCodeUnits(left.detail ?? "", right.detail ?? "");
}

/**
 * Computes the next deterministic symbolic decision for a working-memory snapshot and goal.
 * Pure and snapshot-replayable: identical inputs always produce bit-for-bit identical output.
 */
export function decideNextSymbolicStep(input: ResolveSymbolicStepInput): SymbolicDecision {
  const kb = input.slice?.kb ?? input.kb;
  if (kb === undefined) {
    throw new Error("planner.resolve.missing_knowledge_base");
  }
  const isAtomComplete = input.isAtomComplete ?? input.slice?.isAtomComplete;
  const { workingMemory, goal } = input;
  const inferenceState =
    isAtomComplete !== undefined
      ? attachInferenceCompleteness(input.inferenceState, isAtomComplete)
      : input.inferenceState;
  const decidedAtMs = input.nowMs ?? workingMemory.observedAtMs;
  const proofTreeId = `proof_${String(workingMemory.stepIndex)}_${workingMemory.snapshotId}_${kb.modelDigest.slice(0, 8)}`;

  const goalEvaluation = evaluateGoalSatisfaction(
    goal,
    inferenceState,
    workingMemory,
    input.dataReturned
  );

  if (goalEvaluation.truth === "true" || goalEvaluation.truth === "false") {
    const goalId = goal.id ?? goal.kind;
    const derivation =
      goal.kind === "achieve_facts"
        ? evaluateConditionClauses(
            goal.facts,
            buildUnificationContext(inferenceState, workingMemory, goal.inputBindings, isAtomComplete)
          ).matches[0]?.derivationSteps ?? []
        : [];
    const proofTree: ContrastiveProofTree = {
      id: proofTreeId,
      snapshotId: workingMemory.snapshotId,
      modelDigest: kb.modelDigest,
      stepIndex: workingMemory.stepIndex,
      decidedAtMs,
      goalId,
      derivation: [...derivation],
      runnerUps: []
    };
    return {
      status: goalEvaluation.truth === "true" ? "achieved" : "refuted",
      goalEvaluation,
      proofTree
    };
  }

  const activeGoal = mergeActiveGoal(goal, goalEvaluation.activeSubgoal);
  const goalId = activeGoal.id ?? goal.id ?? activeGoal.kind;
  const mergedInputs: Readonly<Record<string, JsonValue>> = Object.freeze({
    ...inferenceState.inputBindings,
    ...(activeGoal.inputBindings ?? {})
  });

  const baseContext = buildUnificationContext(
    inferenceState,
    workingMemory,
    mergedInputs,
    isAtomComplete
  );
  const evalContext: UnificationContext = {
    ...baseContext,
    extraFacts: [...baseContext.extraFacts, buildGoalContextFact(activeGoal)]
  };

  const runnerUps: ContrastiveRunnerUp[] = [];
  const validCandidates: ScoredCandidate[] = [];
  let sawCycle = false;

  const targetGoalAtoms: FactAtom[] =
    activeGoal.kind === "achieve_facts" ? activeGoal.facts.map((clause) => clause.atom) : [];
  const unsatisfiedGoalClauses: ConditionClause[] =
    activeGoal.kind === "achieve_facts"
      ? activeGoal.facts.filter(
          (clause) => evaluateConditionClauses([clause], evalContext).truth !== "true"
        )
      : [];
  const alignmentByCandidate = new Map<ScoredCandidate, GoalAlignmentResult>();

  for (const rule of kb.methodRules) {
    if (rule.enabled === false) continue;

    let initialBindings: Bindings | undefined;
    for (const targetAtom of targetGoalAtoms) {
      if (rule.goal.predicate !== targetAtom.predicate) continue;
      const unified = unifyAtomArgs(rule.goal.args, targetAtom.args, {}, kb.isSubtypeOf);
      if (unified !== undefined) {
        initialBindings = unified;
        break;
      }
    }
    if (initialBindings === undefined) continue;

    if (rule.evidenceGrade === "needs_refinement") {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "method",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "needs_refinement",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        detail: "MethodRule requires refinement before execution."
      });
      continue;
    }
    if (rule.evidenceGrade === "refuted") {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "method",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "precondition_false",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        detail: "MethodRule evidence grade is refuted."
      });
      continue;
    }

    const evaluation = evaluateConditionClauses(rule.when, evalContext, initialBindings);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "method",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: evaluation.truth === "false" ? "precondition_false" : "precondition_unknown",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        ...(evaluation.failedConditions.length > 0
          ? { failedConditions: [...evaluation.failedConditions] }
          : {})
      });
      continue;
    }

    for (const step of rule.steps) {
      if (step.kind === "subgoal") {
        const subAtom = substituteAtom(step.goal, evaluation.matches[0]?.bindings ?? initialBindings);
        const subCheck = evaluateConditionClauses([{ atom: subAtom }], evalContext);
        if (subCheck.truth === "true") continue;
        break;
      }
      const stepSafety: ActionSafetyLevel =
        input.environment?.actions[step.action.action]?.lasting !== undefined
          ? "lasting"
          : input.environment?.actions[step.action.action]?.returns === "data"
            ? "read_only"
            : "reversible";
      const outcome = evaluateCandidateMatchesForRule({
        rule,
        ruleKind: "method",
        actionSpec: step.action,
        declaredSafety: stepSafety,
        matches: evaluation.matches,
        activeGoal,
        goalId,
        inputBindings: mergedInputs,
        input,
        decidedAtMs,
        runnerUps,
        validCandidates
      });
      if (outcome.sawCycle) sawCycle = true;
      break;
    }
  }

  for (const rule of kb.transitionRules) {
    if (rule.enabled === false) continue;

    if (rule.evidenceGrade === "needs_refinement") {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "transition",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "needs_refinement",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        detail: "TransitionRule requires refinement before execution."
      });
      continue;
    }

    if (rule.evidenceGrade === "refuted") {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "transition",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "precondition_false",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        detail: "TransitionRule evidence grade is refuted."
      });
      continue;
    }

    const evaluation = evaluateConditionClauses(rule.when, evalContext);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind: "transition",
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: evaluation.truth === "false" ? "precondition_false" : "precondition_unknown",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        ...(evaluation.failedConditions.length > 0
          ? { failedConditions: [...evaluation.failedConditions] }
          : {})
      });
      continue;
    }

    const beforeLen = validCandidates.length;
    const outcome = evaluateCandidateMatchesForRule({
      rule,
      ruleKind: "transition",
      actionSpec: rule.do,
      declaredSafety: rule.safety,
      matches: evaluation.matches,
      activeGoal,
      goalId,
      inputBindings: mergedInputs,
      input,
      decidedAtMs,
      runnerUps,
      validCandidates
    });
    if (unsatisfiedGoalClauses.length > 0 && validCandidates.length > beforeLen) {
      for (let idx = beforeLen; idx < validCandidates.length; idx += 1) {
        const candidate = validCandidates[idx];
        if (candidate === undefined) continue;
        alignmentByCandidate.set(
          candidate,
          evaluateRuleGoalAlignment(
            rule,
            candidate.action.action,
            candidate.bindings,
            unsatisfiedGoalClauses,
            evalContext
          )
        );
      }
    }
    if (outcome.sawCycle) sawCycle = true;
  }

  validCandidates.sort((left, right) =>
    compareCandidatesWithGoalAlignment(left, right, alignmentByCandidate)
  );
  const winner = validCandidates[0];

  if (winner === undefined) {
    runnerUps.sort(compareRunnerUps);
    const proofTree: ContrastiveProofTree = {
      id: proofTreeId,
      snapshotId: workingMemory.snapshotId,
      modelDigest: kb.modelDigest,
      stepIndex: workingMemory.stepIndex,
      decidedAtMs,
      goalId,
      derivation: [],
      runnerUps
    };
    const gap = buildKnowledgeGap({
      workingMemory,
      activeGoal,
      runnerUps,
      sawCycle,
      proofTreeId,
      decidedAtMs,
      environment: input.environment
    });
    return {
      status: "knowledge_gap",
      goalEvaluation,
      ...(sawCycle ? { cycleDetected: true } : {}),
      proofTree,
      gap
    };
  }

  const winnerAlign = alignmentByCandidate.get(winner) ?? EMPTY_GOAL_ALIGNMENT;
  for (let index = 1; index < validCandidates.length; index += 1) {
    const candidate = validCandidates[index];
    if (candidate === undefined) continue;
    const candidateAlign = alignmentByCandidate.get(candidate) ?? EMPTY_GOAL_ALIGNMENT;
    const alignedOutrank =
      getLayerRank(winner.layer) === getLayerRank(candidate.layer) &&
      winner.ruleKind === "transition" &&
      candidate.ruleKind === "transition" &&
      (winnerAlign.totalMatchCount !== candidateAlign.totalMatchCount ||
        winnerAlign.expectMatchCount !== candidateAlign.expectMatchCount ||
        winnerAlign.frameEffectMatchCount !== candidateAlign.frameEffectMatchCount);
    const detail = alignedOutrank
      ? `Outranked by goal-aligned "${winner.ruleId}" (aligned=${String(winnerAlign.totalMatchCount)} [${winnerAlign.matchedSources.join(", ")}] vs ${String(candidateAlign.totalMatchCount)}; score=${String(winner.scoreBreakdown.totalScore)} vs ${String(candidate.scoreBreakdown.totalScore)}).`
      : `Outranked by "${winner.ruleId}" (${String(winner.scoreBreakdown.totalScore)} vs ${String(candidate.scoreBreakdown.totalScore)}).`;
    runnerUps.push({
      ruleId: candidate.ruleId,
      ruleKind: candidate.ruleKind,
      layer: candidate.layer,
      evidenceGrade: candidate.evidenceGrade,
      reason: "outranked",
      scoreBreakdown: candidate.scoreBreakdown,
      detail
    });
  }

  runnerUps.sort(compareRunnerUps);

  const proofTree: ContrastiveProofTree = {
    id: proofTreeId,
    snapshotId: workingMemory.snapshotId,
    modelDigest: kb.modelDigest,
    stepIndex: workingMemory.stepIndex,
    decidedAtMs,
    goalId,
    winner: {
      ruleId: winner.ruleId,
      ruleKind: winner.ruleKind,
      layer: winner.layer,
      evidenceGrade: winner.evidenceGrade,
      bindings: { ...winner.bindings },
      scoreBreakdown: winner.scoreBreakdown,
      action: winner.actionSpec
    },
    scoreBreakdown: winner.scoreBreakdown,
    derivation: [winner.derivationStep],
    runnerUps
  };

  return {
    status: "act",
    goalEvaluation,
    action: winner.action,
    requiresPermission: winner.action.requiresPermission,
    proofTree
  };
}
