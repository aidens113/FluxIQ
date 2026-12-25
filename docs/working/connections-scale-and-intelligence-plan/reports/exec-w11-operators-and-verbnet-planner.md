# Exec W11: Deterministic Operators, Causal State-Diff & VerbNet Planner Alignment

## Outcome
Done. All Wave 11 Core symbolic intelligence upgrades in `packages/fluxiq/src/runtime/connections/` are implemented and verified with targeted Vitest tests (including `fxkm-runtime-parity.test.ts`), `typecheck-changed.mjs`, and `structure-audit.mjs`.

## What changed and why

1. **Aggregate, set, and bounded quantifier built-ins (`packages/fluxiq/src/runtime/connections/inference/aggregate-builtins.ts`):**
   - Added `AGGREGATE_BUILTIN_PREDICATES` and `resolveAggregateBuiltin` for `agg_count(predicate, outCount)`, `agg_count_where(predicate, argIdx, matchVal, outCount)`, `agg_sum(predicate, numArgIdx, outSum)`, `agg_min(predicate, numArgIdx, outMin)`, `agg_max(predicate, numArgIdx, outMax)`, `set_subset(predA, predB)`, and `forall_matching(domainPred, checkPred)`.
   - Reads observations, derived facts (shallow-copied `args` for readonly safety), `extraFacts`, and KB facts directly with K3 ground-atom deduplication (`false` overrides `true`, matching `unify.ts`).
   - Checks `context.isAtomComplete?.({ predicate, args: [] })` so truncated `SliceManifest` predicates fail closed to K3 `"unknown"` (`[]`). Unknown observation buckets also fail closed; `agg_sum`/`agg_min`/`agg_max` fail closed to `"unknown"` on empty numeric sets (and normalize floats via `normalizeComputeNumber`).
   - `agg_count` yields `0` on a complete empty predicate; `set_subset` treats complete empty `predA` as vacuously `true`; `forall_matching` requires `>= 1` true member in `domainPred` and fails closed (`[]`) when empty or missing certainty on `checkPred`.

2. **Regex-free fuzzy matching built-in (`packages/fluxiq/src/runtime/connections/inference/fuzzy-builtins.ts`):**
   - Added `FUZZY_BUILTIN_PREDICATES`, `boundedLevenshteinDistance`, `computeTokenSimilarity`, `resolveFuzzyMatch`, and `resolveFuzzyBuiltin` for `fuzzy_match(textA, textB, maxEditsOrMinSim)`.
   - Pure char-code normalization and tokenization (zero `RegExp` compilation/ReDoS), rolling-row banded Levenshtein with early exit, Jaccard token similarity, and string-length cap reusing the registered `MAX_FORMAT_LEN` from `format-valid.ts`.
   - Uses `normalizeComputeNumber` from `unit-convert.ts` (avoiding any unregistered `bounds-register` numeric constant) and attaches `matchStrength` on positive matches so unification propagates strength into `ScoreBreakdown`.
   - Threshold semantics: `0` = exact normalized match; `0 < t < 1` = minimum of `max(normalizedLevenshtein, tokenJaccard)`; integer `t >= 1` = maximum edit distance. Oversized inputs, unbound variables, negative/non-finite thresholds, or non-integer thresholds `> 1` fail closed to K3 `"unknown"` (`[]`).
   - Wired both modules cleanly into `inference/builtins.ts` and `inference/index.ts`.

3. **Causal state-diff observations (`packages/fluxiq/src/runtime/connections/working-memory/state-diff.ts`):**
   - Added `buildCausalDiffObservations(diff, stepIndex, observedAtMs)` (already re-exported via `working-memory/index.ts` `export * from "./state-diff.ts"`).
   - Emits schema-valid, deterministically sorted `appeared_node(nodeId)`, `disappeared_node(nodeId)`, and `changed_attr(nodeId, attr, beforeVal, afterVal)` observations with `source: "working_memory.state_diff"`, `evidenceGrade: "observed_fact"`, canonical JSON serialization for non-primitive values, and `null` for absent `before`/`after` values.

4. **Planner field projections & VerbNet causal goal alignment (`packages/fluxiq/src/runtime/connections/planner/constraints.ts`, `resolve.ts`):**
   - Added `"rating"` (`container_rating`, `argIndex: 1`, `mode: "number"`) and `"item"` (`item_label`, `argIndex: 1`, `mode: "string"`) to `DEFAULT_FIELD_PROJECTIONS` in `constraints.ts`.
   - Extended `collectPredicateFacts` in `constraints.ts` to also inspect `workingMemory.observationsByPredicate` so declarative/default projections work against both derived facts and observations.
   - Added `evaluateRuleGoalAlignment` and `compareCandidatesWithGoalAlignment` in `resolve.ts` without touching `SCORE_DIMENSION_WEIGHTS` or `ScoreBreakdown.totalScore`:
     - Checks `TransitionRule.expect` (`TransitionExpectation` discriminated union: `fact`, `node_added` with `nodePattern`, `attr_changed` → `node_attr`, `context_changed` → `view_context`) against unsatisfied `activeGoal.facts` clauses.
     - Checks L1 VerbNet `action_frame` → `action_frame_effect` facts (following `action_alias` chains via BFS with visited guard and handling leading `!` negated effect predicates against `expectedTruth: "false"`).
     - Applies alignment strictly between same-layer `TransitionRule` candidates (preserving `L3 > L2.5 > L2 > L1` layer dominance, existing `MethodRule` behavior, and exact `totalScore` / UTF-16 tie-breaking when neither rule aligns). Runner-up details record when a candidate was outranked by goal alignment.

