import type {
  GoalSpec,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { groundAttributeText } from "../grounding/index.ts";
import {
  buildUnificationContext,
  evaluateConditionClauses,
  runStratifiedInference
} from "../inference/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import {
  decideNextSymbolicStep,
  evaluateGoalSatisfaction
} from "../planner/index.ts";
import type {
  ActionHistoryEntry,
  SymbolicDecision,
  SymbolicSessionStepTrace,
  SymbolicSessionWorld
} from "../planner/index.ts";
import { ingestEnvironmentView } from "../working-memory/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type {
  ChunkedSymbolicLoopInput,
  ChunkedSymbolicLoopResult,
  ChunkedSymbolicStepMetrics
} from "./types.ts";

type ActiveChunkCursor = {
  readonly chunk: MethodRule;
  cursorIndex: number;
};

type ChunkStepDispatchResult = {
  readonly decision: SymbolicDecision;
  readonly rulesEvaluated: number;
  readonly usedChunkPath: boolean;
  readonly chunkRuleId?: string;
  readonly nextCursor?: ActiveChunkCursor;
};

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle] ?? 0;
  }
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return (low + high) / 2;
}

function invokeWorld(
  world: SymbolicSessionWorld,
  action: string,
  params: JsonObject
) {
  if (world.perform !== undefined) {
    return world.perform(action, params);
  }
  if (world.execute !== undefined) {
    return world.execute(action, params);
  }
  throw new Error("chunking.execute.world_missing_executor");
}

function scopeKnowledgeBase(
  kb: CompiledKnowledgeBase,
  methodRules: readonly MethodRule[],
  transitionRules: readonly TransitionRule[]
): CompiledKnowledgeBase {
  return {
    ...kb,
    methodRules,
    transitionRules
  };
}

function selectGoalMatchingMethodRules(
  kb: CompiledKnowledgeBase,
  goal: GoalSpec,
  activeSubgoal: GoalSpec | undefined
): readonly MethodRule[] {
  const effectiveGoal = activeSubgoal ?? goal;
  if (effectiveGoal.kind === "achieve_facts") {
    const matched: MethodRule[] = [];
    const seenIds = new Set<string>();
    for (const clause of effectiveGoal.facts) {
      for (const candidate of kb.methodRulesByGoalPredicate.get(clause.atom.predicate) ?? []) {
        if (candidate.enabled === false || seenIds.has(candidate.id)) continue;
        seenIds.add(candidate.id);
        matched.push(candidate);
      }
    }
    return matched;
  }
  return kb.methodRules.filter((rule) => rule.enabled !== false);
}

