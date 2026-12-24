import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { groundAttributeText } from "../grounding/index.ts";
import { runStratifiedInference } from "../inference/index.ts";
import { ingestEnvironmentView } from "../working-memory/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { decideNextSymbolicStep } from "./resolve.ts";
import type {
  ActionHistoryEntry,
  SymbolicBenchmarkLoopInput,
  SymbolicBenchmarkLoopResult,
  SymbolicSessionStepTrace,
  SymbolicSessionWorld
} from "./types.ts";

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
  throw new Error("planner.session.world_missing_executor");
}

/**
 * Executes a closed-loop deterministic symbolic benchmark session:
 * `ingestEnvironmentView` (with `groundAttributeText`) -> `runStratifiedInference`
 * -> `decideNextSymbolicStep` -> `world.perform / world.execute` until terminal status.
 */
export function runSymbolicBenchmarkLoop(
  input: SymbolicBenchmarkLoopInput
): SymbolicBenchmarkLoopResult {
  const { environment, world, kb, goal } = input;
  const allowLasting = input.allowLasting === true;
  const steps: SymbolicSessionStepTrace[] = [];
  const history: ActionHistoryEntry[] = [];
  const dataReturned: JsonValue[] = [];
  const decisionTimings: number[] = [];

  let previousMemory: WorkingMemoryState | undefined;
  let lastStepData: JsonValue | undefined;
  let stepIndex = 0;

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
    const decision = decideNextSymbolicStep({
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
    const decisionMs = performance.now() - startMs;
    decisionTimings.push(decisionMs);

    if (decision.status === "achieved" || decision.status === "refuted") {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return {
        status: decision.status,
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }

    if (decision.status === "knowledge_gap") {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return {
        status: decision.cycleDetected === true ? "cycle_stopped" : "knowledge_gap",
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }

    const chosen = decision.action;
    if (chosen === undefined) {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return {
        status: "knowledge_gap",
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }

    if (chosen.requiresPermission && !allowLasting) {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return {
        status: "permission_required",
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }

    const callParams: JsonObject = { ...chosen.params };
    if (chosen.targetNodeId !== undefined) {
      const resolvedRef = workingMemory.resolveRef(chosen.targetNodeId);
      if (resolvedRef === undefined) {
        steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
        return {
          status: "knowledge_gap",
          steps,
          history,
          dataReturned,
          totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
          medianDecisionMs: computeMedian(decisionTimings),
          finalDecision: decision
        };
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
      return {
        status: "knowledge_gap",
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }

    previousMemory = workingMemory;
    stepIndex += 1;

    if (input.maxCycleSafeSteps !== undefined && steps.length >= input.maxCycleSafeSteps) {
      return {
        status: "cycle_stopped",
        steps,
        history,
        dataReturned,
        totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
        medianDecisionMs: computeMedian(decisionTimings),
        finalDecision: decision
      };
    }
  }
}
