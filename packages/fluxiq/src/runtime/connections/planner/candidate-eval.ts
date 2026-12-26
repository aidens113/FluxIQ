import type {
  ActionSafetyLevel,
  ContrastiveRunnerUp,
  DerivationStep,
  EvidenceGrade,
  GoalSpec,
  KnowledgeFact,
  KnowledgeLayer,
  MethodRule,
  ProofRuleKind,
  ScoreBreakdown,
  TransitionActionSpec,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { sortBindings } from "../inference/index.ts";
import type { Bindings, ClauseBindingMatch, InferenceState } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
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
import { applySourceHintScoreAdjustment, scoreCandidateRule } from "./scoring.ts";
import type {
  ResolvedSymbolicAction,
  ResolveSymbolicStepInput,
  SymbolicDecision,
  SymbolicRunTrackingState
} from "./types.ts";

export {
  extractForEachSourceItems,
  scoreCandidateForForEachItem
} from "./for-each-items.ts";
export type { ForEachCandidateLike, ForEachSourceItem } from "./for-each-items.ts";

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
  readonly skipCycleCheck?: boolean;
  readonly readCollectionKeys?: ReadonlySet<string>;
  readonly batchReadFactKeys?: ReadonlySet<string>;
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
    validCandidates,
    skipCycleCheck = false,
    readCollectionKeys,
    batchReadFactKeys
  } = params;
  const allowLasting = input.allowLasting === true;
  const blockLasting = input.blockLasting === true;
  const effectiveSafety = resolveEffectiveSafety(declaredSafety, actionSpec.action, input.environment, input.inferenceState.kb);
  const actionReturnsData = input.environment?.actions[actionSpec.action]?.returns === "data";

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

    // Row-level extraction constraints filter records returned by data-returning actions
    // inside the extraction engine, never the collection container node itself.
    if (!(actionReturnsData && activeGoal.kind === "extract_data")) {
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
    }

    const linguisticMatchStrength = averageStrength(match.matchStrengths);
    const baseScoreBreakdown = scoreCandidateRule(rule, {
      nowMs: decidedAtMs,
      ...(linguisticMatchStrength !== undefined ? { linguisticMatchStrength } : {}),
      tieBreakerId: rule.id
    });
    const sourceHint =
      activeGoal.kind === "extract_data" && actionReturnsData
        ? activeGoal.extraction?.sourceHint
        : undefined;
    const targetNode =
      resolved.resolved.targetNodeId !== undefined
        ? input.workingMemory.nodes.get(resolved.resolved.targetNodeId)
        : undefined;
    const scoreBreakdown =
      sourceHint !== undefined
        ? applySourceHintScoreAdjustment(baseScoreBreakdown, sourceHint, targetNode)
        : baseScoreBreakdown;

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

    const collectionKey = buildBatchReadKey(
      input.workingMemory.stateSignature,
      resolved.resolved.targetNodeId
    );
    if (
      activeGoal.kind === "extract_data" &&
      actionReturnsData &&
      (readCollectionKeys?.has(collectionKey) === true ||
        batchReadFactKeys?.has(collectionKey) === true)
    ) {
      sawCycle = true;
      runnerUps.push({
        ruleId: rule.id,
        ruleKind,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "cycle_detected",
        scoreBreakdown,
        detail: `Batch already read for collection "${resolved.resolved.targetNodeId ?? "view"}" at state "${input.workingMemory.stateSignature}".`
      });
      continue;
    }

    const suppressionKey = buildSuppressedCandidateKey(
      input.workingMemory.stateSignature,
      rule.id,
      resolved.resolved.targetNodeId
    );
    if (
      input.suppressedActionKeys?.has(suppressionKey) === true ||
      input.suppressedActionKeys?.has(resolved.resolved.actionKey) === true
    ) {
      sawCycle = true;
      runnerUps.push({
        ruleId: rule.id,
        ruleKind,
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        reason: "cycle_detected",
        scoreBreakdown,
        detail: `Action "${resolved.resolved.action}" on "${resolved.resolved.targetNodeId ?? "view"}" suppressed in session at state "${input.workingMemory.stateSignature}".`
      });
      continue;
    }

    if (
      !skipCycleCheck &&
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

const RETURN_ACTION_NAMES = new Set<string>([
  "back",
  "go_back",
  "navigate_back",
  "previous_view",
  "return_back"
]);

/** Canonical key suppressing one `(stateSignature, ruleId, targetNodeId)` choice in a session. */
export function buildSuppressedCandidateKey(
  stateSignature: string,
  ruleId: string,
  targetNodeId: string | undefined
): string {
  return `${stateSignature}::${ruleId}::${targetNodeId ?? ""}`;
}

/** Canonical key tracking whether a collection node was already read on a given state signature. */
export function buildBatchReadKey(stateSignature: string, targetNodeId: string | undefined): string {
  return `${stateSignature}::${targetNodeId ?? "view"}`;
}

/** Collects `batch_read(collectionKey, stateSig)` keys already present in WM, inference, or tracking state. */
export function collectBatchReadFactKeys(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  trackingState: SymbolicRunTrackingState | undefined
): ReadonlySet<string> {
  const keys = new Set<string>(trackingState?.readCollectionKeys ?? []);
  const inspectFacts = (
    facts: readonly {
      readonly args: readonly { readonly kind: string; readonly nodeId?: string | undefined; readonly value?: JsonValue | undefined }[];
      readonly truth?: string | undefined;
    }[]
  ): void => {
    for (const fact of facts) {
      if (fact.truth !== undefined && fact.truth !== "true") continue;
      if (fact.args.length < 2) continue;
      const collectionArg = fact.args[0];
      const stateArg = fact.args[1];
      if (stateArg?.kind !== "literal" || typeof stateArg.value !== "string") continue;
      const collectionId =
        collectionArg?.kind === "nodeId"
          ? collectionArg.nodeId
          : collectionArg?.kind === "literal" && typeof collectionArg.value === "string"
            ? collectionArg.value
            : undefined;
      if (collectionId !== undefined) {
        keys.add(buildBatchReadKey(stateArg.value, collectionId === "view" ? undefined : collectionId));
      }
    }
  };
  inspectFacts(inferenceState.derivedFactsByPredicate.get("batch_read") ?? []);
  inspectFacts(inferenceState.extraFacts.filter((fact) => fact.predicate === "batch_read"));
  inspectFacts(workingMemory.observationsByPredicate.get("batch_read") ?? []);
  return keys;
}

/** Synthesizes `batch_read(collectionKey, stateSig)` facts for the active view signature. */
export function buildBatchReadContextFacts(
  stateSignature: string,
  readCollectionKeys: ReadonlySet<string>,
  batchReadStateKeys: ReadonlySet<string> | undefined
): KnowledgeFact[] {
  const facts: KnowledgeFact[] = [];
  const prefix = `${stateSignature}::`;
  for (const key of readCollectionKeys) {
    if (!key.startsWith(prefix)) continue;
    const collectionId = key.slice(prefix.length);
    facts.push({
      id: `planner:batch_read:${collectionId}:${stateSignature}`,
      predicate: "batch_read",
      args: [
        collectionId === "view" || collectionId.length === 0
          ? { kind: "literal", value: "view" }
          : { kind: "nodeId", nodeId: collectionId },
        { kind: "literal", value: stateSignature }
      ],
      layer: "l3_task",
      evidenceGrade: "observed_fact",
      source: "planner.batch_tracker"
    });
  }
  if (batchReadStateKeys?.has(stateSignature) === true && facts.length === 0) {
    facts.push({
      id: `planner:batch_read:current:${stateSignature}`,
      predicate: "batch_read",
      args: [
        { kind: "literal", value: "current" },
        { kind: "literal", value: stateSignature }
      ],
      layer: "l3_task",
      evidenceGrade: "observed_fact",
      source: "planner.batch_tracker"
    });
  }
  return facts;
}

/** Returns true when a node grounds the given `phrase_concept` with non-negative polarity. */
export function isNodeGroundedWithConcept(
  workingMemory: WorkingMemoryState,
  nodeId: string | undefined,
  conceptName: string
): boolean {
  if (nodeId === undefined) return false;
  const observations = workingMemory.observationsByNodeId.get(nodeId) ?? [];
  let matchedPositive = false;
  for (const obs of observations) {
    if (obs.predicate !== "phrase_concept" || obs.truth !== "true") continue;
    const conceptArg = obs.args[1];
    if (conceptArg?.kind !== "literal" || conceptArg.value !== conceptName) continue;
    const polarityArg = obs.args[2];
    if (polarityArg?.kind === "literal" && polarityArg.value === "negative") {
      return false;
    }
    matchedPositive = true;
  }
  return matchedPositive;
}

/** Detects whether the current view exposes an enabled, available `next_batch` control or action. */
export function hasNextBatchControlInView(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState
): boolean {
  const unavailableNodes = new Set<string>();
  for (const fact of inferenceState.derivedFactsByPredicate.get("control_unavailable") ?? []) {
    if (fact.truth !== "true") continue;
    const arg = fact.args[0];
    if (arg?.kind === "nodeId") unavailableNodes.add(arg.nodeId);
  }
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.disabled === true || node.attributes.hidden === true) continue;
    if (unavailableNodes.has(node.nodeId)) continue;
    if (node.actions.length === 0) continue;
    if (
      isNodeGroundedWithConcept(workingMemory, node.nodeId, "next_batch") ||
      node.actions.some((act) => inferenceState.kb.isSubtypeOf(act, "next_batch"))
    ) {
      return true;
    }
  }
  return false;
}

