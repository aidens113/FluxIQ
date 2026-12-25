import type { FactAtom, GoalSpec } from "@fluxiq/contracts/connections";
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
import type { ConceptLexiconEntry, FactTerm, SymbolicObservation } from "@fluxiq/contracts/connections";
import {
  analyzeText,
  extractCurrencyCodes,
  extractTypedValues,
  matchLexicon
} from "../grounding/index.ts";
import type { LexiconMatchContext } from "../grounding/index.ts";
import { runStratifiedInference } from "../inference/index.ts";
import type {
  CompiledKnowledgeBase,
  SnapshotKnowledgeSlice,
  ViewNodeTextInput
} from "../knowledge-base/index.ts";
import { ingestEnvironmentView, mintDeterministicNodeId } from "../working-memory/index.ts";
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

type NodeWsdSignals = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly role?: string;
  readonly offeredActions: readonly string[];
  readonly ownConcepts: readonly string[];
  readonly ownTokens: readonly string[];
};

type NodeWsdBaseContext = {
  readonly role?: string;
  readonly offeredActions: readonly string[];
  readonly coOccurringConcepts: readonly string[];
};

const ROOT_PARENT_KEY = "";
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

function buildNodeWsdContextMap(
  environment: Environment,
  view: EnvironmentView,
  lexicon: readonly ConceptLexiconEntry[]
): ReadonlyMap<string, NodeWsdBaseContext> {
  const { signalsById, contextTokens } = collectNodeWsdSignals(environment, view, lexicon);
  const siblingBuckets = new Map<string, Set<string>>();

  for (const signals of signalsById.values()) {
    const parentKey = signals.parentId ?? ROOT_PARENT_KEY;
    let bucket = siblingBuckets.get(parentKey);
    if (bucket === undefined) {
      bucket = new Set<string>();
      siblingBuckets.set(parentKey, bucket);
    }
    for (const concept of signals.ownConcepts) bucket.add(concept);
    for (const token of signals.ownTokens) bucket.add(token);
  }

  const contexts = new Map<string, NodeWsdBaseContext>();
  for (const [nodeId, signals] of signalsById) {
    const coOccurring = new Set<string>(contextTokens);
    const parentKey = signals.parentId ?? ROOT_PARENT_KEY;
    for (const item of siblingBuckets.get(parentKey) ?? []) {
      coOccurring.add(item);
    }

    let ancestorId = signals.parentId;
    while (ancestorId !== undefined) {
      const ancestor = signalsById.get(ancestorId);
      if (ancestor === undefined) break;
      for (const concept of ancestor.ownConcepts) coOccurring.add(concept);
      for (const token of ancestor.ownTokens) coOccurring.add(token);
      ancestorId = ancestor.parentId;
    }

    contexts.set(nodeId, {
      ...(signals.role !== undefined ? { role: signals.role } : {}),
      offeredActions: signals.offeredActions,
      coOccurringConcepts: [...coOccurring].sort(compareText)
    });
  }

  return contexts;
}

function makeObsId(
  stepIndex: number,
  nodeId: string,
  attribute: string,
  predicate: string,
  index: number
): string {
  return `obs:${stepIndex}:${nodeId}:${attribute}:${predicate}:${index}`;
}

function nodeIdTerm(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function groundAttributeTextWithWsd(input: {
  readonly nodeId: string;
  readonly attribute: string;
  readonly text: string;
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stepIndex: number;
  readonly observedAtMs: number;
  readonly wsdContext: LexiconMatchContext;
}): SymbolicObservation[] {
  const { nodeId, attribute, text, lexicon, stepIndex, observedAtMs, wsdContext } = input;
  const analyzed = analyzeText(text);
  if (analyzed.tokens.length === 0) return [];

  const observations: SymbolicObservation[] = [];
  const targetNode = nodeIdTerm(nodeId);
  const pushObs = (
    predicate: string,
    index: number,
    args: readonly FactTerm[],
    source: string,
    evidenceGrade: SymbolicObservation["evidenceGrade"] = "observed_fact",
    matchStrength?: number
  ): void => {
    observations.push({
      id: makeObsId(stepIndex, nodeId, attribute, predicate, index),
      predicate,
      args: [targetNode, ...args],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade,
      ...(matchStrength !== undefined ? { matchStrength } : {}),
      source
    });
  };

  pushObs(
    "text_tokens",
    0,
    [literalTerm(attribute), literalTerm(analyzed.normalized), literalTerm(analyzed.lemmas.join(" "))],
    "grounder:normalize"
  );

  const values = extractTypedValues(text, { currencyCodes: extractCurrencyCodes(lexicon) });
  values.currencies.forEach((c, i) => pushObs("parsed_currency", i, [literalTerm(c.amount), literalTerm(c.currency)], "grounder:values"));
  values.ratings.forEach((r, i) => pushObs("parsed_rating", i, [literalTerm(r.value), literalTerm(r.scale)], "grounder:values"));
  values.percents.forEach((p, i) => pushObs("parsed_percent", i, [literalTerm(p.value)], "grounder:values"));
  values.counts.forEach((c, i) => pushObs("parsed_count", i, [literalTerm(c.value), literalTerm(c.unit)], "grounder:values"));
  values.dates.forEach((d, i) => pushObs("parsed_date", i, [literalTerm(d.isoDate)], "grounder:values"));
  values.dateTimes.forEach((dt, i) => pushObs("parsed_datetime", i, [literalTerm(dt.isoDateTime)], "grounder:values"));
  values.fileExtensions.forEach((f, i) => pushObs("parsed_file_extension", i, [literalTerm(f.extension)], "grounder:values"));

  matchLexicon(text, lexicon, wsdContext).forEach((match, index) => {
    pushObs(
      "phrase_concept",
      index,
      [literalTerm(match.concept), literalTerm(match.polarity)],
      `grounder:lexicon:${match.entryId}`,
      "linguistic_hypothesis",
      match.strength
    );
    if (match.concept.startsWith("country_")) {
      pushObs("parsed_country", index, [literalTerm(match.concept)], `grounder:country:${match.entryId}`);
    } else if (match.concept.startsWith("region_")) {
      pushObs("parsed_region", index, [literalTerm(match.concept)], `grounder:region:${match.entryId}`);
    }
  });

  return observations;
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
      return groundAttributeTextWithWsd({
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
