import type { ConceptLexiconEntry, FactAtom, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeSecretNames,
  environmentViewWithoutSecrets,
  isAttributeExposedToReasoner
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  analyzeText,
  groundAttributeText,
  matchLexicon
} from "../grounding/index.ts";
import type { LexiconMatchContext } from "../grounding/index.ts";
import { runStratifiedInference } from "../inference/index.ts";
import type {
  CompiledKnowledgeBase,
  SnapshotKnowledgeSlice,
  ViewNodeTextInput
} from "../knowledge-base/index.ts";
import {
  createWorkingMemoryGroundingCache,
  ingestEnvironmentView,
  mintDeterministicNodeId
} from "../working-memory/index.ts";
import type { WorkingMemoryGroundingCache, WorkingMemoryState } from "../working-memory/index.ts";
import { advanceSymbolicTrackingState } from "./candidate-eval.ts";
import { decideNextSymbolicStep } from "./resolve.ts";
import type {
  ActionHistoryEntry,
  SymbolicBenchmarkLoopInput,
  SymbolicBenchmarkLoopResult,
  SymbolicDecision,
  SymbolicRunTrackingState,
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
  finalDecision: SymbolicDecision,
  trackingState: SymbolicRunTrackingState
): SymbolicBenchmarkLoopResult {
  return {
    status,
    steps,
    history,
    dataReturned,
    totalDecisionMs: decisionTimings.reduce((acc, value) => acc + value, 0),
    medianDecisionMs: computeMedian(decisionTimings),
    finalDecision,
    trackingState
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
  readonly groundingCache: WorkingMemoryGroundingCache;
  previousMemory: WorkingMemoryState | undefined;
  pendingView: EnvironmentView | undefined;
  lastStepData: JsonValue | undefined;
  trackingState: SymbolicRunTrackingState;
  stepIndex: number;
};

type NodeWsdSignals = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly role?: string;
  readonly offeredActions: readonly string[];
  readonly ownConcepts: readonly string[];
  readonly ownTokens: readonly string[];
};

/** Per-node context signals used for deterministic WSD disambiguation across `session.ts` and `driver.ts`. */
export type NodeWsdBaseContext = {
  readonly role?: string;
  readonly offeredActions: readonly string[];
  readonly coOccurringConcepts: readonly string[];
};

const ROOT_PARENT_KEY = "";
const MAX_WSD_CO_OCCURRING_ITEMS = 32;
const CODE_UNIT_BEFORE = -1;
const CODE_UNIT_AFTER = 1;
const CODE_UNIT_EQUAL = 0;

function compareText(left: string, right: string): number {
  if (left < right) return CODE_UNIT_BEFORE;
  if (left > right) return CODE_UNIT_AFTER;
  return CODE_UNIT_EQUAL;
}

function collectNodeActions(
  environment: Environment,
  node: EnvironmentNode,
  shownActions: readonly string[]
): readonly string[] {
  const unique = new Set<string>(shownActions);
  for (const action of node.actions ?? []) {
    if (Object.hasOwn(environment.actions, action)) {
      unique.add(action);
    }
  }
  return [...unique].sort(compareText);
}