function dispatchSingleChunkedStep(params: {
  readonly input: ChunkedSymbolicLoopInput;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly history: readonly ActionHistoryEntry[];
  readonly dataReturned: readonly JsonValue[];
  readonly observedAtMs: number;
  readonly allowLasting: boolean;
  readonly activeCursor: ActiveChunkCursor | undefined;
}): ChunkStepDispatchResult {
  const {
    input,
    workingMemory,
    inferenceState,
    history,
    dataReturned,
    observedAtMs,
    allowLasting,
    activeCursor
  } = params;
  const { kb, goal, environment } = input;

  const goalEvaluation = evaluateGoalSatisfaction(
    goal,
    inferenceState,
    workingMemory,
    dataReturned
  );
  if (goalEvaluation.truth === "true" || goalEvaluation.truth === "false") {
    const terminalDecision = decideNextSymbolicStep({
      kb,
      workingMemory,
      inferenceState,
      goal,
      history,
      dataReturned,
      nowMs: observedAtMs,
      allowLasting,
      environment
    });
    return {
      decision: terminalDecision,
      rulesEvaluated: 0,
      usedChunkPath: false,
      ...(activeCursor !== undefined ? { nextCursor: activeCursor } : {})
    };
  }

  let rulesEvaluated = 0;
  const triedTransitionIds = new Set<string>();
  const triedMethodIds = new Set<string>();

  if (activeCursor !== undefined) {
    const { chunk } = activeCursor;
    const evalContext = buildUnificationContext(
      inferenceState,
      workingMemory,
      goal.inputBindings
    );

    for (let idx = activeCursor.cursorIndex; idx < chunk.steps.length; idx += 1) {
      const step = chunk.steps[idx];
      if (step === undefined) continue;

      if (step.kind === "subgoal") {
        const subCheck = evaluateConditionClauses([{ atom: step.goal }], evalContext);
        if (subCheck.truth === "true") continue;
        continue;
      }

      if (step.ruleId === undefined) continue;
      const stepRule = kb.rulesById.get(step.ruleId);
      if (stepRule === undefined || stepRule.enabled === false) continue;

      if (stepRule.kind === "transition") {
        if (triedTransitionIds.has(stepRule.id)) continue;
        triedTransitionIds.add(stepRule.id);
        rulesEvaluated += 1;

        const scopedKb = scopeKnowledgeBase(kb, [], [stepRule]);
        const decision = decideNextSymbolicStep({
          kb: scopedKb,
          workingMemory,
          inferenceState,
          goal,
          history,
          dataReturned,
          nowMs: observedAtMs,
          allowLasting,
          environment
        });
        if (decision.status === "act") {
          return {
            decision,
            rulesEvaluated,
            usedChunkPath: true,
            chunkRuleId: chunk.id,
            nextCursor: { chunk, cursorIndex: idx + 1 }
          };
        }
      } else if (stepRule.kind === "method") {
        if (triedMethodIds.has(stepRule.id)) continue;
        triedMethodIds.add(stepRule.id);
        rulesEvaluated += 1;

        const scopedKb = scopeKnowledgeBase(kb, [stepRule], []);
        const decision = decideNextSymbolicStep({
          kb: scopedKb,
          workingMemory,
          inferenceState,
          goal,
          history,
          dataReturned,
          nowMs: observedAtMs,
          allowLasting,
          environment
        });
        if (decision.status === "act") {
          return {
            decision,
            rulesEvaluated,
            usedChunkPath: true,
            chunkRuleId: chunk.id,
            nextCursor: { chunk, cursorIndex: idx + 1 }
          };
        }
      }
    }
  } else if (kb.methodRules.length > 0) {
    const matchingMethods = selectGoalMatchingMethodRules(
      kb,
      goal,
      goalEvaluation.activeSubgoal
    );
    if (matchingMethods.length > 0) {
      for (const method of matchingMethods) {
        triedMethodIds.add(method.id);
      }
      rulesEvaluated += matchingMethods.length;

      const chunkOnlyKb = scopeKnowledgeBase(kb, matchingMethods, []);
      const chunkDecision = decideNextSymbolicStep({
        kb: chunkOnlyKb,
        workingMemory,
        inferenceState,
        goal,
        history,
        dataReturned,
        nowMs: observedAtMs,
        allowLasting,
        environment
      });

      if (chunkDecision.status === "act" && chunkDecision.proofTree.winner !== undefined) {
        const winningChunk = kb.rulesById.get(chunkDecision.proofTree.winner.ruleId);
        const nextCursor: ActiveChunkCursor | undefined =
          winningChunk?.kind === "method"
            ? { chunk: winningChunk, cursorIndex: 1 }
            : undefined;
        return {
          decision: chunkDecision,
          rulesEvaluated,
          usedChunkPath: true,
          chunkRuleId: chunkDecision.proofTree.winner.ruleId,
          ...(nextCursor !== undefined ? { nextCursor } : {})
        };
      }
    }
  }

  const remainingMethods = kb.methodRules.filter(
    (rule) => rule.enabled !== false && !triedMethodIds.has(rule.id)
  );
  const remainingTransitions = kb.transitionRules.filter(
    (rule) => rule.enabled !== false && !triedTransitionIds.has(rule.id)
  );
  rulesEvaluated += remainingMethods.length + remainingTransitions.length;

  const fallbackKb = scopeKnowledgeBase(kb, remainingMethods, remainingTransitions);
  const fallbackDecision = decideNextSymbolicStep({
    kb: fallbackKb,
    workingMemory,
    inferenceState,
    goal,
    history,
    dataReturned,
    nowMs: observedAtMs,
    allowLasting,
    environment
  });

  return {
    decision: fallbackDecision,
    rulesEvaluated,
    usedChunkPath: false,
    ...(activeCursor !== undefined ? { nextCursor: activeCursor } : {})
  };
}

/**
 * Executes a closed-loop deterministic symbolic session with Soar-style chunk-first
 * hierarchical dispatch: matching `MethodRule` chunks fire directly before falling back
 * to the primitive `TransitionRule` pool, reporting exact per-step rule evaluation counts.
 */
