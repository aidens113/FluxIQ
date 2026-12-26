import type {
  ConnectionRule,
  ExtractDataGoalSpec,
  ExtractionSort,
  FactAtom,
  GoalSpec,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import {
  buildUnificationContext,
  evaluateConditionClauses,
  type Bindings,
  type InferenceState,
  type UnificationContext
} from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import {
  isActionCycle,
  resolveActionSpec,
  resolveEffectiveSafety
} from "./action-spec.ts";
import {
  compareFieldValues,
  normalizeFieldKey,
  type FieldAliasIndex
} from "./constraints.ts";
import { resolveRecordFieldValue } from "./extraction-field-match.ts";
import type { ActionHistoryEntry } from "./types.ts";

const SORT_ACTION_NAMES: ReadonlySet<string> = new Set([
  "sort",
  "sort_results",
  "apply_sort",
  "select_sort"
]);

const SORT_PARAM_KEYS: ReadonlySet<string> = new Set([
  "sortOption",
  "sort_option",
  "sortOrder",
  "sort_order"
]);

function matchesAtomPredAndArgs(
  atom: FactAtom,
  predicate: string,
  expectedArgs?: readonly (string | undefined)[]
): boolean {
  if (atom.predicate !== predicate) return false;
  if (expectedArgs === undefined) return true;
  for (let idx = 0; idx < expectedArgs.length; idx += 1) {
    const expected = expectedArgs[idx];
    if (expected === undefined) continue;
    const arg = atom.args[idx];
    if (arg?.kind !== "literal" || typeof arg.value !== "string") return false;
    if (normalizeFieldKey(arg.value) !== normalizeFieldKey(expected)) return false;
  }
  return true;
}

function hasTrueAtom(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  predicate: string,
  expectedArgs: readonly string[]
): boolean {
  const derived = inferenceState.derivedFactsByPredicate.get(predicate) ?? [];
  for (const fact of derived) {
    if (fact.truth === "true" && matchesAtomPredAndArgs(fact, predicate, expectedArgs)) {
      return true;
    }
  }
  const observed = workingMemory.observationsByPredicate.get(predicate) ?? [];
  for (const obs of observed) {
    if (obs.truth === "true" && matchesAtomPredAndArgs(obs, predicate, expectedArgs)) {
      return true;
    }
  }
  return false;
}

/** Returns true when `view_state("sorted_results")` or `sort_applied(field, direction)` already holds. */
export function hasEnvironmentSortSatisfied(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  sortConfig: ExtractionSort
): boolean {
  if (hasTrueAtom(inferenceState, workingMemory, "view_state", ["sorted_results"])) {
    return true;
  }
  return hasTrueAtom(inferenceState, workingMemory, "sort_applied", [
    sortConfig.field,
    sortConfig.direction
  ]);
}

function isSortTargetNode(workingMemory: WorkingMemoryState, targetNodeId: string | undefined): boolean {
  if (targetNodeId === undefined) return false;
  for (const obs of workingMemory.observationsByNodeId.get(targetNodeId) ?? []) {
    if (obs.predicate !== "phrase_concept" || obs.truth !== "true") continue;
    const concept = obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined;
    const polarity = obs.args[2]?.kind === "literal" ? obs.args[2].value : undefined;
    if (concept === "sort_control" && polarity !== "negative") {
      return true;
    }
  }
  return false;
}

function isSortAtom(atom: FactAtom): boolean {
  return (
    matchesAtomPredAndArgs(atom, "sort_applied") ||
    matchesAtomPredAndArgs(atom, "view_state", ["sorted_results"])
  );
}

function ruleDeclaresSortIntent(rule: TransitionRule | MethodRule, kb: CompiledKnowledgeBase): boolean {
  if (rule.kind === "method") {
    if (isSortAtom(rule.goal)) return true;
    const firstAction = rule.steps.find((step) => step.kind === "action")?.action;
    if (firstAction === undefined) return false;
    const lower = firstAction.action.toLowerCase();
    return SORT_ACTION_NAMES.has(lower) || kb.isSubtypeOf(firstAction.action, "sort_control");
  }
  const lower = rule.do.action.toLowerCase();
  if (SORT_ACTION_NAMES.has(lower) || kb.isSubtypeOf(rule.do.action, "sort_control")) return true;
  if (rule.do.params !== undefined) {
    for (const key of Object.keys(rule.do.params)) {
      if (SORT_PARAM_KEYS.has(key)) return true;
    }
  }
  for (const expectation of rule.expect) {
    if (expectation.kind === "fact" && isSortAtom(expectation.atom)) return true;
  }
  return false;
}

function isSortActionAllowedAndFresh(params: {
  readonly rule: ConnectionRule;
  readonly actionSpec: TransitionRule["do"];
  readonly declaredSafety: TransitionRule["safety"];
  readonly bindings: Bindings;
  readonly evalContext: UnificationContext;
  readonly workingMemory: WorkingMemoryState;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly allowLasting: boolean;
  readonly blockLasting: boolean;
  readonly history: readonly ActionHistoryEntry[] | undefined;
  readonly goalId: string;
  readonly suppressedActionKeys: ReadonlySet<string> | undefined;
  readonly sortIntentFromRule: boolean;
  readonly environment?: Environment | undefined;
}): boolean {
  const {
    rule,
    actionSpec,
    declaredSafety,
    bindings,
    evalContext,
    workingMemory,
    inputBindings,
    allowLasting,
    blockLasting,
    history,
    goalId,
    suppressedActionKeys,
    sortIntentFromRule,
    environment
  } = params;
  const effectiveSafety = resolveEffectiveSafety(
    declaredSafety,
    actionSpec.action,
    environment,
    evalContext.kb
  );
  if (blockLasting && effectiveSafety === "lasting") return false;
  const resolved = resolveActionSpec(
    actionSpec,
    bindings,
    inputBindings,
    workingMemory,
    effectiveSafety,
    allowLasting
  );
  if (!resolved.ok) return false;
  const targetNodeId = resolved.resolved.targetNodeId;
  if (!sortIntentFromRule && !isSortTargetNode(workingMemory, targetNodeId)) return false;
  if (suppressedActionKeys !== undefined && suppressedActionKeys.size > 0) {
    const candidateKey = `${workingMemory.stateSignature}::${rule.id}::${targetNodeId ?? ""}`;
    if (
      suppressedActionKeys.has(candidateKey) ||
      suppressedActionKeys.has(resolved.resolved.actionKey)
    ) {
      return false;
    }
  }
  if (
    history !== undefined &&
    isActionCycle(history, workingMemory.stateSignature, goalId, resolved.resolved.actionKey)
  ) {
    return false;
  }
  return true;
}

/**
 * Checks whether the current KB and view expose any applicable, unsuppressed, non-cycling
 * transition or method candidate that performs environment sorting.
 */
export function hasApplicableSortRuleMatch(params: {
  readonly kb: CompiledKnowledgeBase;
  readonly evalContext: UnificationContext;
  readonly workingMemory: WorkingMemoryState;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly allowLasting: boolean;
  readonly blockLasting: boolean;
  readonly history?: readonly ActionHistoryEntry[] | undefined;
  readonly goalId: string;
  readonly suppressedActionKeys?: ReadonlySet<string> | undefined;
  readonly environment?: Environment | undefined;
}): boolean {
  const {
    kb,
    evalContext,
    workingMemory,
    inputBindings,
    allowLasting,
    blockLasting,
    history,
    goalId,
    suppressedActionKeys,
    environment
  } = params;

  for (const rule of kb.methodRules) {
    if (rule.enabled === false) continue;
    if (rule.evidenceGrade === "needs_refinement" || rule.evidenceGrade === "refuted") continue;
    const sortIntent = ruleDeclaresSortIntent(rule, kb);
    if (!sortIntent) continue;
    const evaluation = evaluateConditionClauses(rule.when, evalContext);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) continue;
    const actionStep = rule.steps.find((step) => step.kind === "action");
    if (actionStep === undefined) return true;
    for (const match of evaluation.matches) {
      if (
        isSortActionAllowedAndFresh({
          rule,
          actionSpec: actionStep.action,
          declaredSafety: "read_only",
          bindings: match.bindings,
          evalContext,
          workingMemory,
          inputBindings,
          allowLasting,
          blockLasting,
          history,
          goalId,
          suppressedActionKeys,
          sortIntentFromRule: true,
          environment
        })
      ) {
        return true;
      }
    }
  }

  for (const rule of kb.transitionRules) {
    if (rule.enabled === false) continue;
    if (rule.evidenceGrade === "needs_refinement" || rule.evidenceGrade === "refuted") continue;
    const sortIntent = ruleDeclaresSortIntent(rule, kb);
    const evaluation = evaluateConditionClauses(rule.when, evalContext);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) continue;
    for (const match of evaluation.matches) {
      if (
        isSortActionAllowedAndFresh({
          rule,
          actionSpec: rule.do,
          declaredSafety: rule.safety,
          bindings: match.bindings,
          evalContext,
          workingMemory,
          inputBindings,
          allowLasting,
          blockLasting,
          history,
          goalId,
          suppressedActionKeys,
          sortIntentFromRule: sortIntent,
          environment
        })
      ) {
        return true;
      }
    }
  }

  return false;
}