function collectNodeWsdSignals(
  environment: Environment,
  view: EnvironmentView,
  lexicon: readonly ConceptLexiconEntry[]
): {
  readonly signalsById: ReadonlyMap<string, NodeWsdSignals>;
  readonly contextTokens: readonly string[];
} {
  const cleanView = environmentViewWithoutSecrets(view);
  const shownActions: string[] = [];
  for (const [actionName, decl] of Object.entries(environment.actions)) {
    if (decl.offeredOn === "shown") shownActions.push(actionName);
  }
  shownActions.sort(compareText);

  const baseCounts = new Map<string, number>();
  const usedIds = new Set<string>();
  const signalsById = new Map<string, NodeWsdSignals>();
  const conceptCache = new Map<string, readonly string[]>();

  const getPass1Concepts = (text: string): readonly string[] => {
    if (lexicon.length === 0) return [];
    const cached = conceptCache.get(text);
    if (cached !== undefined) return cached;
    const seenPhrases = new Set<string>();
    const concepts: string[] = [];
    for (const match of matchLexicon(text, lexicon)) {
      if (seenPhrases.has(match.matchedPhrase)) continue;
      seenPhrases.add(match.matchedPhrase);
      concepts.push(match.concept);
    }
    conceptCache.set(text, concepts);
    return concepts;
  };

  const walk = (nodes: readonly EnvironmentNode[], parentId: string | undefined): void => {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      const nodeId = mintDeterministicNodeId(environment, node, baseCounts, usedIds);
      const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
      const offeredActions = collectNodeActions(environment, node, shownActions);
      let roleValue: string | undefined;
      let kindValue: string | undefined;
      const ownConcepts = new Set<string>();
      const ownTokens = new Set<string>();

      for (const attr of Object.keys(node.attributes).sort(compareText)) {
        if (isSecret?.(attr)) continue;
        const decl = environment.attributes[attr];
        if (decl === undefined || !isAttributeExposedToReasoner(decl)) continue;
        const rawValue = node.attributes[attr];
        const values = typeof rawValue === "string"
          ? [rawValue]
          : Array.isArray(rawValue)
            ? rawValue.filter((entry): entry is string => typeof entry === "string")
            : [];
        if (values.length === 0) continue;

        if (attr === "role" && typeof rawValue === "string" && rawValue.length > 0) {
          roleValue = rawValue;
        } else if (attr === "kind" && typeof rawValue === "string" && rawValue.length > 0) {
          kindValue = rawValue;
        }

        for (const text of values) {
          if (text.length === 0) continue;
          const analyzed = analyzeText(text);
          for (const token of analyzed.tokens) {
            if (token.length > 1) ownTokens.add(token);
          }
          for (const lemma of analyzed.lemmas) {
            if (lemma.length > 1) ownTokens.add(lemma);
          }
          for (const concept of getPass1Concepts(text)) {
            ownConcepts.add(concept);
          }
        }
      }

      const role = roleValue ?? kindValue;
      signalsById.set(nodeId, {
        nodeId,
        ...(parentId !== undefined ? { parentId } : {}),
        ...(role !== undefined ? { role } : {}),
        offeredActions,
        ownConcepts: [...ownConcepts],
        ownTokens: [...ownTokens]
      });

      if (node.children !== undefined && node.children.length > 0) {
        walk(node.children, nodeId);
      }
    }
  };

  walk(cleanView.nodes, undefined);

  const contextTokens = new Set<string>();
  for (const value of Object.values(cleanView.context ?? {})) {
    if (typeof value !== "string" || value.length === 0) continue;
    const analyzed = analyzeText(value);
    for (const token of analyzed.tokens) {
      if (token.length > 1) contextTokens.add(token);
    }
    for (const concept of getPass1Concepts(value)) {
      contextTokens.add(concept);
    }
  }

  return { signalsById, contextTokens: [...contextTokens] };
}

type SiblingFrequencyBucket = {
  readonly conceptCounts: Map<string, number>;
  readonly tokenCounts: Map<string, number>;
};

