import { k3And, k3OrAll } from "@fluxiq/contracts/connections";
import type { ConditionClause, ExtractDataGoalSpec, ForEachGoalSpec, GoalFilterExpr, GoalSpec, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { buildUnificationContext, evaluateConditionClauses } from "../inference/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { MAX_SAME_VIEW_LIST_READS } from "./candidate-ranking.ts";
import { buildFieldAliasIndex, getEquivalentFieldKeys, normalizeFieldKey } from "./constraints.ts";
import { extractAndShapeRecords } from "./extraction-engine.ts";
import { extractForEachSourceItems } from "./for-each-items.ts";
import { evaluateExtractQuality } from "./quality-critic.ts";
import { hasEnvironmentSortSatisfied, isExtractPaginationSatisfiedOrExhausted, shouldApplyLocalSortFallback } from "./sort-fallback.ts";
import type { OutputQualityReport, QualityDefect, QualityDefectKind } from "./quality-critic.ts";
import type { GoalEvaluationResult } from "./types.ts";

export { evaluateExtractQuality };
export type { OutputQualityReport, QualityDefect, QualityDefectKind };

/** Goal evaluation result enriched with optional deterministic `extract_data` quality defects. */
export type EvaluatedGoalResult = GoalEvaluationResult & {
  readonly qualityDefects?: readonly QualityDefect[];
};

/** Optional run-scoped progress state supplied by the planner loop for bounded extraction, latching, and `for_each`. */
export type GoalEvaluationRunState = {
  readonly latchedStepIndices?: ReadonlySet<number> | undefined;
  readonly batchesRead?: number | undefined;
  readonly distinctPagesRead?: number | undefined;
  readonly sameViewListsRead?: number | undefined;
  readonly hasUnreadListOnCurrentView?: boolean | undefined;
  readonly maxSameViewListReads?: number | undefined;
  readonly hasNextBatchControl?: boolean | undefined;
  readonly hasDataExtractionAction?: boolean | undefined;
  readonly hasPendingFilterOrSearchAction?: boolean | undefined;
  readonly visitedItemIds?: ReadonlySet<string> | undefined;
  readonly forEachResults?: readonly JsonObject[] | undefined;
  readonly sourceDataEndIndex?: number | undefined;
  readonly activeItemId?: string | undefined;
  readonly isForEachItemGoal?: boolean | undefined;
  readonly hasSortTransitionCandidate?: boolean | undefined;
  readonly allowLocalSortFallback?: boolean | undefined;
};

function stripSequenceLatches(runState: GoalEvaluationRunState | undefined): GoalEvaluationRunState | undefined {
  if (runState === undefined) return undefined;
  const { latchedStepIndices: _latched, ...rest } = runState;
  return rest;
}

function withInheritedInputs<T extends GoalSpec>(step: T, parentInputs: Readonly<Record<string, JsonValue>> | undefined): T {
  if (parentInputs === undefined) return step;
  if (step.inputBindings === undefined) return { ...step, inputBindings: { ...parentInputs } };
  return { ...step, inputBindings: { ...parentInputs, ...step.inputBindings } };
}

function evaluateVerifyClauses(
  verify: readonly ConditionClause[] | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  inputBindings: Readonly<Record<string, JsonValue>>
): TruthValue {
  if (verify === undefined || verify.length === 0) return "true";
  const context = buildUnificationContext(inferenceState, workingMemory, inputBindings);
  return evaluateConditionClauses(verify, context).truth;
}

const PRIMARY_IDENTITY_FIELD_KEYS: ReadonlySet<string> = new Set([
  "title", "name", "label", "heading", "subject"
]);
const OPTIONAL_METADATA_FIELD_KEYS: ReadonlySet<string> = new Set(
  "salary salary_range compensation pay pay_range wage wages stipend hourly_rate annual_salary rating ratings stars star_rating reviews review_count review posted_date date_posted post_date date published published_date published_at created created_date created_at updated updated_date updated_at school_district district employer company organization organisation agency hospital university institution department sku part_number model_number upc ean isbn asin brand publisher capacity weight dimensions material color size condition mileage year beds bedrooms baths bathrooms sqft square_feet amenities neighborhood job_type work_mode workplace_type experience_level category url href link permalink".split(" ")
);

function collectFilterExprFieldKeys(expr: GoalFilterExpr, out: Set<string>): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) collectFilterExprFieldKeys(child, out);
    return;
  }
  if (expr.kind === "not") {
    collectFilterExprFieldKeys(expr.expr, out);
    return;
  }
  const targets = expr.targetFields !== undefined && expr.targetFields.length > 0 ? expr.targetFields : [expr.field];
  for (const field of targets) out.add(normalizeFieldKey(field));
}

