import { k3And, serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { ActionSafetyLevel, ConditionClause, ContrastiveRunnerUp, ExtractDataGoalSpec, FactAtom, FactTerm, ForEachGoalSpec, GoalSpec, KnowledgeFact, TransitionRule, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { attachInferenceCompleteness, buildUnificationContext, createFactIndex, evaluateConditionClauses, factTermsEqual, runStratifiedInference, substituteAtom, termMatchesValueType, unifyAtomArgs } from "../inference/index.ts";
import type { Bindings, InferenceState, UnificationContext } from "../inference/index.ts";
import { compareCodeUnits, getLayerRank } from "../knowledge-base/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { buildBatchReadContextFacts, collectBatchReadFactKeys, compareScoredCandidates, computeOriginContextKey, evaluateCandidateMatchesForRule, extractForEachSourceItems, hasDataExtractionActionInView, hasNextBatchControlInView, isAtForEachOrigin, isCandidateReturnControl, scoreCandidateForForEachItem } from "./candidate-eval.ts";
import type { ForEachSourceItem, ScoredCandidate } from "./candidate-eval.ts";
import { MAX_SAME_VIEW_LIST_READS, computeViewReadProgress, filterAndRankSymbolicCandidates } from "./candidate-ranking.ts";
import { extractAndShapeRecords } from "./extraction-engine.ts";
import { buildKnowledgeGap } from "./gap-builder.ts";
import { evaluateGoalSatisfaction, resolveActiveStepInputBindings, type GoalEvaluationRunState } from "./goal-check.ts";
import { scoreCandidateRule } from "./scoring.ts";
import type { GoalEvaluationResult, ResolveSymbolicStepInput, SymbolicDecision, SymbolicForEachPhase, SymbolicForEachUpdate, SymbolicSubgoalFrame } from "./types.ts";
import { buildForEachDetailResultEntry } from "./view-summary-record.ts";

/** Candidate projection passed to an optional caller-supplied lookahead ranker (avoids a planner -> knowledge-gap cycle). */
export type SymbolicLookaheadCandidateInput = {
  readonly ruleId: string; readonly ruleKind: ScoredCandidate["ruleKind"]; readonly layer: ScoredCandidate["layer"];
  readonly bindings: Bindings; readonly actionKey: string; readonly baseScore: number;
  readonly targetNodeId?: string; readonly safety: ActionSafetyLevel; readonly params: Readonly<Record<string, JsonValue>>;
};

/** Optional hook returning a permutation of candidate indices to boost multi-step goal-reducing trajectories. */
export type SymbolicLookaheadRanker = (params: {
  readonly candidates: readonly SymbolicLookaheadCandidateInput[]; readonly kb: CompiledKnowledgeBase;
  readonly factIndex: NonNullable<UnificationContext["factIndex"]>; readonly derivedFactsByPredicate: UnificationContext["derivedFactsByPredicate"];
  readonly inputBindings: Readonly<Record<string, JsonValue>>; readonly isAtomComplete?: ((atom: FactAtom) => boolean) | undefined;
  readonly activeGoal: GoalSpec; readonly unsatisfiedGoalClauses: readonly ConditionClause[];
  readonly environment?: ResolveSymbolicStepInput["environment"]; readonly allowLasting: boolean; readonly blockLasting: boolean;
}) => readonly number[] | undefined;

/** Causal goal-alignment metadata computed for one candidate `TransitionRule` without mutating `ScoreBreakdown`. */
export type GoalAlignmentResult = {
  readonly aligned: boolean;
  readonly expectMatchCount: number;
  readonly frameEffectMatchCount: number;
  readonly totalMatchCount: number;
  readonly matchedSources: readonly string[];
};

const EMPTY_GOAL_ALIGNMENT: GoalAlignmentResult = Object.freeze({
  aligned: false, expectMatchCount: 0, frameEffectMatchCount: 0, totalMatchCount: 0, matchedSources: Object.freeze([])
});

function atomsPotentiallyAlign(
  expectedAtom: FactAtom, goalAtom: FactAtom, isSubtypeOf: (child: string, ancestor: string) => boolean
): boolean {
  if (expectedAtom.predicate !== goalAtom.predicate || expectedAtom.args.length !== goalAtom.args.length) return false;
  const expVarMap = new Map<string, FactTerm>();
  const goalVarMap = new Map<string, FactTerm>();
  for (let i = 0; i < expectedAtom.args.length; i += 1) {
    const expArg = expectedAtom.args[i];
    const goalArg = goalAtom.args[i];
    if (expArg === undefined || goalArg === undefined) return false;
    if (expArg.kind === "variable" && goalArg.kind === "variable") {
      if (
        expArg.valueType !== undefined && goalArg.valueType !== undefined &&
        expArg.valueType !== goalArg.valueType &&
        !isSubtypeOf(expArg.valueType, goalArg.valueType) &&
        !isSubtypeOf(goalArg.valueType, expArg.valueType)
      ) return false;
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
      if (fromArg?.kind !== "literal" || typeof fromArg.value !== "string" || toArg?.kind !== "literal" || typeof toArg.value !== "string") continue;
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
  actionName: string, context: UnificationContext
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
      conceptArg?.kind === "literal" && typeof conceptArg.value === "string" &&
      frameArg?.kind === "literal" && typeof frameArg.value === "string" &&
      (actionConcepts.has(conceptArg.value) || actionConcepts.has(conceptArg.value.toLowerCase()))
    ) frameIds.add(frameArg.value);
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
      frameArg?.kind !== "literal" || typeof frameArg.value !== "string" ||
      predArg?.kind !== "literal" || typeof predArg.value !== "string" ||
      !frameIds.has(frameArg.value) || predArg.value.length === 0
    ) continue;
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
  rule: TransitionRule, actionName: string, bindings: Bindings,
  unsatisfiedGoalClauses: readonly ConditionClause[], context: UnificationContext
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
        args: [expectation.target, { kind: "literal", value: expectation.attribute }, expectation.expectedValue ?? { kind: "variable", name: "__expected_attr_value" }]
      };
    } else if (expectation.kind === "context_changed") {
      candidateAtom = {
        predicate: "view_context",
        args: [{ kind: "literal", value: expectation.field }, expectation.expectedValue ?? { kind: "variable", name: "__expected_context_value" }]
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
      if (effect.predicate === goalClause.atom.predicate || context.kb.isSubtypeOf(effect.predicate, goalClause.atom.predicate)) {
        frameMatchedIndices.add(idx);
        matchedSources.add(`action_frame_effect:${effect.frameId}:${effect.predicate}`);
      }
    }
  }
  const combined = new Set<number>([...expectMatchedIndices, ...frameMatchedIndices]);
  if (combined.size === 0) return EMPTY_GOAL_ALIGNMENT;
  return {
    aligned: true, expectMatchCount: expectMatchedIndices.size,
    frameEffectMatchCount: frameMatchedIndices.size, totalMatchCount: combined.size,
    matchedSources: [...matchedSources].sort(compareCodeUnits)
  };
}