/** Convenience wrapper checking if an applicable sort rule exists without a prebuilt `UnificationContext`. */
export function hasApplicableSortTransitionForView(params: {
  readonly kb: CompiledKnowledgeBase;
  readonly inferenceState: InferenceState;
  readonly workingMemory: WorkingMemoryState;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly allowLasting?: boolean | undefined;
  readonly blockLasting?: boolean | undefined;
  readonly history?: readonly ActionHistoryEntry[] | undefined;
  readonly goalId: string;
  readonly suppressedActionKeys?: ReadonlySet<string> | undefined;
  readonly environment?: Environment | undefined;
  readonly activeGoalKind?: GoalSpec["kind"] | undefined;
}): boolean {
  const baseContext = buildUnificationContext(
    params.inferenceState,
    params.workingMemory,
    params.inputBindings
  );
  const evalContext =
    params.activeGoalKind !== undefined
      ? {
          ...baseContext,
          extraFacts: [
            ...baseContext.extraFacts,
            {
              id: `goal_context:active_goal_kind:${params.activeGoalKind}`,
              predicate: "active_goal_kind",
              args: [{ kind: "literal" as const, value: params.activeGoalKind }],
              layer: "l3_task" as const,
              evidenceGrade: "observed_fact" as const,
              source: "planner.goal_context"
            }
          ]
        }
      : baseContext;
  return hasApplicableSortRuleMatch({
    kb: params.kb,
    evalContext,
    workingMemory: params.workingMemory,
    inputBindings: params.inputBindings,
    allowLasting: params.allowLasting === true,
    blockLasting: params.blockLasting === true,
    history: params.history,
    goalId: params.goalId,
    suppressedActionKeys: params.suppressedActionKeys,
    environment: params.environment
  });
}

