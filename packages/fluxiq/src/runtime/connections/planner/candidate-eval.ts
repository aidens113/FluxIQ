import type {
  ActionSafetyLevel,
  ContrastiveRunnerUp,
  DerivationStep,
  EvidenceGrade,
  GoalSpec,
  KnowledgeLayer,
  MethodRule,
  ProofRuleKind,
  ScoreBreakdown,
  TransitionActionSpec,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { sortBindings } from "../inference/index.ts";
import type { Bindings, ClauseBindingMatch } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import {
  compareSelectionValues,
  isActionCycle,
  resolveActionSpec,
  resolveEffectiveSafety
} from "./action-spec.ts";
import {
  evaluateGoalConstraintsForCandidate,
  resolveFieldValueForCandidate
} from "./constraints.ts";
import { scoreCandidateRule } from "./scoring.ts";
import type { ResolvedSymbolicAction, ResolveSymbolicStepInput } from "./types.ts";

/** Validated, scored candidate decision ready for deterministic ranking. */
export type ScoredCandidate = {
  readonly ruleId: string;
  readonly ruleKind: ProofRuleKind;
  readonly layer: KnowledgeLayer;
  readonly evidenceGrade: EvidenceGrade;
  readonly bindings: Bindings;
  readonly scoreBreakdown: ScoreBreakdown;
  readonly action: ResolvedSymbolicAction;
  readonly actionSpec: TransitionActionSpec;
  readonly derivationStep: DerivationStep;
  readonly orderValue?: JsonValue;
};

function averageStrength(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

/** Deterministic comparator over scored candidates (score desc, ruleId asc, targetNodeId asc). */
export function compareScoredCandidates(left: ScoredCandidate, right: ScoredCandidate): number {
  if (left.scoreBreakdown.totalScore !== right.scoreBreakdown.totalScore) {
    return right.scoreBreakdown.totalScore - left.scoreBreakdown.totalScore;
  }
  const ruleOrder = compareCodeUnits(left.ruleId, right.ruleId);
  if (ruleOrder !== 0) return ruleOrder;
  const targetOrder = compareCodeUnits(
    left.action.targetNodeId ?? "",
    right.action.targetNodeId ?? ""
  );
  if (targetOrder !== 0) return targetOrder;
  return compareCodeUnits(left.action.actionKey, right.action.actionKey);
}

function buildRuleDerivationStep(
  ruleId: string,
  ruleKind: "transition_rule" | "method_rule",
  layer: KnowledgeLayer,
  evidenceGrade: EvidenceGrade,
  action: ResolvedSymbolicAction,
  match: ClauseBindingMatch,
  stepIndex: number
): DerivationStep {
  const args = [
    { kind: "literal" as const, value: action.action },
    ...(action.targetNodeId !== undefined
      ? [{ kind: "nodeId" as const, nodeId: action.targetNodeId }]
      : [])
  ];
  return {
    id: `drv_${String(stepIndex)}_${ruleId}_${action.targetNodeId ?? "global"}`,
    kind: ruleKind,
    sourceId: ruleId,
    atom: { predicate: "selected_action", args },
    truth: "true",
    bindings: { ...match.bindings },
    layer,
    evidenceGrade,
    children: [...match.derivationSteps]
  };
}

function buildGroundActionSpec(action: ResolvedSymbolicAction): TransitionActionSpec {
  const params: Record<string, { kind: "literal"; value: string | number | boolean | null }> = {};
  for (const [key, val] of Object.entries(action.params)) {
    if (
      typeof val === "string" ||
      typeof val === "number" ||
      typeof val === "boolean" ||
      val === null
    ) {
      params[key] = { kind: "literal", value: val };
    }
  }
  return {
    action: action.action,
    ...(action.targetNodeId !== undefined
      ? { target: { kind: "nodeId" as const, nodeId: action.targetNodeId } }
      : {}),
    ...(Object.keys(params).length > 0 ? { params } : {})
  };
}

/** Evaluates all matched bindings for one rule, applying constraints, safety, cycles, and `goal.select`. */
export function evaluateCandidateMatchesForRule(params: {
  readonly rule: TransitionRule | MethodRule;
  readonly ruleKind: ProofRuleKind;
  readonly actionSpec: TransitionActionSpec;
  readonly declaredSafety: ActionSafetyLevel;
  readonly matches: readonly ClauseBindingMatch[];
  readonly activeGoal: GoalSpec;
  readonly goalId: string;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly input: ResolveSymbolicStepInput;
  readonly decidedAtMs: number;
  readonly runnerUps: ContrastiveRunnerUp[];
  readonly validCandidates: ScoredCandidate[];
}): { readonly sawCycle: boolean } {
  const {
    rule,
    ruleKind,
    actionSpec,
    declaredSafety,
    matches,
    activeGoal,
    goalId,
    inputBindings,
    input,
    decidedAtMs,
    runnerUps,
    validCandidates
  } = params;
  const allowLasting = input.allowLasting === true;
  const blockLasting = input.blockLasting === true;
  const effectiveSafety = resolveEffectiveSafety(declaredSafety, actionSpec.action, input.environment, input.inferenceState.kb);

  const ruleValid: ScoredCandidate[] = [];
  let sawCycle = false;
  let lastRejectReason: ContrastiveRunnerUp["reason"] | undefined;
  let lastRejectDetail: string | undefined;

  for (const match of matches) {
    const resolved = resolveActionSpec(
      actionSpec,
      match.bindings,
      inputBindings,
      input.workingMemory,
      effectiveSafety,
      allowLasting
    );
    if (!resolved.ok) {
      lastRejectReason = "precondition_false";
      lastRejectDetail = resolved.detail;
      continue;
    }

    const constraintCheck = evaluateGoalConstraintsForCandidate(
      activeGoal.constraints,
      activeGoal.select,
      match.bindings,
      resolved.resolved.targetNodeId,
      input.inferenceState,
      input.workingMemory,
      inputBindings
    );
    if (!constraintCheck.passed) {
      lastRejectReason = "precondition_false";
      lastRejectDetail = constraintCheck.detail;
      continue;
    }

    const linguisticMatchStrength = averageStrength(match.matchStrengths);
    const scoreBreakdown = scoreCandidateRule(rule, {
      nowMs: decidedAtMs,
      ...(linguisticMatchStrength !== undefined ? { linguisticMatchStrength } : {}),
      tieBreakerId: rule.id
    });

    if (blockLasting && effectiveSafety === "lasting") {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "blocked_by_safety",
        scoreBreakdown,
        detail: `Lasting action "${resolved.resolved.action}" blocked by safety policy.`
      });
      continue;
    }

    if (
      isActionCycle(
        input.history,
        input.workingMemory.stateSignature,
        goalId,
        resolved.resolved.actionKey
      )
    ) {
      sawCycle = true;
      runnerUps.push({
        ruleId: rule.id,
        ruleKind,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "cycle_detected",
        scoreBreakdown,
        detail: `Action "${resolved.resolved.action}" on "${resolved.resolved.targetNodeId ?? "view"}" already attempted in this state.`
      });
      continue;
    }

    const orderValue =
      activeGoal.select?.orderBy !== undefined
        ? resolveFieldValueForCandidate(
            activeGoal.select.orderBy,
            match.bindings,
            resolved.resolved.targetNodeId,
            activeGoal.select,
            input.inferenceState,
            input.workingMemory
          )
        : undefined;

    ruleValid.push({
      ruleId: rule.id,
      ruleKind,
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      bindings: sortBindings(match.bindings),
      scoreBreakdown,
      action: resolved.resolved,
      actionSpec: buildGroundActionSpec(resolved.resolved),
      derivationStep: buildRuleDerivationStep(
        rule.id,
        ruleKind === "method" ? "method_rule" : "transition_rule",
        rule.layer,
        rule.evidenceGrade,
        resolved.resolved,
        match,
        input.workingMemory.stepIndex
      ),
      ...(orderValue !== undefined ? { orderValue } : {})
    });
  }

  if (ruleValid.length === 0) {
    if (!sawCycle && lastRejectReason !== undefined) {
      runnerUps.push({
        ruleId: rule.id,
        ruleKind,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: lastRejectReason,
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        ...(lastRejectDetail !== undefined ? { detail: lastRejectDetail } : {})
      });
    }
    return { sawCycle };
  }

  const select = activeGoal.select;
  const selectApplies =
    select !== undefined &&
    ruleValid.some((candidate) => candidate.bindings[select.targetVar] !== undefined);

  if (selectApplies && select !== undefined && ruleValid.length > 1) {
    ruleValid.sort((left, right) => {
      if (select.orderBy !== undefined) {
        const valueOrder = compareSelectionValues(left.orderValue, right.orderValue, select.direction);
        if (valueOrder !== 0) return valueOrder;
      }
      return compareScoredCandidates(left, right);
    });

    const best = ruleValid[0];
    for (let index = 0; index < ruleValid.length; index += 1) {
      const candidate = ruleValid[index];
      if (candidate === undefined) continue;
      const isSelected = select.limit !== undefined ? index < select.limit : index === 0;
      if (isSelected) {
        validCandidates.push(candidate);
      } else {
        runnerUps.push({
          ruleId: candidate.ruleId,
          ruleKind: candidate.ruleKind,
          layer: candidate.layer,
          evidenceGrade: candidate.evidenceGrade,
          reason: "outranked",
          scoreBreakdown: candidate.scoreBreakdown,
          detail:
            select.orderBy !== undefined && best !== undefined
              ? `Outranked by goal.select ${select.direction ?? "asc"} "${select.orderBy}" (${String(candidate.orderValue)} vs ${String(best.orderValue)} on ${best.action.targetNodeId ?? "target"}).`
              : `Outranked by goal.select on "${select.targetVar}".`
        });
      }
    }
  } else {
    for (const candidate of ruleValid) {
      validCandidates.push(candidate);
    }
  }

  return { sawCycle };
}