function compareCandidatesWithGoalAlignment(
  left: ScoredCandidate, right: ScoredCandidate,
  alignmentByCandidate: ReadonlyMap<ScoredCandidate, GoalAlignmentResult>
): number {
  if (getLayerRank(left.layer) === getLayerRank(right.layer) && left.ruleKind === "transition" && right.ruleKind === "transition") {
    const la = alignmentByCandidate.get(left) ?? EMPTY_GOAL_ALIGNMENT;
    const ra = alignmentByCandidate.get(right) ?? EMPTY_GOAL_ALIGNMENT;
    if (la.totalMatchCount !== ra.totalMatchCount) return ra.totalMatchCount - la.totalMatchCount;
    if (la.expectMatchCount !== ra.expectMatchCount) return ra.expectMatchCount - la.expectMatchCount;
    if (la.frameEffectMatchCount !== ra.frameEffectMatchCount) return ra.frameEffectMatchCount - la.frameEffectMatchCount;
  }
  return compareScoredCandidates(left, right);
}

function mergeActiveGoal<T extends GoalSpec>(parent: GoalSpec, subgoal: T): T;
function mergeActiveGoal(parent: GoalSpec, subgoal: GoalSpec | undefined): GoalSpec;
function mergeActiveGoal(parent: GoalSpec, subgoal: GoalSpec | undefined): GoalSpec {
  if (subgoal === undefined || subgoal === parent) return parent;
  const mergedInputs: Record<string, JsonValue> = { ...(parent.inputBindings ?? {}), ...(subgoal.inputBindings ?? {}) };
  // Only `any_of` alternatives inherit outer constraints/select; never leak outer
  // `extract_data` filters or limits into navigation/search/sort/drill-down subgoals.
  const inherit = parent.kind === "any_of";
  return {
    ...subgoal,
    ...(Object.keys(mergedInputs).length > 0 ? { inputBindings: mergedInputs } : {}),
    ...(inherit && subgoal.constraints === undefined && parent.constraints !== undefined ? { constraints: parent.constraints } : {}),
    ...(inherit && subgoal.select === undefined && parent.select !== undefined ? { select: parent.select } : {})
  };
}

function buildGoalContextFact(activeGoal: GoalSpec): KnowledgeFact {
  return {
    id: `goal_context:active_goal_kind:${activeGoal.kind}`,
    predicate: "active_goal_kind",
    args: [{ kind: "literal", value: activeGoal.kind }],
    layer: "l3_task", evidenceGrade: "observed_fact", source: "planner.goal_context"
  };
}

function compareRunnerUps(left: ContrastiveRunnerUp, right: ContrastiveRunnerUp): number {
  const ls = left.scoreBreakdown?.totalScore ?? Number.NEGATIVE_INFINITY;
  const rs = right.scoreBreakdown?.totalScore ?? Number.NEGATIVE_INFINITY;
  if (ls !== rs) return rs - ls;
  return (
    compareCodeUnits(left.ruleId, right.ruleId) ||
    compareCodeUnits(left.reason, right.reason) ||
    compareCodeUnits(left.detail ?? "", right.detail ?? "")
  );
}

function serializeBindingsSubset(bindings: Bindings): Readonly<Record<string, JsonValue>> {
  const out: Record<string, JsonValue> = {};
  for (const [key, term] of Object.entries(bindings)) {
    if (term.kind === "literal") out[key] = term.value;
    else if (term.kind === "nodeId") out[key] = term.nodeId;
  }
  return out;
}

type ForEachStepPlan = {
  readonly phase: SymbolicForEachPhase;
  readonly update?: SymbolicForEachUpdate;
  readonly targetItem?: ForEachSourceItem;
  readonly activeGoal?: GoalSpec;
  readonly achieved?: GoalEvaluationResult;
};

function bindingsDiffer(
  base: Readonly<Record<string, JsonValue>>, override: Readonly<Record<string, JsonValue>>, exact = false
): boolean {
  if (exact && Object.keys(base).length !== Object.keys(override).length) return true;
  for (const [key, value] of Object.entries(override)) {
    if (!Object.hasOwn(base, key)) return true;
    const baseValue = base[key];
    if (baseValue === value) continue;
    if (baseValue === undefined || serializeCanonicalJson(baseValue) !== serializeCanonicalJson(value)) return true;
  }
  return false;
}