function isOptionalMetadataFieldKey(field: string): boolean {
  const norm = normalizeFieldKey(field);
  if (norm.length === 0) return false;
  if (OPTIONAL_METADATA_FIELD_KEYS.has(norm)) return true;
  const parts = norm.split("_");
  const last = parts[parts.length - 1] ?? "";
  const lastTwo = parts.length >= 2 ? `${parts[parts.length - 2]}_${last}` : "";
  return OPTIONAL_METADATA_FIELD_KEYS.has(last) || (lastTwo.length > 0 && OPTIONAL_METADATA_FIELD_KEYS.has(lastTwo));
}

function findSatisfiableAbsentOptionalColumns(
  goal: ExtractDataGoalSpec,
  shaped: ReturnType<typeof extractAndShapeRecords>,
  inferenceState: InferenceState
): readonly string[] | undefined {
  if (shaped.missingRequiredFields.length === 0 || shaped.filteredRows.length === 0) return undefined;
  if (goal.extraction?.minFieldCoverage !== undefined) return undefined;
  const aliasIndex = buildFieldAliasIndex(inferenceState);
  const constrainedKeys = new Set<string>();
  for (const constraint of goal.constraints ?? []) {
    const targets = constraint.targetFields !== undefined && constraint.targetFields.length > 0 ? constraint.targetFields : [constraint.field];
    for (const field of targets) for (const equiv of getEquivalentFieldKeys(field, aliasIndex)) constrainedKeys.add(equiv);
  }
  if (goal.filter !== undefined) {
    const rawFilterKeys = new Set<string>();
    collectFilterExprFieldKeys(goal.filter, rawFilterKeys);
    for (const key of rawFilterKeys) for (const equiv of getEquivalentFieldKeys(key, aliasIndex)) constrainedKeys.add(equiv);
  }
  const missingSet = new Set(shaped.missingRequiredFields);
  if (goal.fields.some((field) => PRIMARY_IDENTITY_FIELD_KEYS.has(normalizeFieldKey(field)) && missingSet.has(field))) return undefined;
  if (!shaped.fieldCoverage.some((entry) => !entry.optional && !missingSet.has(entry.field) && entry.presentCount > 0)) return undefined;
  for (const missingField of shaped.missingRequiredFields) {
    if (PRIMARY_IDENTITY_FIELD_KEYS.has(normalizeFieldKey(missingField)) || !isOptionalMetadataFieldKey(missingField)) return undefined;
    if (getEquivalentFieldKeys(missingField, aliasIndex).some((key) => constrainedKeys.has(key))) return undefined;
  }
  return shaped.missingRequiredFields;
}

function formatOptionalColumnNote(shaped: ReturnType<typeof extractAndShapeRecords>, columns: readonly string[]): string {
  const coverageByField = new Map(shaped.fieldCoverage.map((entry) => [entry.field, entry]));
  const absent = columns.filter((field) => (coverageByField.get(field)?.presentCount ?? 0) === 0);
  const sparse = columns.filter((field) => (coverageByField.get(field)?.presentCount ?? 0) > 0);
  const parts: string[] = [];
  if (absent.length > 0) parts.push(`absent optional column(s): ${absent.join(", ")}`);
  if (sparse.length > 0) parts.push(`sparse optional column(s): ${sparse.join(", ")}`);
  return `; ${parts.join("; ")}`;
}

function formatAchievedExtractDetails(
  shaped: ReturnType<typeof extractAndShapeRecords>,
  stopReason: string,
  extraSuffix = ""
): string {
  const dedupeNote = shaped.dedupedRemoved > 0 ? `, deduplicated ${String(shaped.dedupedRemoved)} duplicate(s)` : "";
  return `Extracted ${String(shaped.rows.length)} row(s) (${String(shaped.filteredRows.length)} matched, ${String(shaped.dedupedRecordCount)} unique${dedupeNote}); ${stopReason}${extraSuffix}.`;
}

