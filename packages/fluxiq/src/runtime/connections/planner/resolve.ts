import type {
  ActionSafetyLevel,
  ContrastiveProofTree,
  ContrastiveRunnerUp,
  FactAtom,
  GoalSpec,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  attachInferenceCompleteness,
  buildUnificationContext,
  evaluateConditionClauses,
  substituteAtom,
  unifyAtomArgs
} from "../inference/index.ts";
import type { Bindings, UnificationContext } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { compareScoredCandidates, evaluateCandidateMatchesForRule } from "./candidate-eval.ts";
import type { ScoredCandidate } from "./candidate-eval.ts";
import { buildKnowledgeGap } from "./gap-builder.ts";
import { evaluateGoalSatisfaction } from "./goal-check.ts";
import { scoreCandidateRule } from "./scoring.ts";
import type { ResolveSymbolicStepInput, SymbolicDecision } from "./types.ts";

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
    if (outcome.sawCycle) sawCycle = true;
  }

  validCandidates.sort(compareScoredCandidates);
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

  for (let index = 1; index < validCandidates.length; index += 1) {
    const candidate = validCandidates[index];
    if (candidate === undefined) continue;
    runnerUps.push({
      ruleId: candidate.ruleId,
      ruleKind: candidate.ruleKind,
      layer: candidate.layer,
      evidenceGrade: candidate.evidenceGrade,
      reason: "outranked",
      scoreBreakdown: candidate.scoreBreakdown,
      detail: `Outranked by "${winner.ruleId}" (${String(winner.scoreBreakdown.totalScore)} vs ${String(candidate.scoreBreakdown.totalScore)}).`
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