function resolveInferenceStateForBindings(
  baseInference: InferenceState, kb: CompiledKnowledgeBase, workingMemory: WorkingMemoryState,
  mergedInputs: Readonly<Record<string, JsonValue>>, isAtomComplete: ResolveSymbolicStepInput["isAtomComplete"], exact = false
): InferenceState {
  if (!bindingsDiffer(baseInference.inputBindings, mergedInputs, exact)) return baseInference;
  const next = runStratifiedInference({
    kb, workingMemory, extraFacts: baseInference.extraFacts, inputBindings: mergedInputs,
    ...(isAtomComplete !== undefined ? { isAtomComplete } : {})
  });
  return isAtomComplete !== undefined ? attachInferenceCompleteness(next, isAtomComplete) : next;
}

function resolveForEachStepPlan(
  goal: ForEachGoalSpec, input: ResolveSymbolicStepInput, payloads: readonly JsonValue[],
  runState: GoalEvaluationRunState, isAtomComplete: ResolveSymbolicStepInput["isAtomComplete"]
): ForEachStepPlan {
  const tracking = input.trackingState;
  const visited = new Set<string>(tracking?.visitedItemIds ?? runState.visitedItemIds ?? []);
  // Freeze source payloads before drill-down so item detail payloads never pollute sourceItems.
  const sourceEnd = tracking?.sourceDataEndIndex;
  const sourcePayloads = sourceEnd !== undefined ? payloads.slice(0, sourceEnd) : payloads;
  const activeItemId = tracking?.activeItemId;
  const originSig = tracking?.activeItemOriginSignature;
  const originContextKey = tracking?.activeItemOriginContextKey;
  const currentContextKey = computeOriginContextKey(input.workingMemory.context);
  const hasOrigin = originSig !== undefined || originContextKey !== undefined;
  const isAtOrigin = isAtForEachOrigin(input.workingMemory.stateSignature, currentContextKey, originSig, originContextKey);
  const childRunState: GoalEvaluationRunState = { ...runState, latchedStepIndices: undefined, sourceDataEndIndex: undefined, activeItemId: undefined };
  const sourceGoal = mergeActiveGoal(goal, goal.source);
  let sourceItems = extractForEachSourceItems(sourcePayloads, { requiredFields: sourceGoal.fields });
  const limit = goal.limit ?? goal.source.extraction?.rowLimit;
  const hasEnough = limit !== undefined && sourceItems.length >= limit;
  const sourceEval =
    activeItemId === undefined && (sourceItems.length === 0 || (!hasEnough && !(visited.size > 0 && sourceEnd !== undefined)))
      ? evaluateGoalSatisfaction(sourceGoal, input.inferenceState, input.workingMemory, sourcePayloads, childRunState)
      : undefined;
  if (sourceItems.length === 0 && activeItemId === undefined && sourceEval?.truth === "true") {
    const sourceShaped = extractAndShapeRecords({
      goal: sourceGoal, payloads: sourcePayloads, inferenceState: input.inferenceState,
      workingMemory: input.workingMemory, inputBindings: { ...input.inferenceState.inputBindings, ...(sourceGoal.inputBindings ?? {}) }
    });
    if (sourceShaped.usedWorkingMemoryFallback && sourceShaped.rows.length > 0) {
      sourceItems = extractForEachSourceItems(sourceShaped.rows);
    }
  }
  const targetItems = limit !== undefined ? sourceItems.slice(0, limit) : sourceItems;
  const evalVerify = (verify: readonly ConditionClause[] | undefined, bindings: Readonly<Record<string, JsonValue>> | undefined): TruthValue =>
    verify === undefined || verify.length === 0
      ? "true"
      : evaluateConditionClauses(verify, buildUnificationContext(input.inferenceState, input.workingMemory, bindings, isAtomComplete)).truth;
  const verifyTruth = evalVerify(goal.verify, goal.inputBindings);

  if (activeItemId !== undefined) {
    const itemPayloads = payloads.slice(tracking?.activeItemDataStartIndex ?? payloads.length);
    const itemGoal = mergeActiveGoal(goal, goal.itemGoal);
    const isAtDetailView =
      hasOrigin && !isAtOrigin && (originSig === undefined || input.workingMemory.stateSignature !== originSig);
    const itemRunState: GoalEvaluationRunState = {
      ...childRunState, batchesRead: undefined, distinctPagesRead: undefined, sameViewListsRead: undefined,
      hasUnreadListOnCurrentView: undefined, isForEachItemGoal: isAtDetailView ? true : undefined
    };
    const shapeItem = (extractGoal: ExtractDataGoalSpec, allowViewSummaryFallback: boolean) =>
      extractAndShapeRecords({
        goal: extractGoal, payloads: itemPayloads, inferenceState: input.inferenceState, workingMemory: input.workingMemory,
        inputBindings: { ...input.inferenceState.inputBindings, ...(extractGoal.inputBindings ?? {}) },
        ...(allowViewSummaryFallback ? { allowViewSummaryFallback: true } : {})
      });
    const itemEval = evaluateGoalSatisfaction(itemGoal, input.inferenceState, input.workingMemory, itemPayloads, itemRunState);
    if (itemEval.truth !== "true") {
      return { phase: "run_item_goal", activeGoal: mergeActiveGoal(itemGoal, itemEval.activeSubgoal) };
    }
    const extractedRows: readonly JsonObject[] =
      itemPayloads.length === 0 && itemGoal.kind === "extract_data"
        ? shapeItem(itemGoal, isAtDetailView).rows
        : [];
    const nextVisited = new Set<string>(visited);
    nextVisited.add(activeItemId);
    const resultEntry = buildForEachDetailResultEntry(activeItemId, itemPayloads, extractedRows);
    const update: SymbolicForEachUpdate = { markVisitedItemId: activeItemId, appendResult: resultEntry, clearActiveItem: true };
    const allVisited = targetItems.length > 0 && targetItems.every((item) => nextVisited.has(item.itemId));
    const needsReturn =
      goal.returnToSource !== false && hasOrigin && !isAtOrigin && (!allVisited || goal.returnToSource === true);
    if (allVisited && !needsReturn) {
      return {
        phase: "done", update,
        achieved: { truth: k3And("true", verifyTruth), details: `Completed all ${String(targetItems.length)} for_each item(s).` }
      };
    }
    return { phase: needsReturn ? "return_to_source" : "open_next_item", activeGoal: goal, update };
  }

  if (sourceItems.length === 0 || (sourceEval?.truth === "unknown" && !hasEnough)) {
    if (sourceItems.length === 0 && sourceEval?.truth === "true") {
      return { phase: "done", achieved: { truth: k3And("true", verifyTruth), details: "for_each source completed with 0 items." } };
    }
    return { phase: "extract_source", activeGoal: sourceGoal };
  }

  const nextItem = targetItems.find((item) => !visited.has(item.itemId));
  if (nextItem === undefined) {
    if (goal.returnToSource === true && hasOrigin && !isAtOrigin) {
      return { phase: "return_to_source", activeGoal: goal };
    }
    return { phase: "done", achieved: { truth: k3And("true", verifyTruth), details: `Completed all ${String(targetItems.length)} for_each item(s).` } };
  }
  if (goal.returnToSource !== false && hasOrigin && !isAtOrigin) {
    return { phase: "return_to_source", activeGoal: goal };
  }
  return {
    phase: "open_next_item",
    activeGoal: goal,
    targetItem: nextItem,
    update: {
      activeItemId: nextItem.itemId,
      activeItemOriginSignature: input.workingMemory.stateSignature,
      ...(currentContextKey !== undefined ? { activeItemOriginContextKey: currentContextKey } : {}),
      activeItemDataStartIndex: payloads.length,
      ...(sourceEnd === undefined ? { sourceDataEndIndex: payloads.length } : {})
    }
  };
}

