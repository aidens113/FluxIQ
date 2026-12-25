# Iteration 2 — Core Wave 3: WS-5 (Multi-Column Extraction, Filtering, Dedupe, Alias Projection, Stopping, Latching & `for_each`)

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Owned paths modified/created:**
  - [`packages/fluxiq/src/runtime/connections/planner/constraints.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/constraints.ts)
  - [`packages/fluxiq/src/runtime/connections/planner/extraction-engine.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/extraction-engine.ts) (new)
  - [`packages/fluxiq/src/runtime/connections/planner/index.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/index.ts) (+1 export line)
  - [`packages/fluxiq/src/runtime/connections/planner/goal-check.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/goal-check.ts)
  - [`packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts)
  - [`packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts) (new)
  - [`packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts) (new)

## Outcome

**Done.** All WS-5 deliverables are implemented with zero LLM calls and zero web vocabulary, all 4 prior `for_each` errors in `goal-check.ts` are fixed (`packages/fluxiq/tsconfig.build.json` exits 0 with 0 errors), all 18 tests in `goal-check.test.ts`, `extraction-engine.test.ts`, and `symbolic-run.test.ts` pass, and `structure-audit.mjs` reports 0 violations across WS-5 files (only pre-existing `docs/working/README.md` index drift outside owned paths).

**Interface clarification sent to lead for WS-6:** `evaluateGoalSatisfaction` originally accepted 4 parameters `(goal, inferenceState, workingMemory, dataReturned?)` — not 5 with `inputBindings` (it reads `goal.inputBindings ?? {}` internally). `runState?: GoalEvaluationRunState` was added as the **5th optional argument** `(goal, inferenceState, workingMemory, dataReturned?, runState?)` to remain backward compatible with `chunking/execute-chunk.ts`, `planner/resolve.ts`, and `planner/tests/planner.test.ts`. `GoalEvaluationRunState` is exported from `planner/goal-check.ts` (and re-exported via `planner/index.ts`).

## What Changed and Why

### 1. Alias Normalization, Lemmatization & Typed Value Comparison (`constraints.ts`)
- Exported `FIELD_ALIAS_PREDICATE`, `FieldAliasIndex`, `FieldAliasSource`, `GoalPredicateSpec`, `normalizeFieldKey`, `buildFieldAliasIndex`, `getEquivalentFieldKeys`, `compareFieldValues`, and `evaluateGoalPredicateValue`.
- `buildFieldAliasIndex` builds symmetric equivalence classes from `field_alias(canonical, alias)` facts across derived facts, extra facts, and KB facts ordered by `L3 > L2.5 > L2 > L1`.
- `getEquivalentFieldKeys` normalizes camelCase/PascalCase/spaces/dashes/parenthetical qualifiers (e.g. `submittedDate` -> `submitted_date`, `Duration (hrs)` -> `duration`), joins `field_alias` equivalence classes, and appends lemmatized singular tail tokens (bridging WS-1's singular `parsed_metric` units like `"point"` / `"comment"` with WS-4's plural aliases like `"points"` / `"comments"`).
- `compareFieldValues` and `evaluateGoalPredicateValue` reuse WS-1 `extractTypedValues` and `parseFormattedNumber` to evaluate `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `contains`, `in`, and `matches_concept` across formatted numbers (`12.4k`, `1,234 stars`, `56 points`, `$18.50`, `98.2%`), unit-disambiguated metrics (`unit`), durations (`127 hours 18 minutes`, `3d 4h 22m`), ISO/natural dates (`2026-03-15`, `March 10, 2026`), and relative times (`3 hours ago` vs `2d ago`).
- Upgraded `resolveNodeFieldValue` and `evaluateGoalConstraintsForCandidate` to resolve aliases and multi-field `targetFields` (`some` for positive operators, `every` for `neq`). Left `resolveFieldProjections` layer precedence untouched.

### 2. Pure Extraction, Filter, Dedupe, Sort & Projection Engine (`extraction-engine.ts` + `planner/index.ts`)
- Added `collectPayloadRecords` flattening bare arrays, `{ rows, coverage, columns }` (remapping `EnvironmentReadData` column IDs to keys), and single record objects while counting observed batches and reading latest `coverage.more`.
- Added `resolveRecordFieldValue` using exact, normalized, parenthetical-stripped, alias, and lemmatized keys.
- Added `evaluateGoalFilterExpr` supporting recursive `and`, `or`, `not`, `predicate`, `targetFields`, `inputBindings`, and typed comparisons.
- Added `extractRecordsFromWorkingMemory` synthesizing records from WS-3 working memory:
  - **Grids** (`grid_header_cell`, `grid_cell`, `cell_header`, `grid_row_index`) with `sourceHint` scoring across multiple grids and subtree grounded/resource_ref collection.
  - **Repeating groups** (`repeating_group`, `record_member`, `record_owner`) enriched with WS-1 observations and WS-4 derived facts (`record_metric`, `container_price`, `container_rating`, `record_date`, `record_duration`, `record_relative_time`, `record_title`, `item_label`).
  - **Two real bugs caught by tests and fixed at root cause:**
    1. Sibling `grid` containers formed a `repeating_group` in `view_root`, causing `extractRepeatingGroupRecords` to double-emit whole grids as bogus records; fixed by excluding all discovered `gridIds` and `rowIds` from repeating-group extraction.
    2. Headerless paired multi-row grids (e.g., title + meta + spacer `W = 3`) had `grid_cell` rows emitted without headers, blocking `extractRepeatingGroupRecords`; fixed by skipping headerless grid rows that belong to a `repeating_group` with `width >= 2` so repeating-group assembly owns them.
- Added `extractAndShapeRecords` running collect -> working-memory fallback/partial enrichment (keyed on `identifier`/`resource_ref`/`title`, reporting `changed` accurately) -> cross-batch deduplication (`dedupeBy` fields, `"all"`, or sorted `goal.fields`, preserving first-seen order) -> `constraints` + `GoalFilterExpr` filtering -> stable sort (`extraction.sort` or `select.orderBy`, missing values last) -> field coverage (`optionalFields` with alias matching, `minFieldCoverage` including `0`, tolerant default `0.5`) -> `rowLimit`/`select.limit` slice -> strict `goal.fields` column projection (`null` when absent).
- Added `shapeSymbolicRunOutputs` delegating `extract_data` (direct, last in `sequence`, matching branch in `any_of`, or `for_each.itemGoal`) to `{ columns, rows, totalRows, rawRecordCount, dedupedRemoved, batchesRead }` while preserving existing output shapes for `achieve_facts`.
- Added single export line `export * from "./extraction-engine.ts";` to `planner/index.ts`.

### 3. Bounded `extract_data`, Latched `sequence` & `for_each` (`goal-check.ts`)
- Exported `GoalEvaluationRunState` and added optional 5th parameter `runState` to `evaluateGoalSatisfaction`.
- `extract_data`: stops deterministically when `hasRecords && missingRequiredFields.length === 0` AND (`batchesRead >= batchLimit` OR `filteredRows.length >= rowLimit` OR (`!hasPendingCoverageMore && runState?.hasNextBatchControl !== true`)). Returns `truth: "false"` when `batchLimit` is exhausted with 0 records or missing required fields (so pagination never exceeds `batchLimit`), and `truth: "true"` when `batchLimit` is exhausted with valid records whose filter kept 0 rows.
- `sequence`: honors `runState.latchedStepIndices` unless `goal.latchCompleted === false`, and strips outer `latchedStepIndices` before recursing into child steps so nested sequences never inherit outer step indices.
- `for_each`: handles all 5 `GoalSpec` union variants explicitly (eliminating all 4 prior `tsc` errors), waiting on `source` when pending, advancing `itemGoal` while `Math.max(visitedCount, resultsCount) < targetCount`, succeeding on `resultsCount >= limit` / `completedCount >= targetCount` / empty completed `source`, and refuting on refuted `source` or `verify`.

### 4. Shaped Outputs & `for_each` Secret Stripping (`symbolic-run.ts`)
- Updated `stripNestedGoalSecrets` to recurse into `for_each.source` and `for_each.itemGoal`.
- Captured `resolvedGoal` in `runFluxNodeSymbolic` and passed `{ goal, finalView, environment, kb, inputBindings }` into `shapeSymbolicOutputs`, which lazily ingests `finalView` only for non-`achieve_facts` goals and delegates to `shapeSymbolicRunOutputs`.

### 5. Unit Tests
- Added [`extraction-engine.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts) (6 tests): L1/L2 `field_alias` + camelCase/snake_case/parenthetical normalization, compound `GoalFilterExpr` (`and`/`or`/`not`, `targetFields`, metrics/durations/dates/relative times/`unit`), cross-batch dedupe + `EnvironmentReadData` column ID remap + filter/sort/slice/projection + `shapeSymbolicRunOutputs`, merged-header grid synthesis with `sourceHint` disambiguation, paired `W = 3` repeating-group fallback & partial enrichment, missing-value sorting + `minFieldCoverage: 0` + optional synonym fields, and `achieve_facts`/`for_each` output shapes.
- Added [`goal-check.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts) (5 tests): `batchLimit: 2` stopping while `coverage.more: true` (plus exhausted missing-field refutation and 0-match filter completion), `rowLimit` stopping on filtered unique rows + `hasNextBatchControl` gating, optional fields & explicit `minFieldCoverage: 1`, latched `sequence` (default latch, `latchCompleted: false`, nested sequence isolation), and `for_each` lifecycle (source wait, item progress, `visitedItemIds`/`forEachResults` limit completion, zero-item completion).

## Commands Run and Observed Results

1. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts packages/fluxiq/src/runtime/connections/planner/tests/constraints.test.ts packages/fluxiq/src/runtime/connections/planner/tests/planner.test.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-run.test.ts` (initial run) -> exit 1 (`symbolic-run.test.ts` 7/7 passed, `planner.test.ts` 3/3 passed; new test envs lacked `params: z.object({})`; `constraints.test.ts:322` saw `['workspace_tariff', 'base_tariff', 'container_price']` due to WS-4 adding L1 `field_projection` for `price`).
2. `tsx` read-only probe on `pairedView` -> exposed exact WS-3/WS-5 interaction (`parsed_metric` singular `"point"`/`"comment"` + headerless `grid_cell` rows shadowing `W = 3` `repeating_group`).
3. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-run.test.ts` (after fixes) -> exit 0 (`Test Files 3 passed (3), Tests 18 passed (18)`).
4. `node --max-old-space-size=4096 packages/fluxiq/node_modules/typescript/bin/tsc --noEmit -p packages/fluxiq/tsconfig.build.json` (first run) -> exit 1 with 1 `TS2375` (`exactOptionalPropertyTypes`) at `extraction-engine.ts:159` (all 4 prior `goal-check.ts` errors gone). Fixed narrowing.
5. `node --max-old-space-size=4096 packages/fluxiq/node_modules/typescript/bin/tsc --noEmit -p packages/fluxiq/tsconfig.build.json` (after fix) -> exit 0 (0 errors).
6. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/planner/tests/goal-check.test.ts packages/fluxiq/src/runtime/connections/planner/tests/extraction-engine.test.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-run.test.ts` (final post-edit verification) -> exit 0 (`Test Files 3 passed (3), Tests 18 passed (18), Duration 19.91s`).
7. `node scripts/structure-audit.mjs` (final) -> exit 1 (`structure-audit: 1 violation(s) across 1 rule(s)` — solely `FAIL [working-docs] docs/working/README.md` index drift; **0 violations in WS-5 files**; all edited files under 800 lines: `constraints.ts` 786, `extraction-engine.ts` 794, `goal-check.ts` 350, `symbolic-run.ts` 791).
8. `git status --short` -> confirmed zero edits to `planner/{resolve.ts,candidate-eval.ts,types.ts,session.ts}` by WS-5 (those belong to parallel WS-6).

## Not Verified

- `planner/tests/constraints.test.ts` was not re-run after fixing the test fixtures (its failure at line 322 is caused by WS-4's new L1 `field_projection` fact for `price`; file is outside WS-5 owned paths).
- Full `packages/fluxiq/tsconfig.json` (including test files), full `pnpm test`, and `pnpm --filter fluxiq build` were not run (only `tsconfig.build.json` production typecheck and the scoped Vitest suites).
- End-to-end closed-loop WS-5 + WS-6 execution with `driver.ts` populating `GoalEvaluationRunState` and `forEachResults` is left for WS-6 integration verification and live Lab runs.
- `extraction-engine.ts` does not yet handle `SymbolicFluxNodeRunOutcome.forEachResults` in `shapeSymbolicRunOutputs` because `adapter/types.ts` does not expose `forEachResults` yet (WS-6 owned).

## Open Questions or Contradictions Found

1. **Cross-lane test expectation (`planner/tests/constraints.test.ts:322`):** WS-4 added `l1.fact.field_projection.price.container_price` into `FLUXIQ_GLOBAL_MODEL_V0`, so `resolveFieldProjections("price", inferenceState)` now returns `["workspace_tariff", "base_tariff", "container_price"]` (still in exact `L2.5 > L2 > L1` order, resolving value `19`). `constraints.test.ts:322` asserts `["workspace_tariff", "base_tariff"]` and should be updated by the lead or WS-4 owner.
2. **Pre-existing `docs/working/README.md` drift:** `structure-audit.mjs` reports `working-docs` drift (`pnpm structure:baseline`), unrelated to WS-5 source files.
3. **WS-6 signature alignment:** Confirm parallel WS-6 calls `evaluateGoalSatisfaction(goal, inferenceState, workingMemory, dataReturned?, runState?)` (5 args, not 6).
4. **Line-count headroom:** `extraction-engine.ts` (794 lines), `symbolic-run.ts` (791 lines), and `constraints.ts` (786 lines) are close to the 800-line ceiling; any substantial future addition should split out a focused helper module (e.g., working-memory record synthesis).