/** Detects whether the current view exposes an enabled, available data-returning extraction action. */
export function hasDataExtractionActionInView(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState,
  environment: ResolveSymbolicStepInput["environment"]
): boolean {
  if (environment === undefined) return false;
  const unavailableNodes = new Set<string>();
  for (const fact of inferenceState.derivedFactsByPredicate.get("control_unavailable") ?? []) {
    if (fact.truth !== "true") continue;
    const arg = fact.args[0];
    if (arg?.kind === "nodeId") unavailableNodes.add(arg.nodeId);
  }
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.disabled === true || node.attributes.hidden === true) continue;
    if (unavailableNodes.has(node.nodeId)) continue;
    for (const act of node.actions) {
      if (environment.actions[act]?.returns === "data") return true;
    }
  }
  return false;
}

function isJsonRecord(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Counts flattened extracted records across raw row arrays and `{ rows }` payloads. */
export function countExtractedRows(payloads: readonly JsonValue[] | undefined): number {
  if (payloads === undefined || payloads.length === 0) return 0;
  let count = 0;
  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      for (const entry of payload) {
        if (isJsonRecord(entry)) count += 1;
      }
      continue;
    }
    if (!isJsonRecord(payload)) continue;
    if (Array.isArray(payload.rows)) {
      for (const row of payload.rows) {
        if (isJsonRecord(row)) count += 1;
      }
    } else {
      count += 1;
    }
  }
  return count;
}