function findActiveForEachTarget(
  goal: GoalSpec, inf: InferenceState, wm: WorkingMemoryState, payloads: readonly JsonValue[],
  runState: GoalEvaluationRunState, kb: CompiledKnowledgeBase, isAtomComplete: ResolveSymbolicStepInput["isAtomComplete"]
): { readonly target: ForEachGoalSpec; readonly topStepIndex?: number } | undefined {
  if (goal.kind === "for_each") return { target: goal };
  const childState: GoalEvaluationRunState = { ...runState, latchedStepIndices: undefined };
  const branches = goal.kind === "sequence" ? goal.steps : goal.kind === "any_of" ? goal.alternatives : [];
  const latched = goal.kind === "sequence" && goal.latchCompleted !== false ? runState.latchedStepIndices : undefined;
  for (let idx = 0; idx < branches.length; idx += 1) {
    const branch = branches[idx];
    if (branch === undefined || latched?.has(idx) === true) continue;
    const merged = mergeActiveGoal(goal, branch);
    const bInf = merged.inputBindings !== undefined ? resolveInferenceStateForBindings(inf, kb, wm, merged.inputBindings, isAtomComplete) : inf;
    const truth = evaluateGoalSatisfaction(merged, bInf, wm, payloads, childState).truth;
    if (truth === "unknown") {
      const found = findActiveForEachTarget(merged, bInf, wm, payloads, childState, kb, isAtomComplete);
      return found !== undefined ? (goal.kind === "sequence" ? (branch.kind === "for_each" ? { target: found.target, topStepIndex: idx } : { target: found.target }) : found) : undefined;
    }
    if (goal.kind === "sequence" && truth === "false") return undefined;
  }
  return undefined;
}

/**
 * Computes the next deterministic symbolic decision for a working-memory snapshot and goal.
 * Pure and snapshot-replayable: identical inputs always produce bit-for-bit identical output.
 */