5. **Unit and integration tests:**
   - `packages/fluxiq/src/runtime/connections/inference/tests/aggregate-fuzzy-builtins.test.ts` (7 tests)
   - `packages/fluxiq/src/runtime/connections/working-memory/tests/state-diff-causal.test.ts` (2 tests)
   - `packages/fluxiq/src/runtime/connections/planner/tests/verbnet-causal-planner.test.ts` (3 tests, including a multi-step 0-LLM plan combining `agg_sum`, `forall_matching`, `fuzzy_match`, `buildCausalDiffObservations`, and VerbNet `action_frame_effect` alignment).

## Commands run and observed results
- First run `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/inference/tests/ packages/fluxiq/src/runtime/connections/working-memory/tests/ packages/fluxiq/src/runtime/connections/planner/tests/ packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-runtime-parity.test.ts`:
  - exit 0 — `Test Files  17 passed (17)`, `Tests  80 passed (80)`, `Duration  41.68s`.
- First run `node scripts/typecheck-changed.mjs`:
  - exit 1 — caught 7 errors in owned files (`TransitionExpectation` discriminated union in `resolve.ts`, readonly `derived.args` in `aggregate-builtins.ts`, `SliceManifest` shape in `aggregate-fuzzy-builtins.test.ts`, `expect` typing in `verbnet-causal-planner.test.ts`, `meta` number values in `state-diff-causal.test.ts`) plus 1 unowned pre-existing error in `src/programs/_shared/tests/symbolic-host-bridge.test.ts(371,33)`. Fixed all 7 owned errors immediately.
- First run `node scripts/structure-audit.mjs`:
  - exit 1 — `1 violation(s)`: `bounds-register` on `SIMILARITY_ROUND_FACTOR` in `fuzzy-builtins.ts:13`. Replaced with `normalizeComputeNumber` from `unit-convert.ts`.
- Final `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/inference/tests/ packages/fluxiq/src/runtime/connections/working-memory/tests/ packages/fluxiq/src/runtime/connections/planner/tests/ packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-runtime-parity.test.ts`:
  - exit 0 — `Test Files  17 passed (17)`, `Tests  80 passed (80)`, `Duration  38.59s`.
  - Parity bench stdout: `coldInitialMs: 5.046`, `incrementalDeltaBytes: 393`, `incrementalP50Ms: 0.417`, `incrementalP95Ms: 0.782`, `unchangedP50Ms: 0.037`, `unchangedP95Ms: 0.082`.
- Final `node scripts/typecheck-changed.mjs`:
  - exit 0 — `typecheck-changed: 457 file(s) in 7 project(s), 0 error(s), 23.2 s`.
- Final `node scripts/structure-audit.mjs`:
  - exit 0 — `structure-audit: passed (600 warning(s), 1113 baselined).`

## Not verified
- `packages/fluxiq/src/runtime/connections/working-memory/ingest.ts` was not in owned paths, so `ingestEnvironmentView` does not automatically append `buildCausalDiffObservations` to `state.observations`; callers currently invoke the helper directly.
- Full repository `pnpm check` / `pnpm test` beyond the named acceptance suites.
- Rust `packages/fxkm` does not yet mirror the new W11 TS operators (`agg_*`, `set_subset`, `forall_matching`, `fuzzy_match`, goal alignment) — outside owned paths.
- Rebuilding `.fluxiq/models/global-model.fxkm` with the W10 VerbNet 3.4 parser (outside owned paths).

## Open questions or follow-ups
- Wire `buildCausalDiffObservations` into `working-memory/ingest.ts` (or `planner/session.ts`) when a subsequent wave owns those files so live sessions receive `appeared_node`/`disappeared_node`/`changed_attr` automatically.
- `DEFAULT_FIELD_PROJECTIONS.get("item")` points to `item_label` (argIndex 1, `string`), matching `container_rating` symmetry; confirm/emit `item_label` rules in L1/L2 packs when unifying the schema triangle noted in W9 audit item 7.
- Note that `src/programs/_shared/tests/symbolic-host-bridge.test.ts(371,33)` appeared on the first `typecheck-changed` run and had 0 errors on the second run (likely resolved concurrently outside this worker).
