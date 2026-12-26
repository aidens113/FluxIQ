import type {
  ConnectionRule,
  ExtractDataGoalSpec,
  ExtractionSort,
  FactAtom,
  GoalFilterExpr,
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
  buildFieldAliasIndex,
  compareFieldValues,
  getEquivalentFieldKeys,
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
  atom: { readonly predicate: string; readonly args: readonly FactAtom["args"][number][] },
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

/** Returns true when `view_state("sorted_results")` currently holds in WM or inference. */
export function isSortedResultsViewStateTrue(
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): boolean {
  return hasTrueAtom(inferenceState, workingMemory, "view_state", ["sorted_results"]);
}

/** Returns true when a step is an `achieve_facts` goal requiring solely `view_state("sorted_results")`. */
export function isSortedResultsOnlyGoal(
  step: GoalSpec
): step is Extract<GoalSpec, { readonly kind: "achieve_facts" }> {
  if (step.kind !== "achieve_facts" || step.facts.length === 0) return false;
  if (step.verify !== undefined && step.verify.length > 0) return false;
  return step.facts.every(
    (clause) =>
      (clause.expectedTruth ?? "true") === "true" &&
      clause.atom.predicate === "view_state" &&
      clause.atom.args.length === 1 &&
      clause.atom.args[0]?.kind === "literal" &&
      clause.atom.args[0].value === "sorted_results"
  );
}

/** Finds the first `extract_data` (or `for_each.source`) goal inside `step` declaring `extraction.sort`. */
export function findExtractStepWithSort(
  step: GoalSpec,
  inheritedBindings?: Readonly<Record<string, JsonValue>>
): ExtractDataGoalSpec | undefined {
  const merged =
    inheritedBindings !== undefined || step.inputBindings !== undefined
      ? { ...(inheritedBindings ?? {}), ...(step.inputBindings ?? {}) }
      : undefined;
  const attachBindings = (target: ExtractDataGoalSpec): ExtractDataGoalSpec => {
    if (merged === undefined && target.inputBindings === undefined) return target;
    return { ...target, inputBindings: { ...(merged ?? {}), ...(target.inputBindings ?? {}) } };
  };
  if (step.kind === "extract_data") {
    return step.extraction?.sort !== undefined ? attachBindings(step) : undefined;
  }
  if (step.kind === "for_each") {
    return step.source.extraction?.sort !== undefined ? attachBindings(step.source) : undefined;
  }
  if (step.kind === "sequence") {
    for (const child of step.steps) {
      const found = findExtractStepWithSort(child, merged);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/** Active `sequence` `sorted_results`-only step eligible for graceful local-sort degradation. */
export type DegradableSortedResultsStep = {
  readonly stepIndex: number;
  readonly step: Extract<GoalSpec, { readonly kind: "achieve_facts" }>;
  readonly subsequentSortStepIndex: number;
  readonly subsequentExtractGoal: ExtractDataGoalSpec;
};

/**
 * Identifies the active unlatched step of a `sequence` goal when it requires ONLY
 * `view_state("sorted_results")` and a subsequent `extract_data` or `for_each.source`
 * step declares `extraction.sort`.
 */
export function findDegradableSortedResultsSequenceStep(
  goal: GoalSpec,
  latchedStepIndices: ReadonlySet<number>
): DegradableSortedResultsStep | undefined {
  if (goal.kind !== "sequence" || goal.latchCompleted === false) return undefined;
  for (let idx = 0; idx < goal.steps.length; idx += 1) {
    if (latchedStepIndices.has(idx)) continue;
    const step = goal.steps[idx];
    if (step === undefined || !isSortedResultsOnlyGoal(step)) return undefined;
    for (let nextIdx = idx + 1; nextIdx < goal.steps.length; nextIdx += 1) {
      const nextStep = goal.steps[nextIdx];
      if (nextStep === undefined) continue;
      const extractGoal = findExtractStepWithSort(nextStep, goal.inputBindings);
      if (extractGoal !== undefined) {
        return {
          stepIndex: idx,
          step,
          subsequentSortStepIndex: nextIdx,
          subsequentExtractGoal: extractGoal
        };
      }
    }
    return undefined;
  }
  return undefined;
}

/** Structural coverage projection accepted by `findSatisfiableAbsentOptionalColumns`. */
export type OptionalColumnCoverageInput = {
  readonly missingRequiredFields: readonly string[];
  readonly filteredRows: readonly JsonObject[];
  readonly dedupedRecordCount?: number | undefined;
  readonly fieldCoverage: readonly {
    readonly field: string;
    readonly optional: boolean;
    readonly presentCount: number;
  }[];
};

const PRIMARY_IDENTITY_FIELD_KEYS: ReadonlySet<string> = new Set([
  "title", "name", "headline", "label", "heading", "subject"
]);

const CORE_REQUIRED_VALUE_FIELD_KEYS: ReadonlySet<string> = new Set([
  "price", "points", "score", "comments", "author"
]);

// Known sparse-tolerant metadata fields: allowed when sparse (0 < presentCount < threshold)
// and allowed to bypass unread same-view lists on single-page post-exhaustion completion.
const SPARSE_OPTIONAL_METADATA_FIELD_KEYS: ReadonlySet<string> = new Set(
  "salary salary_range compensation pay pay_range wage wages stipend hourly_rate annual_salary rating ratings stars star_rating reviews review_count review posted_date date_posted post_date date published published_date published_at created created_date created_at updated updated_date updated_at school_district district employer company organization organisation agency hospital university institution department sku part_number model_number upc ean isbn asin brand publisher capacity weight dimensions material color size condition mileage year beds bedrooms baths bathrooms sqft square_feet amenities neighborhood job_type work_mode workplace_type experience_level category url href link permalink".split(" ")
);

function collectFilterExprFieldGroups(expr: GoalFilterExpr, out: (readonly string[])[]): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) collectFilterExprFieldGroups(child, out);
    return;
  }
  if (expr.kind === "not") {
    collectFilterExprFieldGroups(expr.expr, out);
    return;
  }
  out.push(expr.targetFields !== undefined && expr.targetFields.length > 0 ? expr.targetFields : [expr.field]);
}

function collectConstrainedFieldGroups(goal: ExtractDataGoalSpec): readonly (readonly string[])[] {
  const groups: (readonly string[])[] = [];
  for (const constraint of goal.constraints ?? []) {
    groups.push(
      constraint.targetFields !== undefined && constraint.targetFields.length > 0
        ? constraint.targetFields
        : [constraint.field]
    );
  }
  if (goal.filter !== undefined) collectFilterExprFieldGroups(goal.filter, groups);
  if (goal.extraction?.sort?.field !== undefined) groups.push([goal.extraction.sort.field]);
  if (goal.select?.orderBy !== undefined) groups.push([goal.select.orderBy]);
  return groups;
}

function isKnownSparseOptionalMetadataField(field: string): boolean {
  const norm = normalizeFieldKey(field);
  if (norm.length === 0) return false;
  if (SPARSE_OPTIONAL_METADATA_FIELD_KEYS.has(norm)) return true;
  const parts = norm.split("_");
  const last = parts[parts.length - 1] ?? "";
  const lastTwo = parts.length >= 2 ? `${parts[parts.length - 2]}_${last}` : "";
  return (
    SPARSE_OPTIONAL_METADATA_FIELD_KEYS.has(last) ||
    (lastTwo.length > 0 && SPARSE_OPTIONAL_METADATA_FIELD_KEYS.has(lastTwo))
  );
}

/** Returns true when every filter/constraint/sort/orderBy field has at least one populated row in coverage or raw records. */
export function areConstrainedFieldsPopulated(
  goal: ExtractDataGoalSpec,
  shaped: OptionalColumnCoverageInput,
  inferenceState: InferenceState,
  rawRecords?: readonly JsonObject[] | undefined
): boolean {
  const aliasIndex = buildFieldAliasIndex(inferenceState);
  for (const group of collectConstrainedFieldGroups(goal)) {
    const equivSet = new Set<string>();
    for (const f of group) for (const eq of getEquivalentFieldKeys(f, aliasIndex)) equivSet.add(eq);
    const matchingCoverage = shaped.fieldCoverage.filter((entry) =>
      getEquivalentFieldKeys(entry.field, aliasIndex).some((eq) => equivSet.has(eq))
    );
    if (matchingCoverage.length > 0) {
      if (!matchingCoverage.some((entry) => entry.presentCount > 0)) return false;
    } else if (rawRecords !== undefined && rawRecords.length > 0) {
      if (!rawRecords.some((row) => group.some((field) => resolveRecordFieldValue(row, field, aliasIndex).found))) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Determines whether all missing required columns are satisfiable as best-effort secondary metadata:
 * - Primary identity (`title`/`name`/`headline`/`label`/`heading`/`subject`), core values
 *   (`price`/`points`/`score`/`comments`/`author`), filter/constraint/sort/orderBy fields, and
 *   explicit `minFieldCoverage` always stay strictly required.
 * - After exhaustion (`allowUnconstrainedSecondary !== false`), unconstrained secondary columns are
 *   accepted whether absent or sparse (`0 <= presentCount < threshold`) if a primary identity column
 *   is populated. Empty filtered results require `allowEmptyFilterCoverage`, `dedupedRecordCount > 0`,
 *   and populated filter/sort fields across raw rows.
 */
export function findSatisfiableAbsentOptionalColumns(
  goal: ExtractDataGoalSpec,
  shaped: OptionalColumnCoverageInput,
  inferenceState: InferenceState,
  options?: {
    readonly allowUnconstrainedSecondary?: boolean | undefined;
    readonly allowEmptyFilterCoverage?: boolean | undefined;
    readonly rawRecords?: readonly JsonObject[] | undefined;
  }
): readonly string[] | undefined {
  const usingRawEmptyFilterCoverage =
    shaped.filteredRows.length === 0 &&
    options?.allowEmptyFilterCoverage === true &&
    (shaped.dedupedRecordCount ?? 0) > 0;
  if (
    shaped.missingRequiredFields.length === 0 ||
    (shaped.filteredRows.length === 0 && !usingRawEmptyFilterCoverage)
  ) {
    return undefined;
  }
  if (goal.extraction?.minFieldCoverage !== undefined) return undefined;

  const aliasIndex = buildFieldAliasIndex(inferenceState);
  const constrainedKeys = new Set<string>();
  for (const group of collectConstrainedFieldGroups(goal)) {
    for (const rawField of group) {
      for (const equiv of getEquivalentFieldKeys(rawField, aliasIndex)) constrainedKeys.add(equiv);
    }
  }

  const missingSet = new Set(shaped.missingRequiredFields);
  const isStrictlyNamedField = (field: string): boolean => {
    const norm = normalizeFieldKey(field);
    if (PRIMARY_IDENTITY_FIELD_KEYS.has(norm) || CORE_REQUIRED_VALUE_FIELD_KEYS.has(norm)) return true;
    return getEquivalentFieldKeys(field, aliasIndex).some(
      (equiv) => PRIMARY_IDENTITY_FIELD_KEYS.has(equiv) || CORE_REQUIRED_VALUE_FIELD_KEYS.has(equiv)
    );
  };
  if (
    goal.fields.some(
      (field) =>
        missingSet.has(field) &&
        getEquivalentFieldKeys(field, aliasIndex).some((equiv) => PRIMARY_IDENTITY_FIELD_KEYS.has(equiv))
    )
  ) {
    return undefined;
  }
  if (
    !shaped.fieldCoverage.some(
      (entry) =>
        !entry.optional &&
        !missingSet.has(entry.field) &&
        entry.presentCount > 0 &&
        getEquivalentFieldKeys(entry.field, aliasIndex).some((equiv) => PRIMARY_IDENTITY_FIELD_KEYS.has(equiv))
    )
  ) {
    return undefined;
  }

  if (usingRawEmptyFilterCoverage && !areConstrainedFieldsPopulated(goal, shaped, inferenceState, options?.rawRecords)) {
    return undefined;
  }

  const allowUnconstrained = options?.allowUnconstrainedSecondary !== false;
  for (const missingField of shaped.missingRequiredFields) {
    if (isStrictlyNamedField(missingField)) return undefined;
    if (getEquivalentFieldKeys(missingField, aliasIndex).some((key) => constrainedKeys.has(key))) {
      return undefined;
    }
    if (isKnownSparseOptionalMetadataField(missingField)) continue;
    if (!allowUnconstrained) return undefined;
  }
  return shaped.missingRequiredFields;
}

/** Formats absent/sparse optional metadata column summary suffix for achieved extraction details. */
export function formatOptionalColumnNote(
  shaped: OptionalColumnCoverageInput,
  columns: readonly string[]
): string {
  const coverageByField = new Map(shaped.fieldCoverage.map((entry) => [entry.field, entry]));
  const absent = columns.filter((field) => (coverageByField.get(field)?.presentCount ?? 0) === 0);
  const sparse = columns.filter((field) => (coverageByField.get(field)?.presentCount ?? 0) > 0);
  const parts: string[] = [];
  if (absent.length > 0) parts.push(`absent optional column(s): ${absent.join(", ")}`);
  if (sparse.length > 0) parts.push(`sparse optional column(s): ${sparse.join(", ")}`);
  return `; ${parts.join("; ")}`;
}