export function runChunkedSymbolicLoop(
  input: ChunkedSymbolicLoopInput
): ChunkedSymbolicLoopResult {
  const { environment, world, kb, goal } = input;
  const allowLasting = input.allowLasting === true;
  const steps: SymbolicSessionStepTrace[] = [];
  const history: ActionHistoryEntry[] = [];
  const dataReturned: JsonValue[] = [];
  const decisionTimings: number[] = [];
  const stepMetrics: ChunkedSymbolicStepMetrics[] = [];
  const activeChunkIdSet = new Set<string>();

  let previousMemory: WorkingMemoryState | undefined;
  let lastStepData: JsonValue | undefined;
  let activeCursor: ActiveChunkCursor | undefined;
  let totalRulesEvaluated = 0;
  let chunkFiredSteps = 0;
  let fallbackSteps = 0;
  let stepIndex = 0;

  const finalize = (
    status: ChunkedSymbolicLoopResult["status"],
    finalDecision: SymbolicDecision
  ): ChunkedSymbolicLoopResult => ({
    status,
    steps,
    history,
    dataReturned,
    totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
    medianDecisionMs: computeMedian(decisionTimings),
    finalDecision,
    totalRulesEvaluated,
    chunkFiredSteps,
    fallbackSteps,
    stepMetrics,
    activeChunkIds: [...activeChunkIdSet]
  });

  while (true) {
    const view = world.currentView();
    const observedAtMs = stepIndex * 1000;
    const workingMemory = ingestEnvironmentView({
      environment,
      view,
      ...(previousMemory !== undefined ? { previous: previousMemory } : {}),
      lexicon: kb.lexicon,
      groundText: (groundInput) =>
        groundAttributeText({
          nodeId: groundInput.nodeId,
          attribute: groundInput.attribute,
          text: groundInput.text,
          lexicon: groundInput.lexicon ?? kb.lexicon,
          stepIndex: groundInput.stepIndex,
          observedAtMs: groundInput.observedAtMs
        }),
      viewSequence: stepIndex,
      observedAtMs,
      ...(lastStepData !== undefined ? { dataReturned: lastStepData } : {})
    });

    const startMs = performance.now();
    const inferenceState = runStratifiedInference({
      kb,
      workingMemory,
      ...(goal.inputBindings !== undefined ? { inputBindings: goal.inputBindings } : {})
    });
    const dispatched = dispatchSingleChunkedStep({
      input,
      workingMemory,
      inferenceState,
      history,
      dataReturned,
      observedAtMs,
      allowLasting,
      activeCursor
    });
    const decisionMs = performance.now() - startMs;
    decisionTimings.push(decisionMs);

    const { decision } = dispatched;
    activeCursor = dispatched.nextCursor;
    totalRulesEvaluated += dispatched.rulesEvaluated;
    if (dispatched.usedChunkPath) {
      chunkFiredSteps += 1;
      if (dispatched.chunkRuleId !== undefined) {
        activeChunkIdSet.add(dispatched.chunkRuleId);
      }
    } else if (decision.status === "act") {
      fallbackSteps += 1;
    }

    const winner = decision.proofTree.winner;
    stepMetrics.push({
      stepIndex,
      rulesEvaluated: dispatched.rulesEvaluated,
      usedChunkPath: dispatched.usedChunkPath,
      ...(winner !== undefined
        ? { winningRuleId: winner.ruleId, winningRuleKind: winner.ruleKind }
        : {}),
      ...(dispatched.chunkRuleId !== undefined ? { chunkRuleId: dispatched.chunkRuleId } : {})
    });

    if (decision.status === "achieved" || decision.status === "refuted") {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return finalize(decision.status, decision);
    }

    if (decision.status === "knowledge_gap") {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return finalize(
        decision.cycleDetected === true ? "cycle_stopped" : "knowledge_gap",
        decision
      );
    }

    const chosen = decision.action;
    if (chosen === undefined) {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return finalize("knowledge_gap", decision);
    }

    if (chosen.requiresPermission && !allowLasting) {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return finalize("permission_required", decision);
    }

    const callParams: JsonObject = { ...chosen.params };
    if (chosen.targetNodeId !== undefined) {
      const resolvedRef = workingMemory.resolveRef(chosen.targetNodeId);
      if (resolvedRef === undefined) {
        steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
        return finalize("knowledge_gap", decision);
      }
      callParams.target = resolvedRef;
    }

    const executionResult = invokeWorld(world, chosen.action, callParams);
    steps.push({
      stepIndex,
      workingMemory,
      inferenceState,
      decision,
      decisionMs,
      executionResult
    });

    const activeGoalId = decision.proofTree.goalId ?? goal.id ?? goal.kind;
    history.push({
      stepIndex,
      stateSignature: workingMemory.stateSignature,
      goalId: activeGoalId,
      actionKey: chosen.actionKey,
      action: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      ...(executionResult.data !== undefined ? { dataReturned: executionResult.data } : {})
    });

    if (executionResult.data !== undefined) {
      dataReturned.push(executionResult.data);
      lastStepData = executionResult.data;
    } else {
      lastStepData = undefined;
    }

    if (!executionResult.ok) {
      return finalize("knowledge_gap", decision);
    }

    previousMemory = workingMemory;
    stepIndex += 1;
  }
}
