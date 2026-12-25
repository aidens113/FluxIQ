import type { FactAtom, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentViewWithoutSecrets,
  isAttributeExposedToReasoner
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { groundAttributeText } from "../grounding/index.ts";
import { runStratifiedInference } from "../inference/index.ts";
import type {
  CompiledKnowledgeBase,
  SnapshotKnowledgeSlice,
  ViewNodeTextInput
} from "../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../working-memory/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { decideNextSymbolicStep } from "./resolve.ts";
import type {
  ActionHistoryEntry,
  SymbolicBenchmarkLoopInput,
  SymbolicBenchmarkLoopResult,
  SymbolicDecision,
  SymbolicSessionStatus,
  SymbolicSessionStepTrace,
  SymbolicSessionWorld,
  SymbolicSliceLoopInput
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

function buildLoopResult(
  status: SymbolicSessionStatus,
  steps: readonly SymbolicSessionStepTrace[],
  history: readonly ActionHistoryEntry[],
  dataReturned: readonly JsonValue[],
  decisionTimings: readonly number[],
  finalDecision: SymbolicDecision
): SymbolicBenchmarkLoopResult {
  return {
    status,
    steps,
    history,
    dataReturned,
    totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
    medianDecisionMs: computeMedian(decisionTimings),
    finalDecision
  };
}

function extractMaterializationInputs(
  environment: Environment,
  view: EnvironmentView
): {
  readonly viewNodeTexts: readonly ViewNodeTextInput[];
  readonly offeredActions: readonly string[];
  readonly viewContextValues: readonly string[];
} {
  const cleanView = environmentViewWithoutSecrets(view);
  const viewNodeTexts: ViewNodeTextInput[] = [];
  const offeredSet = new Set<string>();
  for (const [actionName, decl] of Object.entries(environment.actions)) {
    if (decl.offeredOn === "shown") offeredSet.add(actionName);
  }

  const walk = (nodes: readonly EnvironmentNode[]): void => {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      for (const action of node.actions ?? []) {
        if (Object.hasOwn(environment.actions, action)) offeredSet.add(action);
      }
      for (const [attr, value] of Object.entries(node.attributes)) {
        const decl = environment.attributes[attr];
        if (
          decl !== undefined &&
          isAttributeExposedToReasoner(decl) &&
          typeof value === "string" &&
          value.length > 0
        ) {
          viewNodeTexts.push({ nodeId: node.ref, attribute: attr, text: value });
        }
      }
      if (node.children !== undefined) walk(node.children);
    }
  };

  walk(cleanView.nodes);
  const viewContextValues = Object.values(cleanView.context ?? {}).filter(
    (value): value is string => typeof value === "string" && value.length > 0
  );
  return { viewNodeTexts, offeredActions: [...offeredSet], viewContextValues };
}

type SessionLoopAccumulator = {
  readonly environment: Environment;
  readonly world: SymbolicSessionWorld;
  readonly goal: GoalSpec;
  readonly allowLasting: boolean;
  readonly maxCycleSafeSteps?: number;
  readonly steps: SymbolicSessionStepTrace[];
  readonly history: ActionHistoryEntry[];
  readonly dataReturned: JsonValue[];
  readonly decisionTimings: number[];
  previousMemory: WorkingMemoryState | undefined;
  lastStepData: JsonValue | undefined;
  stepIndex: number;
};

function executeSingleSessionStep(
  acc: SessionLoopAccumulator,
  view: EnvironmentView,
  stepKb: CompiledKnowledgeBase,
  stepSlice: SnapshotKnowledgeSlice | undefined,
  stepIsAtomComplete: ((atom: FactAtom) => boolean) | undefined
): SymbolicBenchmarkLoopResult | undefined {
  const { environment, world, goal, allowLasting, steps, history, dataReturned, decisionTimings } =
    acc;
  const stepIndex = acc.stepIndex;
  const observedAtMs = stepIndex * 1000;

  const workingMemory = ingestEnvironmentView({
    environment,
    view,
    ...(acc.previousMemory !== undefined ? { previous: acc.previousMemory } : {}),
    lexicon: stepKb.lexicon,
    groundText: (groundInput) =>
      groundAttributeText({
        nodeId: groundInput.nodeId,
        attribute: groundInput.attribute,
        text: groundInput.text,
        lexicon: groundInput.lexicon ?? stepKb.lexicon,
        stepIndex: groundInput.stepIndex,
        observedAtMs: groundInput.observedAtMs
      }),
    viewSequence: stepIndex,
    observedAtMs,
    ...(acc.lastStepData !== undefined ? { dataReturned: acc.lastStepData } : {})
  });

  const startMs = performance.now();
  const inferenceState = runStratifiedInference({
    kb: stepKb,
    workingMemory,
    ...(goal.inputBindings !== undefined ? { inputBindings: goal.inputBindings } : {}),
    ...(stepIsAtomComplete !== undefined ? { isAtomComplete: stepIsAtomComplete } : {})
  });
  const decision = decideNextSymbolicStep({
    ...(stepSlice !== undefined ? { slice: stepSlice } : { kb: stepKb }),
    workingMemory,
    inferenceState,
    goal,
    history,
    dataReturned,
    nowMs: observedAtMs,
    allowLasting,
    environment,
    ...(stepIsAtomComplete !== undefined ? { isAtomComplete: stepIsAtomComplete } : {})
  });
  const decisionMs = performance.now() - startMs;
  decisionTimings.push(decisionMs);

  if (decision.status === "achieved" || decision.status === "refuted") {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(decision.status, steps, history, dataReturned, decisionTimings, decision);
  }

  if (decision.status === "knowledge_gap") {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      decision.cycleDetected === true ? "cycle_stopped" : "knowledge_gap",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision
    );
  }

  const chosen = decision.action;
  if (chosen === undefined) {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult("knowledge_gap", steps, history, dataReturned, decisionTimings, decision);
  }

  if (chosen.requiresPermission && !allowLasting) {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      "permission_required",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision
    );
  }

  const callParams: JsonObject = { ...chosen.params };
  if (chosen.targetNodeId !== undefined) {
    const resolvedRef = workingMemory.resolveRef(chosen.targetNodeId);
    if (resolvedRef === undefined) {
      steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
      return buildLoopResult(
        "knowledge_gap",
        steps,
        history,
        dataReturned,
        decisionTimings,
        decision
      );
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
    acc.lastStepData = executionResult.data;
  } else {
    acc.lastStepData = undefined;
  }

  if (!executionResult.ok) {
    return buildLoopResult("knowledge_gap", steps, history, dataReturned, decisionTimings, decision);
  }

  acc.previousMemory = workingMemory;
  acc.stepIndex += 1;

  if (acc.maxCycleSafeSteps !== undefined && steps.length >= acc.maxCycleSafeSteps) {
    return buildLoopResult("cycle_stopped", steps, history, dataReturned, decisionTimings, decision);
  }

  return undefined;
}