function evaluateExtractDataGoal(
  goal: ExtractDataGoalSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  payloads: readonly JsonValue[],
  goalInputs: Readonly<Record<string, JsonValue>>,
  verifyTruth: TruthValue,
  runState: GoalEvaluationRunState | undefined
): EvaluatedGoalResult {
  if (verifyTruth === "false") {
    return {
      truth: "false",
      details: "Data extraction verification condition was explicitly refuted."
    };
  }

  const isSingleItemSummaryEligible =
    runState?.isForEachItemGoal === true &&
    goal.extraction?.batchLimit === undefined &&
    goal.extraction?.rowLimit === undefined &&
    (goal.select?.limit === undefined || goal.select.limit <= 1) &&
    goal.fromPattern === undefined;

  if (
    !isSingleItemSummaryEligible &&
    payloads.length === 0 &&
    (runState?.batchesRead ?? 0) === 0 &&
    runState?.hasDataExtractionAction === true &&
    goal.fromPattern === undefined
  ) {
    return {
      truth: "unknown",
      details: "Working-memory fallback deferred while a data-returning extraction action is available and unread."
    };
  }

  const shaped = extractAndShapeRecords({
    goal,
    payloads,
    inferenceState,
    workingMemory,
    inputBindings: goalInputs,
    ...(isSingleItemSummaryEligible ? { allowViewSummaryFallback: true } : {})
  });

  const wmSummarySatisfied =
    isSingleItemSummaryEligible &&
    shaped.usedWorkingMemoryFallback &&
    shaped.dedupedRecordCount > 0 &&
    shaped.filteredRows.length > 0 &&
    shaped.missingRequiredFields.length === 0;

  const effectiveBatchesRead = Math.max(runState?.batchesRead ?? 0, shaped.batchesObserved);
  if (
    shaped.usedWorkingMemoryFallback &&
    !wmSummarySatisfied &&
    effectiveBatchesRead === 0 &&
    runState?.hasDataExtractionAction === true
  ) {
    return {
      truth: "unknown",
      details: "Working-memory fallback deferred while a data-returning extraction action is available and unread."
    };
  }
  const batchLimit = goal.extraction?.batchLimit;
  const rowLimit = goal.extraction?.rowLimit ?? goal.select?.limit;
  const effectivePagesRead =
    runState?.distinctPagesRead !== undefined && runState.distinctPagesRead > 0
      ? runState.distinctPagesRead
      : effectiveBatchesRead;
  const reachedBatchLimit = batchLimit !== undefined && effectivePagesRead >= batchLimit;
  const reachedRowLimit = rowLimit !== undefined && shaped.filteredRows.length >= rowLimit;
  const noMoreBatches =
    wmSummarySatisfied || shaped.explicitCoverageMore === false
      ? true
      : !shaped.hasPendingCoverageMore && runState?.hasNextBatchControl !== true;
  const hasRecords = shaped.dedupedRecordCount > 0;
  const fieldsSatisfied = shaped.missingRequiredFields.length === 0;
  const hasFilteredRows = shaped.filteredRows.length > 0;
  const hasGoalFilterOrConstraints =
    goal.filter !== undefined ||
    (goal.constraints !== undefined && goal.constraints.length > 0);
  const emptyFilterPending = hasRecords && hasGoalFilterOrConstraints && !hasFilteredRows;
  const maxSameViewLists = runState?.maxSameViewListReads ?? MAX_SAME_VIEW_LIST_READS;
  const sameViewListsRead = runState?.sameViewListsRead ?? 0;
  const canTryUnreadSameViewList =
    runState?.hasUnreadListOnCurrentView === true && sameViewListsRead < maxSameViewLists;
  const viewExhausted =
    effectivePagesRead > 0 &&
    runState?.hasNextBatchControl === false &&
    runState?.hasUnreadListOnCurrentView === false &&
    (!shaped.hasPendingCoverageMore || batchLimit !== undefined);
  const noUnreadOrCapped =
    runState?.hasUnreadListOnCurrentView === false || !canTryUnreadSameViewList;
  const emptyFilterExhausted =
    reachedBatchLimit ||
    (effectivePagesRead > 0 &&
      runState?.hasNextBatchControl === false &&
      noUnreadOrCapped &&
      (!shaped.hasPendingCoverageMore || batchLimit !== undefined) &&
      runState?.hasPendingFilterOrSearchAction !== true) ||
    (shaped.explicitCoverageMore === false &&
      runState?.hasNextBatchControl !== true &&
      !canTryUnreadSameViewList &&
      runState?.hasPendingFilterOrSearchAction !== true);
  const qualityDefects: QualityDefect[] = hasRecords
    ? [...evaluateExtractQuality({ goal, rows: shaped.rows, filteredRows: shaped.filteredRows }).defects]
    : [];
  if (emptyFilterPending) {
    qualityDefects.push({
      kind: "empty_filtered_result",
      severity: emptyFilterExhausted ? "warning" : "error",
      fields: [...goal.fields],
      ratio: 0,
      message: emptyFilterExhausted
        ? "Filtered extraction exhausted available views with 0 matching row(s)."
        : "Filtered extraction yielded 0 matching row(s) while additional views, pagination, or search/filter transitions remain."
    });
  }
  const qualityField = qualityDefects.length > 0 ? { qualityDefects } : {};
  const hasErrorQualityDefect = qualityDefects.some((defect) => defect.severity === "error");
  const hasOpenAlternatives =
    canTryUnreadSameViewList ||
    runState?.hasNextBatchControl === true ||
    runState?.hasPendingFilterOrSearchAction === true ||
    shaped.hasPendingCoverageMore;
  const needsMoreDataFromCurrentView =
    !hasRecords || !fieldsSatisfied || !hasFilteredRows || hasErrorQualityDefect;
  const shouldStop = reachedBatchLimit || reachedRowLimit || noMoreBatches;
  const sortConfig = goal.extraction?.sort;
  const envSortPending = sortConfig?.applyInEnvironment === true && !hasEnvironmentSortSatisfied(inferenceState, workingMemory, sortConfig);
  const waitForEnvSort = envSortPending && runState?.hasSortTransitionCandidate === true && runState?.allowLocalSortFallback !== true;
  const paginationSettled = isExtractPaginationSatisfiedOrExhausted({
    batchLimit, effectivePagesRead, explicitCoverageMore: shaped.explicitCoverageMore, hasPendingCoverageMore: shaped.hasPendingCoverageMore,
    hasNextBatchControl: runState?.hasNextBatchControl, hasUnreadListOnCurrentView: runState?.hasUnreadListOnCurrentView, wmSummarySatisfied, reachedRowLimit
  });
  const localSortFallbackApplied = shouldApplyLocalSortFallback({
    goal, hasCollectedRows: hasRecords, paginationSatisfiedOrExhausted: paginationSettled, inferenceState, workingMemory,
    hasSortTransitionCandidate: runState?.hasSortTransitionCandidate === true, allowLocalSortFallback: runState?.allowLocalSortFallback
  });

  if (canTryUnreadSameViewList && needsMoreDataFromCurrentView && (!reachedRowLimit || hasErrorQualityDefect)) {
    const defectSummary = qualityDefects
      .filter((defect) => defect.severity === "error")
      .map((defect) => defect.message)
      .join(" ");
    return {
      truth: "unknown",
      details:
        fieldsSatisfied && hasRecords && hasFilteredRows && defectSummary.length > 0
          ? `Read ${String(sameViewListsRead)} list(s) on current view with output quality defects while unread list container(s) remain: ${defectSummary}`
          : `Read ${String(sameViewListsRead)} list(s) on current view without satisfying required fields or filter matches; unread list container(s) remain.`,
      ...qualityField
    };
  }

  if (hasRecords && fieldsSatisfied && emptyFilterPending && !emptyFilterExhausted) {
    return {
      truth: "unknown",
      details:
        "Filtered extraction yielded 0 matching row(s); additional views, pagination, or search/filter transitions remain.",
      ...qualityField
    };
  }

  if (hasRecords && fieldsSatisfied && hasErrorQualityDefect && !reachedBatchLimit && !localSortFallbackApplied && hasOpenAlternatives) {
    const defectSummary = qualityDefects
      .filter((defect) => defect.severity === "error")
      .map((defect) => defect.message)
      .join(" ");
    return {
      truth: "unknown",
      details: `Extracted rows failed quality checks while additional collections or batches remain: ${defectSummary}`,
      ...qualityField
    };
  }

  if (waitForEnvSort && hasRecords && fieldsSatisfied && (shouldStop || viewExhausted)) {
    return { truth: "unknown", details: "Waiting for applicable in-environment sort transition before completing extraction.", ...qualityField };
  }

  if (hasRecords && fieldsSatisfied && (!localSortFallbackApplied || hasFilteredRows) && (shouldStop || (viewExhausted && !canTryUnreadSameViewList) || localSortFallbackApplied)) {
    const combinedTruth = k3And("true", verifyTruth);
    const stopReason = wmSummarySatisfied
      ? "satisfied from detail view summary"
      : reachedBatchLimit
        ? `reached batchLimit (${String(batchLimit)})`
        : reachedRowLimit
          ? `reached rowLimit (${String(rowLimit)})`
          : noMoreBatches
            ? "no further batches remain"
            : "no next-batch control or unread list remains";
    const sortNote = localSortFallbackApplied && sortConfig !== undefined ? `; applied local sort fallback (${sortConfig.field} ${sortConfig.direction})` : "";
    return {
      truth: combinedTruth,
      details:
        combinedTruth === "true"
          ? formatAchievedExtractDetails(shaped, stopReason, sortNote)
          : "Extracted records did not satisfy verification clauses.",
      ...qualityField
    };
  }

  if ((reachedBatchLimit || (viewExhausted && !shaped.hasPendingCoverageMore && hasRecords)) && effectivePagesRead > 0) {
    const satisfiableOptional = hasRecords ? findSatisfiableAbsentOptionalColumns(goal, shaped, inferenceState) : undefined;
    if (satisfiableOptional !== undefined) {
      const combinedTruth = k3And("true", verifyTruth);
      const stopReason = reachedBatchLimit ? `reached batchLimit (${String(batchLimit)})` : "no next-batch control or unread list remains";
      return {
        truth: combinedTruth,
        details:
          combinedTruth === "true"
            ? formatAchievedExtractDetails(shaped, stopReason, formatOptionalColumnNote(shaped, satisfiableOptional))
            : "Extracted records did not satisfy verification clauses.",
        ...qualityField
      };
    }
    return {
      truth: "false",
      details: hasRecords
        ? reachedBatchLimit
          ? `Reached batchLimit (${String(batchLimit)}) without satisfying required field(s): ${shaped.missingRequiredFields.join(", ")}.`
          : `No further batches or unread lists remain without satisfying required field(s): ${shaped.missingRequiredFields.join(", ")}.`
        : `Reached batchLimit (${String(batchLimit)}) with 0 extracted records.`,
      ...qualityField
    };
  }

  if (shaped.hasPendingCoverageMore || runState?.hasNextBatchControl === true) {
    return {
      truth: "unknown",
      details: `Extracted ${String(shaped.filteredRows.length)} matching row(s) from ${String(effectiveBatchesRead)} batch(es); additional slices remain to be read.`,
      ...qualityField
    };
  }

  return {
    truth: "unknown",
    details: hasRecords
      ? `Required fields (${shaped.missingRequiredFields.join(", ")}) did not reach required coverage.`
      : `Required fields (${goal.fields.join(", ")}) have not yet been extracted.`,
    ...qualityField
  };
}