/** Returns true when a candidate triggers a return/previous-batch transition. */
export function isCandidateReturnControl(
  candidate: ScoredCandidate,
  workingMemory: WorkingMemoryState
): boolean {
  if (RETURN_ACTION_NAMES.has(candidate.action.action)) return true;
  if (
    candidate.derivationStep.children?.some(
      (child) =>
        child.atom.predicate === "input_binding" &&
        child.truth === "true" &&
        child.atom.args[0]?.kind === "literal" &&
        child.atom.args[0].value === "returnToList" &&
        child.atom.args[1]?.kind === "literal" &&
        child.atom.args[1].value === true
    ) === true
  ) {
    return true;
  }
  return isNodeGroundedWithConcept(workingMemory, candidate.action.targetNodeId, "previous_batch");
}

/**
 * Computes a canonical, domain-neutral identity key for a view's `context` map so
 * drill-down return detection survives minor snapshot signature drift on the origin view.
 */
export function computeOriginContextKey(
  context: Readonly<Record<string, string>>
): string | undefined {
  const keys = Object.keys(context).sort(compareCodeUnits);
  if (keys.length === 0) return undefined;
  const entries: [string, string][] = [];
  for (const key of keys) {
    const raw = context[key];
    if (raw === undefined) continue;
    const trimmed = raw.trim();
    const markerIndex = trimmed.indexOf("#");
    const normalized =
      markerIndex > 0 && (trimmed.includes("://") || trimmed.startsWith("/"))
        ? trimmed.slice(0, markerIndex)
        : trimmed;
    entries.push([key, normalized]);
  }
  return entries.length > 0 ? JSON.stringify(entries) : undefined;
}

/**
 * Returns true when the current snapshot matches the recorded drill-down origin either by
 * exact `stateSignature` or by canonical `context` identity key.
 */
export function isAtForEachOrigin(
  currentStateSignature: string,
  currentContextKey: string | undefined,
  originStateSignature: string | undefined,
  originContextKey: string | undefined
): boolean {
  if (originStateSignature !== undefined && currentStateSignature === originStateSignature) {
    return true;
  }
  return (
    originContextKey !== undefined &&
    currentContextKey !== undefined &&
    currentContextKey === originContextKey
  );
}