/**
 * Executes a closed-loop deterministic symbolic benchmark session:
 * `ingestEnvironmentView` (with `groundAttributeText`) -> `runStratifiedInference`
 * -> `decideNextSymbolicStep` -> `world.perform / world.execute` until terminal status.
 * Accepts either a full `kb`, a frozen `slice` (`SnapshotKnowledgeSlice`), or a per-step `resolveSlice`.
 */
export function runSymbolicBenchmarkLoop(
  input: SymbolicBenchmarkLoopInput
): SymbolicBenchmarkLoopResult {
  const acc: SessionLoopAccumulator = {
    environment: input.environment,
    world: input.world,
    goal: input.goal,
    allowLasting: input.allowLasting === true,
    ...(input.maxCycleSafeSteps !== undefined ? { maxCycleSafeSteps: input.maxCycleSafeSteps } : {}),
    steps: [],
    history: [],
    dataReturned: [],
    decisionTimings: [],
    previousMemory: undefined,
    lastStepData: undefined,
    stepIndex: 0
  };

  while (true) {
    const view = acc.world.currentView();
    const stepSlice = input.resolveSlice?.(view, acc.stepIndex) ?? input.slice;
    const stepKb = stepSlice?.kb ?? input.kb;
    if (stepKb === undefined) {
      throw new Error("planner.session.missing_knowledge_base");
    }
    const stepIsAtomComplete = input.isAtomComplete ?? stepSlice?.isAtomComplete;
    const terminal = executeSingleSessionStep(acc, view, stepKb, stepSlice, stepIsAtomComplete);
    if (terminal !== undefined) {
      return terminal;
    }
  }
}

/**
 * Executes a closed-loop two-phase symbolic session over a live `KBQueryProvider`:
 * Phase 1 materializes a frozen `SnapshotKnowledgeSlice` per view; Phase 2 runs
 * synchronous inference and planning with K3 truncated-slice soundness enforced.
 */
export async function runSymbolicSliceLoop(
  input: SymbolicSliceLoopInput
): Promise<SymbolicBenchmarkLoopResult> {
  const maxAdvisoryFacts = input.budget?.maxAdvisoryFacts ?? 0;
  const maxActivationHops = input.budget?.maxActivationHops ?? 0;
  const maxAdvisorySeeds = input.budget?.maxAdvisorySeeds;
  const budget = {
    maxAdvisoryFacts,
    maxActivationHops,
    ...(maxAdvisorySeeds !== undefined ? { maxAdvisorySeeds } : {})
  };
  const acc: SessionLoopAccumulator = {
    environment: input.environment,
    world: input.world,
    goal: input.goal,
    allowLasting: input.allowLasting === true,
    ...(input.maxCycleSafeSteps !== undefined ? { maxCycleSafeSteps: input.maxCycleSafeSteps } : {}),
    steps: [],
    history: [],
    dataReturned: [],
    decisionTimings: [],
    previousMemory: undefined,
    lastStepData: undefined,
    stepIndex: 0
  };

  while (true) {
    const view = acc.world.currentView();
    const matInputs = extractMaterializationInputs(acc.environment, view);
    const stepSlice = await input.provider.materializeWorkingSet({
      environment: acc.environment,
      viewNodeTexts: matInputs.viewNodeTexts,
      offeredActions: matInputs.offeredActions,
      viewContextValues: matInputs.viewContextValues,
      goal: acc.goal,
      budget
    });
    const stepIsAtomComplete = input.isAtomComplete ?? stepSlice.isAtomComplete;
    const terminal = executeSingleSessionStep(
      acc,
      view,
      stepSlice.kb,
      stepSlice,
      stepIsAtomComplete
    );
    if (terminal !== undefined) {
      return terminal;
    }
  }
}