function evaluateForEachGoal(
  goal: ForEachGoalSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  payloads: readonly JsonValue[],
  goalInputs: Readonly<Record<string, JsonValue>>,
  verifyTruth: TruthValue,
  runState: GoalEvaluationRunState | undefined
): GoalEvaluationResult {
  if (verifyTruth === "false") {
    return {
      truth: "false",
      details: "for_each verification condition was explicitly refuted."
    };
  }

  const childRunState = stripSequenceLatches(runState);
  const sourceGoal = withInheritedInputs(goal.source, goal.inputBindings);
  const sourcePayloads =
    runState?.sourceDataEndIndex !== undefined
      ? payloads.slice(0, runState.sourceDataEndIndex)
      : payloads;
  const visitedCount = runState?.visitedItemIds?.size ?? 0;
  const resultsCount = runState?.forEachResults?.length ?? 0;
  const completedCount = Math.max(visitedCount, resultsCount);
  const sourceHasVerify = sourceGoal.verify !== undefined && sourceGoal.verify.length > 0;
  const sourceHasFilter =
    sourceGoal.filter !== undefined ||
    (sourceGoal.constraints !== undefined && sourceGoal.constraints.length > 0);
  const effectiveLimit = goal.limit ?? sourceGoal.extraction?.rowLimit;

  if (goal.limit !== undefined && resultsCount >= goal.limit && !sourceHasVerify) {
    const combinedTruth = k3And("true", verifyTruth);
    return {
      truth: combinedTruth,
      details:
        combinedTruth === "true"
          ? `for_each completed limit of ${String(goal.limit)} item(s).`
          : "for_each verification condition was explicitly refuted."
    };
  }

  const payloadSourceItems =
    !sourceHasFilter && !sourceHasVerify && sourcePayloads.length > 0
      ? extractForEachSourceItems(sourcePayloads, { requiredFields: sourceGoal.fields })
      : [];
  const sourceSort = sourceGoal.extraction?.sort;
  const waitForSourceSort =
    sourceSort?.applyInEnvironment === true &&
    childRunState?.hasSortTransitionCandidate === true &&
    childRunState?.allowLocalSortFallback !== true &&
    !hasEnvironmentSortSatisfied(inferenceState, workingMemory, sourceSort);
  const payloadSatisfiesLimit =
    !waitForSourceSort && effectiveLimit !== undefined && payloadSourceItems.length >= effectiveLimit;
  const inProgressWithSourcePayloads = visitedCount > 0 && payloadSourceItems.length > 0;

  if (payloadSatisfiesLimit || inProgressWithSourcePayloads) {
    const rawCount = payloadSourceItems.length;
    const sourceCount =
      sourceGoal.extraction?.rowLimit !== undefined
        ? Math.min(rawCount, sourceGoal.extraction.rowLimit)
        : rawCount;
    const targetCount = goal.limit !== undefined ? Math.min(sourceCount, goal.limit) : sourceCount;
    if (completedCount >= targetCount) {
      const combinedTruth = k3And("true", verifyTruth);
      return {
        truth: combinedTruth,
        details:
          combinedTruth === "true"
            ? `for_each completed ${String(completedCount)} of ${String(targetCount)} item(s).`
            : "for_each verification condition was explicitly refuted."
      };
    }
    return {
      truth: "unknown",
      details: `for_each pending: completed ${String(completedCount)} of ${String(targetCount)} item(s).`,
      activeSubgoal: withInheritedInputs(goal.itemGoal, goal.inputBindings)
    };
  }

  if (runState?.activeItemId !== undefined && !sourceHasVerify) {
    return {
      truth: "unknown",
      details: `for_each active item (${runState.activeItemId}) in progress.`,
      activeSubgoal: withInheritedInputs(goal.itemGoal, goal.inputBindings)
    };
  }

  if (visitedCount > 0 && goal.limit !== undefined && completedCount >= goal.limit && !sourceHasVerify) {
    const combinedTruth = k3And("true", verifyTruth);
    return {
      truth: combinedTruth,
      details:
        combinedTruth === "true"
          ? `for_each completed ${String(completedCount)} of ${String(goal.limit)} item(s).`
          : "for_each verification condition was explicitly refuted."
    };
  }

  const sourceRunState =
    childRunState?.isForEachItemGoal !== undefined
      ? { ...childRunState, isForEachItemGoal: undefined }
      : childRunState;
  const sourceEval = evaluateGoalSatisfaction(
    sourceGoal,
    inferenceState,
    workingMemory,
    sourcePayloads,
    sourceRunState
  );
  if (sourceEval.truth === "false") {
    return {
      truth: "false",
      details: "for_each source extraction was explicitly refuted."
    };
  }

  if (goal.limit !== undefined && resultsCount >= goal.limit) {
    const combinedTruth = k3And("true", verifyTruth);
    return {
      truth: combinedTruth,
      details:
        combinedTruth === "true"
          ? `for_each completed limit of ${String(goal.limit)} item(s).`
          : "for_each verification condition was explicitly refuted."
    };
  }

  if (
    sourceEval.truth === "unknown" &&
    sourcePayloads.length === 0 &&
    (childRunState?.batchesRead ?? 0) === 0 &&
    childRunState?.hasDataExtractionAction === true &&
    sourceGoal.fromPattern === undefined
  ) {
    return {
      truth: "unknown",
      details: "for_each waiting for source extraction.",
      activeSubgoal: sourceGoal
    };
  }

  const sourceShaped = extractAndShapeRecords({
    goal: sourceGoal,
    payloads: sourcePayloads,
    inferenceState,
    workingMemory,
    inputBindings: { ...goalInputs, ...(sourceGoal.inputBindings ?? {}) }
  });
  const sourceCount = sourceShaped.rows.length;

  if (sourceCount === 0) {
    if (sourceEval.truth === "true") {
      const combinedTruth = k3And("true", verifyTruth);
      return {
        truth: combinedTruth,
        details:
          combinedTruth === "true"
            ? "for_each source extraction completed with 0 items to process."
            : "for_each verification condition was explicitly refuted."
      };
    }
    return {
      truth: "unknown",
      details: "for_each waiting for source extraction.",
      activeSubgoal: sourceGoal
    };
  }

  const hasEnoughForLimit = goal.limit !== undefined && sourceCount >= goal.limit;
  if (sourceEval.truth === "unknown" && !hasEnoughForLimit) {
    return {
      truth: "unknown",
      details: `for_each source extraction still pending (${String(sourceCount)} item(s) collected so far).`,
      activeSubgoal: sourceGoal
    };
  }

  const targetCount = goal.limit !== undefined ? Math.min(sourceCount, goal.limit) : sourceCount;
  if (completedCount >= targetCount) {
    const combinedTruth = k3And("true", verifyTruth);
    return {
      truth: combinedTruth,
      details:
        combinedTruth === "true"
          ? `for_each completed ${String(completedCount)} of ${String(targetCount)} item(s).`
          : "for_each verification condition was explicitly refuted."
    };
  }

  return {
    truth: "unknown",
    details: `for_each pending: completed ${String(completedCount)} of ${String(targetCount)} item(s).`,
    activeSubgoal: withInheritedInputs(goal.itemGoal, goal.inputBindings)
  };
}