function incrementCount(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function appendTopByFrequency(
  counts: ReadonlyMap<string, number>,
  target: Set<string>,
  limit: number
): void {
  if (target.size >= limit || counts.size === 0) return;
  const remaining = limit - target.size;
  const ranked = [...counts.entries()].sort((left, right) => {
    const countDiff = right[1] - left[1];
    return countDiff !== 0 ? countDiff : compareText(left[0], right[0]);
  });
  let added = 0;
  for (const [item] of ranked) {
    if (target.has(item)) continue;
    target.add(item);
    added += 1;
    if (added >= remaining) break;
  }
}

function addBoundedItems(
  items: readonly string[],
  target: Set<string>,
  limit: number
): void {
  if (target.size >= limit) return;
  for (const item of items) {
    if (target.has(item)) continue;
    target.add(item);
    if (target.size >= limit) break;
  }
}

/** Builds per-node WSD disambiguation context shared by `session.ts` and `driver.ts`. */
export function buildNodeWsdContextMap(
  environment: Environment,
  view: EnvironmentView,
  lexicon: readonly ConceptLexiconEntry[]
): ReadonlyMap<string, NodeWsdBaseContext> {
  const { signalsById, contextTokens } = collectNodeWsdSignals(environment, view, lexicon);
  const siblingBuckets = new Map<string, SiblingFrequencyBucket>();

  for (const signals of signalsById.values()) {
    const parentKey = signals.parentId ?? ROOT_PARENT_KEY;
    let bucket = siblingBuckets.get(parentKey);
    if (bucket === undefined) {
      bucket = { conceptCounts: new Map<string, number>(), tokenCounts: new Map<string, number>() };
      siblingBuckets.set(parentKey, bucket);
    }
    for (const concept of signals.ownConcepts) incrementCount(bucket.conceptCounts, concept);
    for (const token of signals.ownTokens) incrementCount(bucket.tokenCounts, token);
  }

  const sharedContextByParent = new Map<string, readonly string[]>();
  const getSharedParentContext = (parentKey: string): readonly string[] => {
    const cached = sharedContextByParent.get(parentKey);
    if (cached !== undefined) return cached;

    const selected = new Set<string>();
    const immediateParent = parentKey !== ROOT_PARENT_KEY ? signalsById.get(parentKey) : undefined;
    if (immediateParent !== undefined) {
      addBoundedItems(immediateParent.ownConcepts, selected, MAX_WSD_CO_OCCURRING_ITEMS);
      addBoundedItems(immediateParent.ownTokens, selected, MAX_WSD_CO_OCCURRING_ITEMS);
    }
    addBoundedItems(contextTokens, selected, MAX_WSD_CO_OCCURRING_ITEMS);

    const siblingBucket = siblingBuckets.get(parentKey);
    if (siblingBucket !== undefined && selected.size < MAX_WSD_CO_OCCURRING_ITEMS) {
      appendTopByFrequency(siblingBucket.conceptCounts, selected, MAX_WSD_CO_OCCURRING_ITEMS);
      appendTopByFrequency(siblingBucket.tokenCounts, selected, MAX_WSD_CO_OCCURRING_ITEMS);
    }

    let ancestorId = immediateParent?.parentId;
    while (ancestorId !== undefined && selected.size < MAX_WSD_CO_OCCURRING_ITEMS) {
      const ancestor = signalsById.get(ancestorId);
      if (ancestor === undefined) break;
      addBoundedItems(ancestor.ownConcepts, selected, MAX_WSD_CO_OCCURRING_ITEMS);
      addBoundedItems(ancestor.ownTokens, selected, MAX_WSD_CO_OCCURRING_ITEMS);
      ancestorId = ancestor.parentId;
    }

    const shared = [...selected].sort(compareText);
    sharedContextByParent.set(parentKey, shared);
    return shared;
  };

  const contexts = new Map<string, NodeWsdBaseContext>();
  for (const [nodeId, signals] of signalsById) {
    const parentKey = signals.parentId ?? ROOT_PARENT_KEY;
    contexts.set(nodeId, {
      ...(signals.role !== undefined ? { role: signals.role } : {}),
      offeredActions: signals.offeredActions,
      coOccurringConcepts: getSharedParentContext(parentKey)
    });
  }

  return contexts;
}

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
  const nodeWsdContexts = buildNodeWsdContextMap(environment, view, stepKb.lexicon);

  const workingMemory = ingestEnvironmentView({
    environment,
    view,
    ...(acc.previousMemory !== undefined ? { previous: acc.previousMemory } : {}),
    lexicon: stepKb.lexicon,
    groundingCache: acc.groundingCache,
    groundText: (groundInput) => {
      const baseContext = nodeWsdContexts.get(groundInput.nodeId);
      const wsdContext: LexiconMatchContext = {
        ...(baseContext?.role !== undefined ? { role: baseContext.role } : {}),
        ...(baseContext !== undefined && baseContext.offeredActions.length > 0
          ? { offeredActions: baseContext.offeredActions }
          : {}),
        coOccurringConcepts: [
          groundInput.attribute,
          ...(baseContext?.coOccurringConcepts ?? [])
        ]
      };
      return groundAttributeText({
        nodeId: groundInput.nodeId,
        attribute: groundInput.attribute,
        text: groundInput.text,
        lexicon: groundInput.lexicon ?? stepKb.lexicon,
        stepIndex: groundInput.stepIndex,
        observedAtMs: groundInput.observedAtMs,
        wsdContext
      });
    },
    viewSequence: stepIndex,
    observedAtMs,
    ...(acc.lastStepData !== undefined ? { dataReturned: acc.lastStepData } : {})
  });

  const startMs = performance.now();
  const inferenceState = runStratifiedInference({
    kb: stepKb,
    workingMemory,
    activeGoalKind: goal.kind,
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
    trackingState: acc.trackingState,
    runState: {
      ...(acc.trackingState.latchedStepIndices !== undefined
        ? { latchedStepIndices: acc.trackingState.latchedStepIndices }
        : {}),
      ...(acc.trackingState.batchesRead !== undefined
        ? { batchesRead: acc.trackingState.batchesRead }
        : {}),
      ...(acc.trackingState.visitedItemIds !== undefined
        ? { visitedItemIds: acc.trackingState.visitedItemIds }
        : {}),
      ...(acc.trackingState.forEachResults !== undefined
        ? { forEachResults: acc.trackingState.forEachResults }
        : {})
    },
    nowMs: observedAtMs,
    allowLasting,
    environment,
    ...(stepIsAtomComplete !== undefined ? { isAtomComplete: stepIsAtomComplete } : {})
  });
  const decisionMs = performance.now() - startMs;
  decisionTimings.push(decisionMs);

  if (decision.status === "achieved" || decision.status === "refuted") {
    acc.trackingState = advanceSymbolicTrackingState({
      previous: acc.trackingState,
      decision,
      executedOk: false,
      actionReturnsData: false,
      beforeStateSignature: workingMemory.stateSignature
    });
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      decision.status,
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
    );
  }

  if (decision.status === "knowledge_gap") {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      decision.cycleDetected === true ? "cycle_stopped" : "knowledge_gap",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
    );
  }

  const chosen = decision.action;
  if (chosen === undefined) {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      "knowledge_gap",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
    );
  }

  if (chosen.requiresPermission && !allowLasting) {
    steps.push({ stepIndex, workingMemory, inferenceState, decision, decisionMs });
    return buildLoopResult(
      "permission_required",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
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
        decision,
        acc.trackingState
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

  const actionDef = Object.hasOwn(environment.actions, chosen.action)
    ? environment.actions[chosen.action]
    : undefined;
  const actionReturnsData = actionDef?.returns === "data";
  let afterStateSignature: string | undefined;
  if (executionResult.ok && actionReturnsData && executionResult.data !== undefined) {
    const afterView = executionResult.view ?? world.currentView();
    acc.pendingView = afterView;
    const nextMemory = ingestEnvironmentView({
      environment,
      view: afterView,
      viewSequence: stepIndex + 1,
      observedAtMs: (stepIndex + 1) * 1000
    });
    afterStateSignature = nextMemory.stateSignature;
  }
  acc.trackingState = advanceSymbolicTrackingState({
    previous: acc.trackingState,
    decision,
    executedOk: executionResult.ok,
    actionReturnsData,
    beforeStateSignature: workingMemory.stateSignature,
    ...(afterStateSignature !== undefined ? { afterStateSignature } : {}),
    ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
    ...(executionResult.data !== undefined ? { dataReturned: executionResult.data } : {})
  });

  const activeGoalId = decision.proofTree.goalId ?? goal.id ?? goal.kind;
  if (decision.forEachAction !== "return_to_source") {
    history.push({
      stepIndex,
      stateSignature: workingMemory.stateSignature,
      goalId: activeGoalId,
      actionKey: chosen.actionKey,
      action: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      ...(executionResult.data !== undefined ? { dataReturned: executionResult.data } : {})
    });
  }

  if (executionResult.data !== undefined) {
    dataReturned.push(executionResult.data);
    acc.lastStepData = executionResult.data;
  } else {
    acc.lastStepData = undefined;
  }

  if (!executionResult.ok) {
    return buildLoopResult(
      "knowledge_gap",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
    );
  }

  acc.previousMemory = workingMemory;
  acc.stepIndex += 1;

  if (acc.maxCycleSafeSteps !== undefined && steps.length >= acc.maxCycleSafeSteps) {
    return buildLoopResult(
      "cycle_stopped",
      steps,
      history,
      dataReturned,
      decisionTimings,
      decision,
      acc.trackingState
    );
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
    groundingCache: createWorkingMemoryGroundingCache(),
    previousMemory: undefined,
    pendingView: undefined,
    lastStepData: undefined,
    trackingState: {},
    stepIndex: 0
  };

  while (true) {
    const view = acc.pendingView ?? acc.world.currentView();
    acc.pendingView = undefined;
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
    groundingCache: createWorkingMemoryGroundingCache(),
    previousMemory: undefined,
    pendingView: undefined,
    lastStepData: undefined,
    trackingState: {},
    stepIndex: 0
  };

  while (true) {
    const view = acc.pendingView ?? acc.world.currentView();
    acc.pendingView = undefined;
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