export function decideNextSymbolicStep(input: ResolveSymbolicStepInput, lookaheadRanker?: SymbolicLookaheadRanker): SymbolicDecision {
  const kb = input.slice?.kb ?? input.kb;
  if (kb === undefined) throw new Error("planner.resolve.missing_knowledge_base");
  const isAtomComplete = input.isAtomComplete ?? input.slice?.isAtomComplete;
  const { workingMemory, goal } = input;
  const inferenceState = isAtomComplete !== undefined ? attachInferenceCompleteness(input.inferenceState, isAtomComplete) : input.inferenceState;
  const hydratedInput: ResolveSymbolicStepInput = { ...input, inferenceState };
  const decidedAtMs = input.nowMs ?? workingMemory.observedAtMs;
  const proofTreeId = `proof_${String(workingMemory.stepIndex)}_${workingMemory.snapshotId}_${kb.modelDigest.slice(0, 8)}`;

  const payloads: JsonValue[] = [...(input.dataReturned ?? [])];
  if (workingMemory.diffFromPrevious?.dataReturned !== undefined && payloads.length === 0) {
    payloads.push(workingMemory.diffFromPrevious.dataReturned);
  }

  const readCollectionKeys = collectBatchReadFactKeys(inferenceState, workingMemory, input.trackingState);
  const batchReadStateKeys = input.trackingState?.batchReadStateKeys;
  const viewReadProgress = computeViewReadProgress({ history: input.history, trackingState: input.trackingState, readCollectionKeys, workingMemory, inferenceState, environment: input.environment, kb });
  const hasNextBatchControl = input.runState?.hasNextBatchControl ?? hasNextBatchControlInView(workingMemory, inferenceState);
  const hasDataExtractionAction = input.runState?.hasDataExtractionAction ?? hasDataExtractionActionInView(workingMemory, inferenceState, input.environment);
  const batchesRead = input.runState?.batchesRead ?? input.trackingState?.batchesRead ?? 0;
  const visitedItemIds = input.runState?.visitedItemIds ?? input.trackingState?.visitedItemIds;
  const forEachResults = input.runState?.forEachResults ?? input.trackingState?.forEachResults;
  const latchedStepIndices = new Set<number>(
    goal.kind === "sequence" && goal.latchCompleted === false ? [] : (input.runState?.latchedStepIndices ?? input.trackingState?.latchedStepIndices ?? [])
  );
  const baseRunState: GoalEvaluationRunState = {
    batchesRead, hasNextBatchControl, hasDataExtractionAction,
    distinctPagesRead: viewReadProgress.distinctPagesRead, sameViewListsRead: viewReadProgress.sameViewListsRead,
    hasUnreadListOnCurrentView: viewReadProgress.hasUnreadListOnCurrentView, maxSameViewListReads: MAX_SAME_VIEW_LIST_READS,
    ...(visitedItemIds !== undefined ? { visitedItemIds } : {}), ...(forEachResults !== undefined ? { forEachResults } : {}),
    ...(input.trackingState?.sourceDataEndIndex !== undefined ? { sourceDataEndIndex: input.trackingState.sourceDataEndIndex } : {}),
    ...(input.trackingState?.activeItemId !== undefined ? { activeItemId: input.trackingState.activeItemId } : {})
  };

  // Latch contiguous newly completed prefix steps for `sequence` (default latchCompleted !== false).
  if (goal.kind === "sequence" && goal.latchCompleted !== false) {
    for (let idx = 0; idx < goal.steps.length; idx += 1) {
      if (latchedStepIndices.has(idx)) continue;
      const step = goal.steps[idx];
      if (step === undefined) break;
      const mergedStep = mergeActiveGoal(goal, step);
      const stepInference = mergedStep.inputBindings !== undefined
        ? resolveInferenceStateForBindings(inferenceState, kb, workingMemory, mergedStep.inputBindings, isAtomComplete)
        : inferenceState;
      const stepEval = evaluateGoalSatisfaction(mergedStep, stepInference, workingMemory, payloads, baseRunState);
      if (stepEval.truth === "true") latchedStepIndices.add(idx);
      else break;
    }
  }

  const effectiveRunState: GoalEvaluationRunState = {
    ...baseRunState, ...(latchedStepIndices.size > 0 ? { latchedStepIndices } : {})
  };
  let goalEvaluation = evaluateGoalSatisfaction(goal, inferenceState, workingMemory, payloads, effectiveRunState);
  const forEachMatch = goalEvaluation.truth === "unknown"
    ? findActiveForEachTarget(goal, inferenceState, workingMemory, payloads, effectiveRunState, kb, isAtomComplete)
    : undefined;
  const forEachTarget = forEachMatch?.target;
  let forEachPlan: ForEachStepPlan | undefined;
  if (forEachTarget !== undefined && goalEvaluation.truth === "unknown") {
    forEachPlan = resolveForEachStepPlan(forEachTarget, hydratedInput, payloads, effectiveRunState, isAtomComplete);
    if (forEachPlan.achieved !== undefined) {
      if (goal.kind === "for_each" || (goal.kind === "any_of" && forEachPlan.achieved.truth === "true")) goalEvaluation = forEachPlan.achieved;
      else if (goal.kind === "sequence" && forEachPlan.achieved.truth === "true" && forEachMatch?.topStepIndex !== undefined) {
        latchedStepIndices.add(forEachMatch.topStepIndex);
        goalEvaluation = evaluateGoalSatisfaction(goal, inferenceState, workingMemory, payloads, { ...baseRunState, latchedStepIndices });
      }
    }
  }

  if (goalEvaluation.truth === "true" || goalEvaluation.truth === "false") {
    const goalId = goal.id ?? goal.kind;
    const derivation =
      goal.kind === "achieve_facts"
        ? evaluateConditionClauses(goal.facts, buildUnificationContext(inferenceState, workingMemory, goal.inputBindings, isAtomComplete)).matches[0]?.derivationSteps ?? []
        : [];
    return {
      status: goalEvaluation.truth === "true" ? "achieved" : "refuted",
      goalEvaluation, latchedStepIndices,
      ...(forEachPlan?.phase !== undefined ? { forEachAction: forEachPlan.phase } : {}),
      ...(forEachPlan?.update !== undefined ? { forEachUpdate: forEachPlan.update } : {}),
      proofTree: { id: proofTreeId, snapshotId: workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: workingMemory.stepIndex, decidedAtMs, goalId, derivation: [...derivation], runnerUps: [] }
    };
  }

  const activeGoal = forEachPlan?.activeGoal ?? mergeActiveGoal(goal, goalEvaluation.activeSubgoal);
  const goalId = activeGoal.id ?? goal.id ?? activeGoal.kind;
  const forEachExtraInputs: Readonly<Record<string, JsonValue>> =
    forEachPlan?.phase === "open_next_item" && forEachPlan.targetItem !== undefined
      ? {
          targetQuery: forEachPlan.targetItem.label ?? forEachPlan.targetItem.itemId,
          ...(forEachPlan.targetItem.ref !== undefined ? { targetRef: forEachPlan.targetItem.ref } : {}),
          ...(forEachPlan.targetItem.address !== undefined ? { targetAddress: forEachPlan.targetItem.address } : {})
        }
      : forEachPlan?.phase === "return_to_source"
        ? { returnToList: true }
        : {};
  const { mergedInputs, exactMatch } = resolveActiveStepInputBindings(
    goal, activeGoal, latchedStepIndices, inferenceState.inputBindings, forEachExtraInputs
  );
  const activeInferenceState = resolveInferenceStateForBindings(inferenceState, kb, workingMemory, mergedInputs, isAtomComplete, exactMatch);
  const activeInput: ResolveSymbolicStepInput =
    activeInferenceState === inferenceState ? hydratedInput : { ...hydratedInput, inferenceState: activeInferenceState };
  const baseContext = buildUnificationContext(activeInferenceState, workingMemory, mergedInputs, isAtomComplete);
  const batchFacts = buildBatchReadContextFacts(workingMemory.stateSignature, readCollectionKeys, batchReadStateKeys);
  const evalExtraFacts = [...baseContext.extraFacts, buildGoalContextFact(activeGoal), ...batchFacts];
  const evalFactIndex = createFactIndex(baseContext.kb, baseContext.workingMemory, evalExtraFacts, baseContext.derivedFactsByPredicate);
  const evalContext: UnificationContext = {
    ...baseContext,
    extraFacts: evalExtraFacts,
    factIndex: evalFactIndex
  };

  const runnerUps: ContrastiveRunnerUp[] = [];
  const validCandidates: ScoredCandidate[] = [];
  const subgoalStackByCandidate = new WeakMap<ScoredCandidate, readonly SymbolicSubgoalFrame[]>();
  const alignmentByCandidate = new Map<ScoredCandidate, GoalAlignmentResult>();
  let sawCycle = false;

  const targetGoalAtoms: FactAtom[] =
    activeGoal.kind === "achieve_facts"
      ? activeGoal.facts.map((clause) => clause.atom)
      : activeGoal.kind === "extract_data" && activeGoal.fromPattern !== undefined
        ? [activeGoal.fromPattern]
        : [];
  const unsatisfiedGoalClauses: ConditionClause[] =
    activeGoal.kind === "achieve_facts"
      ? activeGoal.facts.filter((clause) => evaluateConditionClauses([clause], evalContext).truth !== "true")
      : [];

  if (activeGoal.kind === "extract_data" && activeGoal.extraction?.sort?.applyInEnvironment === true) {
    const sortAtom: FactAtom = {
      predicate: "sort_applied",
      args: [{ kind: "literal", value: activeGoal.extraction.sort.field }, { kind: "literal", value: activeGoal.extraction.sort.direction }]
    };
    if (evaluateConditionClauses([{ atom: sortAtom }], evalContext).truth !== "true") {
      targetGoalAtoms.push(sortAtom);
      unsatisfiedGoalClauses.push({ atom: sortAtom });
    }
  }

  const expandMethodSubgoals = (
    atoms: readonly FactAtom[], depth: number, visitedKeys: ReadonlySet<string>, stack: readonly SymbolicSubgoalFrame[]
  ): void => {
    for (const rule of kb.methodRules) {
      if (rule.enabled === false) continue;
      let initialBindings: Bindings | undefined;
      for (const targetAtom of atoms) {
        if (rule.goal.predicate !== targetAtom.predicate) continue;
        const unified = unifyAtomArgs(rule.goal.args, targetAtom.args, {}, kb.isSubtypeOf);
        if (unified !== undefined) {
          initialBindings = unified;
          break;
        }
      }
      if (initialBindings === undefined) continue;
      if (rule.evidenceGrade === "needs_refinement" || rule.evidenceGrade === "refuted") {
        runnerUps.push({
          ruleId: rule.id, ruleKind: "method", layer: rule.layer, evidenceGrade: rule.evidenceGrade,
          reason: rule.evidenceGrade === "needs_refinement" ? "needs_refinement" : "precondition_false",
          scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
          detail: rule.evidenceGrade === "needs_refinement" ? "MethodRule requires refinement before execution." : "MethodRule evidence grade is refuted."
        });
        continue;
      }
      const evaluation = evaluateConditionClauses(rule.when, evalContext, initialBindings);
      if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
        runnerUps.push({
          ruleId: rule.id, ruleKind: "method", layer: rule.layer, evidenceGrade: rule.evidenceGrade,
          reason: evaluation.truth === "false" ? "precondition_false" : "precondition_unknown",
          scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
          ...(evaluation.failedConditions.length > 0 ? { failedConditions: [...evaluation.failedConditions] } : {})
        });
        continue;
      }
      const primaryBindings = evaluation.matches[0]?.bindings ?? initialBindings;
      for (const step of rule.steps) {
        if (step.kind === "subgoal") {
          const subAtom = substituteAtom(step.goal, primaryBindings);
          if (evaluateConditionClauses([{ atom: subAtom }], evalContext).truth === "true") continue;
          const subKey = serializeCanonicalJson(subAtom);
          if (visitedKeys.has(subKey)) {
            sawCycle = true;
            runnerUps.push({
              ruleId: rule.id, ruleKind: "method", layer: rule.layer, evidenceGrade: rule.evidenceGrade,
              reason: "cycle_detected", scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
              detail: `Subgoal cycle detected on "${subAtom.predicate}".`
            });
            break;
          }
          const nextVisited = new Set<string>(visitedKeys);
          nextVisited.add(subKey);
          const nextStack: readonly SymbolicSubgoalFrame[] = [
            ...stack, { ruleId: rule.id, goal: subAtom, depth: depth + 1, bindings: serializeBindingsSubset(primaryBindings) }
          ];
          unsatisfiedGoalClauses.push({ atom: subAtom });
          expandMethodSubgoals([subAtom], depth + 1, nextVisited, nextStack);
          break;
        }
        const actionDef = input.environment?.actions[step.action.action];
        const stepSafety: ActionSafetyLevel = actionDef?.lasting !== undefined ? "lasting" : actionDef?.returns === "data" ? "read_only" : "reversible";
        const beforeLen = validCandidates.length;
        const outcome = evaluateCandidateMatchesForRule({
          rule, ruleKind: "method", actionSpec: step.action, declaredSafety: stepSafety, matches: evaluation.matches,
          activeGoal: depth > 0 ? { id: goalId, kind: "achieve_facts", facts: [{ atom: atoms[0] ?? rule.goal }] } : activeGoal,
          goalId, inputBindings: mergedInputs, input: activeInput, decidedAtMs, runnerUps, validCandidates,
          skipCycleCheck: forEachPlan?.phase === "return_to_source", readCollectionKeys, batchReadFactKeys: readCollectionKeys
        });
        for (let idx = beforeLen; idx < validCandidates.length; idx += 1) {
          const cand = validCandidates[idx];
          if (cand !== undefined && stack.length > 0) subgoalStackByCandidate.set(cand, stack);
        }
        if (outcome.sawCycle) sawCycle = true;
        break;
      }
    }
  };

  if (targetGoalAtoms.length > 0) {
    expandMethodSubgoals(targetGoalAtoms, 0, new Set(targetGoalAtoms.map((a) => serializeCanonicalJson(a))), []);
  }

  for (const rule of kb.transitionRules) {
    if (rule.enabled === false) continue;
    if (rule.evidenceGrade === "needs_refinement" || rule.evidenceGrade === "refuted") {
      runnerUps.push({
        ruleId: rule.id, ruleKind: "transition", layer: rule.layer, evidenceGrade: rule.evidenceGrade,
        reason: rule.evidenceGrade === "needs_refinement" ? "needs_refinement" : "precondition_false",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        detail: rule.evidenceGrade === "needs_refinement" ? "TransitionRule requires refinement before execution." : "TransitionRule evidence grade is refuted."
      });
      continue;
    }
    const evaluation = evaluateConditionClauses(rule.when, evalContext);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) {
      runnerUps.push({
        ruleId: rule.id, ruleKind: "transition", layer: rule.layer, evidenceGrade: rule.evidenceGrade,
        reason: evaluation.truth === "false" ? "precondition_false" : "precondition_unknown",
        scoreBreakdown: scoreCandidateRule(rule, { nowMs: decidedAtMs, tieBreakerId: rule.id }),
        ...(evaluation.failedConditions.length > 0 ? { failedConditions: [...evaluation.failedConditions] } : {})
      });
      continue;
    }
    const beforeLen = validCandidates.length;
    const outcome = evaluateCandidateMatchesForRule({
      rule, ruleKind: "transition", actionSpec: rule.do, declaredSafety: rule.safety, matches: evaluation.matches,
      activeGoal, goalId, inputBindings: mergedInputs, input: activeInput, decidedAtMs, runnerUps, validCandidates,
      skipCycleCheck: forEachPlan?.phase === "return_to_source", readCollectionKeys, batchReadFactKeys: readCollectionKeys
    });
    if (unsatisfiedGoalClauses.length > 0 && validCandidates.length > beforeLen) {
      for (let idx = beforeLen; idx < validCandidates.length; idx += 1) {
        const cand = validCandidates[idx];
        if (cand !== undefined) {
          alignmentByCandidate.set(cand, evaluateRuleGoalAlignment(rule, cand.action.action, cand.bindings, unsatisfiedGoalClauses, evalContext));
        }
      }
    }
    if (outcome.sawCycle) sawCycle = true;
  }

  let rankedCandidates = validCandidates;
  if (forEachPlan?.phase === "return_to_source") {
    rankedCandidates = validCandidates.filter((cand) => isCandidateReturnControl(cand, workingMemory));
  } else if (forEachPlan?.phase === "open_next_item" && forEachPlan.targetItem !== undefined) {
    const targetItem = forEachPlan.targetItem;
    const matched = validCandidates
      .map((cand) => ({ cand, itemScore: scoreCandidateForForEachItem(cand, targetItem, workingMemory) }))
      .filter((entry) => entry.itemScore > 0);
    if (matched.length > 0) {
      matched.sort((l, r) => r.itemScore - l.itemScore || compareScoredCandidates(l.cand, r.cand));
      rankedCandidates = matched.map((entry) => entry.cand);
    }
  }

  const alreadyReadThisView = batchReadStateKeys?.has(workingMemory.stateSignature) === true || batchFacts.length > 0;
  rankedCandidates = filterAndRankSymbolicCandidates({
    candidates: rankedCandidates, activeGoal, forEachTarget, forEachPhase: forEachPlan?.phase,
    hasTargetItem: forEachPlan?.targetItem !== undefined, payloads,
    sourceDataEndIndex: input.trackingState?.sourceDataEndIndex,
    inferenceState: activeInferenceState, workingMemory, kb, environment: input.environment,
    viewReadProgress, alreadyReadThisView, inputBindings: mergedInputs, runnerUps,
    getAlignmentCount: (cand) => alignmentByCandidate.get(cand)?.totalMatchCount ?? 0,
    fallbackCompare: (left, right) => compareCandidatesWithGoalAlignment(left, right, alignmentByCandidate)
  });

  const order = lookaheadRanker !== undefined && rankedCandidates.length >= 2
    ? lookaheadRanker({
        candidates: rankedCandidates.map((cand) => ({ ruleId: cand.ruleId, ruleKind: cand.ruleKind, layer: cand.layer, bindings: cand.bindings, actionKey: cand.action.actionKey, baseScore: cand.scoreBreakdown.totalScore, ...(cand.action.targetNodeId !== undefined ? { targetNodeId: cand.action.targetNodeId } : {}), safety: cand.action.safety, params: cand.action.params })),
        kb, factIndex: evalFactIndex, derivedFactsByPredicate: evalContext.derivedFactsByPredicate, inputBindings: mergedInputs,
        ...(isAtomComplete !== undefined ? { isAtomComplete } : {}), activeGoal, unsatisfiedGoalClauses,
        ...(input.environment !== undefined ? { environment: input.environment } : {}),
        allowLasting: input.allowLasting === true, blockLasting: input.blockLasting === true
      })
    : undefined;
  if (order !== undefined && order.length === rankedCandidates.length && new Set(order).size === rankedCandidates.length) {
    const reordered = order.map((idx) => rankedCandidates[idx]).filter((cand): cand is ScoredCandidate => cand !== undefined);
    if (reordered.length === rankedCandidates.length) rankedCandidates = reordered;
  }

  const winner = rankedCandidates[0];
  if (winner === undefined) {
    runnerUps.sort(compareRunnerUps);
    return {
      status: "knowledge_gap", goalEvaluation, ...(sawCycle ? { cycleDetected: true } : {}), latchedStepIndices,
      ...(forEachPlan?.phase !== undefined ? { forEachAction: forEachPlan.phase } : {}),
      ...(forEachPlan?.update?.clearActiveItem === true ? { forEachUpdate: forEachPlan.update } : {}),
      proofTree: { id: proofTreeId, snapshotId: workingMemory.snapshotId, modelDigest: kb.modelDigest, stepIndex: workingMemory.stepIndex, decidedAtMs, goalId, derivation: [], runnerUps },
      gap: buildKnowledgeGap({ workingMemory, activeGoal, runnerUps, sawCycle, proofTreeId, decidedAtMs, environment: input.environment })
    };
  }

  const winnerAlign = alignmentByCandidate.get(winner) ?? EMPTY_GOAL_ALIGNMENT;
  for (const candidate of validCandidates) {
    if (candidate === winner) continue;
    const candidateAlign = alignmentByCandidate.get(candidate) ?? EMPTY_GOAL_ALIGNMENT;
    const alignedOutrank =
      getLayerRank(winner.layer) === getLayerRank(candidate.layer) &&
      winner.ruleKind === "transition" && candidate.ruleKind === "transition" &&
      (winnerAlign.totalMatchCount !== candidateAlign.totalMatchCount ||
        winnerAlign.expectMatchCount !== candidateAlign.expectMatchCount ||
        winnerAlign.frameEffectMatchCount !== candidateAlign.frameEffectMatchCount);
    const detail = alignedOutrank
      ? `Outranked by goal-aligned "${winner.ruleId}" (aligned=${String(winnerAlign.totalMatchCount)} [${winnerAlign.matchedSources.join(", ")}] vs ${String(candidateAlign.totalMatchCount)}; score=${String(winner.scoreBreakdown.totalScore)} vs ${String(candidate.scoreBreakdown.totalScore)}).`
      : `Outranked by "${winner.ruleId}" (${String(winner.scoreBreakdown.totalScore)} vs ${String(candidate.scoreBreakdown.totalScore)}).`;
    runnerUps.push({ ruleId: candidate.ruleId, ruleKind: candidate.ruleKind, layer: candidate.layer, evidenceGrade: candidate.evidenceGrade, reason: "outranked", scoreBreakdown: candidate.scoreBreakdown, detail });
  }
  runnerUps.sort(compareRunnerUps);

  const winningStack = subgoalStackByCandidate.get(winner);
  return {
    status: "act", goalEvaluation, action: winner.action, requiresPermission: winner.action.requiresPermission,
    latchedStepIndices,
    ...(winningStack !== undefined ? { subgoalStack: winningStack } : {}),
    ...(forEachPlan?.phase !== undefined ? { forEachAction: forEachPlan.phase } : {}),
    ...(forEachPlan?.update !== undefined ? { forEachUpdate: forEachPlan.update } : {}),
    proofTree: {
      id: proofTreeId, snapshotId: workingMemory.snapshotId, modelDigest: kb.modelDigest,
      stepIndex: workingMemory.stepIndex, decidedAtMs, goalId,
      winner: { ruleId: winner.ruleId, ruleKind: winner.ruleKind, layer: winner.layer, evidenceGrade: winner.evidenceGrade, bindings: { ...winner.bindings }, scoreBreakdown: winner.scoreBreakdown, action: winner.actionSpec },
      scoreBreakdown: winner.scoreBreakdown, derivation: [winner.derivationStep], runnerUps
    }
  };
}