/**
 * Evaluates GoalSpec satisfaction under Kleene strong K3 (`true | false | unknown`)
 * across `achieve_facts`, `extract_data`, `sequence`, `for_each`, and `any_of` (including `verify`).
 */
export function evaluateGoalSatisfaction(
  goal: GoalSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  dataReturned?: readonly JsonValue[],
  runState?: GoalEvaluationRunState
): EvaluatedGoalResult {
  const goalInputs = goal.inputBindings ?? {};
  const payloads: JsonValue[] = [...(dataReturned ?? [])];
  if (dataReturned === undefined && workingMemory.diffFromPrevious?.dataReturned !== undefined) {
    payloads.push(workingMemory.diffFromPrevious.dataReturned);
  }

  const verifyTruth = evaluateVerifyClauses(goal.verify, inferenceState, workingMemory, goalInputs);

  if (goal.kind === "achieve_facts") {
    const context = buildUnificationContext(inferenceState, workingMemory, goalInputs);
    const evaluated = evaluateConditionClauses(goal.facts, context);
    const combinedTruth = k3And(evaluated.truth, verifyTruth);
    if (combinedTruth === "true") {
      return {
        truth: "true",
        details: `All ${String(goal.facts.length)} target fact condition(s) satisfied.`,
        matchedBindings: evaluated.matches.map((match) => match.bindings)
      };
    }
    if (combinedTruth === "false") {
      return {
        truth: "false",
        details: "One or more target fact or verification conditions were explicitly refuted."
      };
    }
    return {
      truth: "unknown",
      details: "Target fact conditions are not yet established."
    };
  }

  if (goal.kind === "extract_data") {
    return evaluateExtractDataGoal(
      goal,
      inferenceState,
      workingMemory,
      payloads,
      goalInputs,
      verifyTruth,
      runState
    );
  }

  if (goal.kind === "sequence") {
    if (verifyTruth === "false") {
      return {
        truth: "false",
        details: "A sequential goal step or verification condition was explicitly refuted."
      };
    }

    const shouldLatch = goal.latchCompleted !== false;
    const latched = shouldLatch ? runState?.latchedStepIndices : undefined;
    const childRunState = stripSequenceLatches(runState);

    for (let index = 0; index < goal.steps.length; index += 1) {
      if (latched !== undefined && latched.has(index)) {
        continue;
      }
      const step = goal.steps[index];
      if (step === undefined) continue;
      const result = evaluateGoalSatisfaction(
        withInheritedInputs(step, goal.inputBindings),
        inferenceState,
        workingMemory,
        payloads,
        childRunState
      );
      if (result.truth === "false") {
        return {
          truth: "false",
          details: "A sequential goal step or verification condition was explicitly refuted."
        };
      }
      if (result.truth === "unknown") {
        const activeSubgoal = result.activeSubgoal ?? step;
        return {
          truth: "unknown",
          details: `Sequential goal pending at step ${String(index + 1)} of ${String(goal.steps.length)}.`,
          activeSubgoal
        };
      }
    }

    const sequenceTruth = k3And("true", verifyTruth);
    if (sequenceTruth === "true") {
      return {
        truth: "true",
        details: `All ${String(goal.steps.length)} sequential goal steps satisfied.`
      };
    }

    return {
      truth: "unknown",
      details: "Sequential goal steps satisfied, awaiting verification conditions."
    };
  }

  if (goal.kind === "for_each") {
    return evaluateForEachGoal(
      goal,
      inferenceState,
      workingMemory,
      payloads,
      goalInputs,
      verifyTruth,
      runState
    );
  }

  const childRunState = stripSequenceLatches(runState);
  const altResults = goal.alternatives.map((alternative) =>
    evaluateGoalSatisfaction(
      withInheritedInputs(alternative, goal.inputBindings),
      inferenceState,
      workingMemory,
      payloads,
      childRunState
    )
  );

  const anyOfTruth = k3And(k3OrAll(altResults.map((result) => result.truth)), verifyTruth);
  if (anyOfTruth === "true") {
    return { truth: "true", details: "At least one alternative goal branch satisfied." };
  }
  if (anyOfTruth === "false") {
    return {
      truth: "false",
      details: "All alternative goal branches or verification clauses were refuted."
    };
  }

  const firstUnknownIndex = altResults.findIndex((result) => result.truth === "unknown");
  const activeSubgoal =
    firstUnknownIndex >= 0
      ? altResults[firstUnknownIndex]?.activeSubgoal ?? goal.alternatives[firstUnknownIndex]
      : undefined;

  return {
    truth: "unknown",
    details: "Alternative goal branches remain open.",
    ...(activeSubgoal !== undefined ? { activeSubgoal } : {})
  };
}