/** Returns true when extraction pagination/batch limits are satisfied or no further batch/list remains. */
export function isExtractPaginationSatisfiedOrExhausted(params: {
  readonly batchLimit: number | undefined;
  readonly effectivePagesRead: number;
  readonly explicitCoverageMore: boolean | undefined;
  readonly hasPendingCoverageMore: boolean;
  readonly hasNextBatchControl: boolean | undefined;
  readonly hasUnreadListOnCurrentView: boolean | undefined;
  readonly wmSummarySatisfied?: boolean | undefined;
  readonly reachedRowLimit?: boolean | undefined;
}): boolean {
  const reachedBatchLimit =
    params.batchLimit !== undefined && params.effectivePagesRead >= params.batchLimit;
  const noMoreBatches =
    params.wmSummarySatisfied === true || params.explicitCoverageMore === false
      ? true
      : !params.hasPendingCoverageMore && params.hasNextBatchControl !== true;
  const viewExhausted =
    params.effectivePagesRead > 0 &&
    params.hasNextBatchControl === false &&
    params.hasUnreadListOnCurrentView === false;
  return (
    reachedBatchLimit ||
    params.reachedRowLimit === true ||
    noMoreBatches ||
    viewExhausted
  );
}

/**
 * Returns true when an `extract_data` goal with `extraction.sort.applyInEnvironment: true`
 * should apply sorting locally over collected rows instead of waiting for an environment sort control.
 */