/**
 * Advances persistent `SymbolicRunTrackingState` deterministically after a step decision
 * and (optional) environment execution result. Shared by `session.ts` and `driver.ts`.
 */
export function advanceSymbolicTrackingState(params: {
  readonly previous: SymbolicRunTrackingState;
  readonly decision: SymbolicDecision;
  readonly executedOk: boolean;
  readonly actionReturnsData: boolean;
  readonly beforeStateSignature: string;
  readonly afterStateSignature?: string;
  readonly targetNodeId?: string;
  readonly dataReturned?: JsonValue;
}): SymbolicRunTrackingState {
  const {
    previous,
    decision,
    executedOk,
    actionReturnsData,
    beforeStateSignature,
    afterStateSignature,
    targetNodeId,
    dataReturned
  } = params;

  const latchedStepIndices = new Set<number>(previous.latchedStepIndices ?? []);
  for (const idx of decision.latchedStepIndices ?? []) {
    latchedStepIndices.add(idx);
  }

  const readCollectionKeys = new Set<string>(previous.readCollectionKeys ?? []);
  const batchReadStateKeys = new Set<string>(previous.batchReadStateKeys ?? []);
  let batchesRead = previous.batchesRead ?? 0;

  if (executedOk && actionReturnsData && dataReturned !== undefined) {
    const key = buildBatchReadKey(beforeStateSignature, targetNodeId);
    const isNewCollectionRead = !readCollectionKeys.has(key);
    readCollectionKeys.add(key);
    batchReadStateKeys.add(beforeStateSignature);
    if (afterStateSignature !== undefined && afterStateSignature !== beforeStateSignature) {
      readCollectionKeys.add(buildBatchReadKey(afterStateSignature, targetNodeId));
      batchReadStateKeys.add(afterStateSignature);
    }
    if (isNewCollectionRead && decision.forEachAction !== "run_item_goal") {
      batchesRead += 1;
    }
  }

  const visitedItemIds = new Set<string>(previous.visitedItemIds ?? []);
  const forEachResults = [...(previous.forEachResults ?? [])];
  let activeItemId = previous.activeItemId;
  let activeItemOriginSignature = previous.activeItemOriginSignature;
  let activeItemOriginContextKey = previous.activeItemOriginContextKey;
  let activeItemDataStartIndex = previous.activeItemDataStartIndex;
  let sourceDataEndIndex = previous.sourceDataEndIndex;

  const update = decision.forEachUpdate;
  if (update !== undefined) {
    if (update.markVisitedItemId !== undefined) visitedItemIds.add(update.markVisitedItemId);
    if (update.appendResult !== undefined) forEachResults.push(update.appendResult);
    if (update.clearActiveItem === true) {
      activeItemId = undefined;
      activeItemDataStartIndex = undefined;
    }
    if (executedOk && update.activeItemId !== undefined) activeItemId = update.activeItemId;
    if (executedOk && update.activeItemOriginSignature !== undefined) {
      activeItemOriginSignature = update.activeItemOriginSignature;
    }
    if (executedOk && update.activeItemOriginContextKey !== undefined) {
      activeItemOriginContextKey = update.activeItemOriginContextKey;
    }
    if (executedOk && update.activeItemDataStartIndex !== undefined) {
      activeItemDataStartIndex = update.activeItemDataStartIndex;
    }
    if (executedOk && update.sourceDataEndIndex !== undefined && sourceDataEndIndex === undefined) {
      sourceDataEndIndex = update.sourceDataEndIndex;
    }
  }

  return {
    latchedStepIndices,
    batchesRead,
    readCollectionKeys,
    batchReadStateKeys,
    visitedItemIds,
    ...(activeItemId !== undefined ? { activeItemId } : {}),
    ...(activeItemOriginSignature !== undefined ? { activeItemOriginSignature } : {}),
    ...(activeItemOriginContextKey !== undefined ? { activeItemOriginContextKey } : {}),
    ...(activeItemDataStartIndex !== undefined ? { activeItemDataStartIndex } : {}),
    ...(sourceDataEndIndex !== undefined ? { sourceDataEndIndex } : {}),
    forEachResults,
    ...(decision.subgoalStack !== undefined ? { subgoalStack: decision.subgoalStack } : {})
  };
}