function collectGoalInputBindingKeys(goal: GoalSpec, out: Set<string>): void {
  for (const key of Object.keys(goal.inputBindings ?? {})) out.add(key);
  if (goal.kind === "sequence") {
    for (const step of goal.steps) collectGoalInputBindingKeys(step, out);
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) collectGoalInputBindingKeys(alt, out);
  } else if (goal.kind === "for_each") {
    collectGoalInputBindingKeys(goal.source, out);
    collectGoalInputBindingKeys(goal.itemGoal, out);
  }
}

/**
 * Merges active-step bindings over `inferenceBindings` while pruning bindings that belonged
 * exclusively to newly latched earlier `sequence` steps so completed-step queries cannot leak.
 */
export function resolveActiveStepInputBindings(
  goal: GoalSpec,
  activeGoal: GoalSpec,
  latchedStepIndices: ReadonlySet<number>,
  inferenceBindings: Readonly<Record<string, JsonValue>>,
  extraInputs: Readonly<Record<string, JsonValue>>
): { readonly mergedInputs: Readonly<Record<string, JsonValue>>; readonly exactMatch: boolean } {
  const baseBindings: Record<string, JsonValue> = { ...inferenceBindings };
  let pruned = false;
  if (goal.kind === "sequence" && goal.latchCompleted !== false && latchedStepIndices.size > 0) {
    const retainedKeys = new Set<string>(Object.keys(extraInputs));
    for (const key of Object.keys(goal.inputBindings ?? {})) retainedKeys.add(key);
    collectGoalInputBindingKeys(activeGoal, retainedKeys);
    for (const idx of latchedStepIndices) {
      const latchedStep = goal.steps[idx];
      if (latchedStep === undefined) continue;
      const latchedKeys = new Set<string>();
      collectGoalInputBindingKeys(latchedStep, latchedKeys);
      for (const key of latchedKeys) {
        if (!retainedKeys.has(key) && Object.hasOwn(baseBindings, key)) {
          delete baseBindings[key];
          pruned = true;
        }
      }
    }
  }
  return {
    mergedInputs: Object.freeze({ ...baseBindings, ...(activeGoal.inputBindings ?? {}), ...extraInputs }),
    exactMatch: pruned
  };
}