export function shouldApplyLocalSortFallback(params: {
  readonly goal: ExtractDataGoalSpec;
  readonly hasCollectedRows: boolean;
  readonly paginationSatisfiedOrExhausted: boolean;
  readonly inferenceState: InferenceState;
  readonly workingMemory: WorkingMemoryState;
  readonly hasSortTransitionCandidate: boolean;
  readonly allowLocalSortFallback?: boolean | undefined;
}): boolean {
  const sortConfig = params.goal.extraction?.sort;
  if (sortConfig?.applyInEnvironment !== true) return false;
  if (!params.hasCollectedRows || !params.paginationSatisfiedOrExhausted) return false;
  if (hasEnvironmentSortSatisfied(params.inferenceState, params.workingMemory, sortConfig)) {
    return false;
  }
  return params.allowLocalSortFallback === true || !params.hasSortTransitionCandidate;
}

/** Stably sorts records locally using alias-aware field resolution and typed value comparison. */
export function sortRecordsLocally(
  records: readonly JsonObject[],
  sortConfig: ExtractionSort | undefined,
  aliasIndex?: FieldAliasIndex
): readonly JsonObject[] {
  if (sortConfig === undefined || records.length < 2) return records;
  return records
    .map((record, originalIndex) => ({
      record,
      originalIndex,
      resolved: resolveRecordFieldValue(record, sortConfig.field, aliasIndex)
    }))
    .sort((left, right) => {
      const lp = left.resolved.found && left.resolved.value !== undefined;
      const rp = right.resolved.found && right.resolved.value !== undefined;
      if (!lp && !rp) return left.originalIndex - right.originalIndex;
      if (!lp) return 1;
      if (!rp) return -1;
      const cmp = compareFieldValues(left.resolved.value!, right.resolved.value!);
      return cmp !== 0
        ? sortConfig.direction === "desc"
          ? -cmp
          : cmp
        : left.originalIndex - right.originalIndex;
    })
    .map((entry) => entry.record);
}

/** Stably sorts `for_each` source items locally by their underlying record payload. */
export function sortForEachSourceItemsLocally<T extends { readonly record: JsonObject }>(
  items: readonly T[],
  sortConfig: ExtractionSort | undefined,
  aliasIndex?: FieldAliasIndex
): readonly T[] {
  if (sortConfig === undefined || items.length < 2) return items;
  return items
    .map((item, originalIndex) => ({
      item,
      originalIndex,
      resolved: resolveRecordFieldValue(item.record, sortConfig.field, aliasIndex)
    }))
    .sort((left, right) => {
      const lp = left.resolved.found && left.resolved.value !== undefined;
      const rp = right.resolved.found && right.resolved.value !== undefined;
      if (!lp && !rp) return left.originalIndex - right.originalIndex;
      if (!lp) return 1;
      if (!rp) return -1;
      const cmp = compareFieldValues(left.resolved.value!, right.resolved.value!);
      return cmp !== 0
        ? sortConfig.direction === "desc"
          ? -cmp
          : cmp
        : left.originalIndex - right.originalIndex;
    })
    .map((entry) => entry.item);
}

/** Extracts the active `extract_data` goal from a standalone goal or `activeSubgoal` hint. */
export function resolveExtractGoalForSortFallback(
  goal: GoalSpec,
  activeSubgoal?: GoalSpec
): ExtractDataGoalSpec | undefined {
  if (activeSubgoal?.kind === "extract_data" && activeSubgoal.extraction?.sort?.applyInEnvironment === true) {
    return activeSubgoal;
  }
  if (goal.kind === "extract_data" && goal.extraction?.sort?.applyInEnvironment === true) {
    return goal;
  }
  return undefined;
}
