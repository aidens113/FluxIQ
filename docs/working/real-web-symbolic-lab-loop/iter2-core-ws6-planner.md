# Iteration 2 — Core WS-6: Subgoal-Stack Planner, Sequence Latching, Pagination, Drill-Down, Repeat Guard & Goal-Guided Safe Prober

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Outcome:** Done

## What Changed and Why

1. **`packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts`**
   - Fixed the live P1 `safe_probe` bug where `read` (declared `offeredOn: "shown"` with optional `target` in Zod) was emitted with `targetNodeId: undefined` and `{}`:
     - Uses canonical `environmentActionNodeParams(decl)` from `@fluxiq/contracts/environment-nodes` in `actionAcceptsNodeTarget(decl)`.
     - Rejects targetless calls in `isSafeExplorableCall` and skips node-targeted actions in the targetless environment-action loop; requires `decl.params.safeParse({ target: node.nodeId }).success` for targeted calls.
   - Replaced lexicographic hash `nodeId` selection with goal-guided ranking via `GoalGuidedSafeProbeInput` (`goal?`, `inferenceState?`): scores exact phrase hits (`+10`), token/lemma overlaps (`+4`), taxonomy `isSubtypeOf` matches (`+3`), `read_list` preference (`+6` on extraction goals, `+2` otherwise), control concept alignment (`nav_section`, `search_input`, `sort_control`, `next_batch`, `previous_batch`, `grid_container`, `record_row`, `detail_target`, `open_item`), and informative role/text signals (`-2` on unlabeled wrappers). Ties break by `isReadOnly`, `action`, `targetNodeId`.

2. **`packages/fluxiq/src/runtime/connections/planner/types.ts`**
   - Added `SymbolicGoalRunState` (structurally identical to WS-5's `GoalEvaluationRunState` from `./goal-check.ts` with `exactOptionalPropertyTypes` compatibility), `SymbolicSubgoalFrame`, `SymbolicForEachPhase`, `SymbolicForEachUpdate`, and `SymbolicRunTrackingState` (including `sourceDataEndIndex` so detail payloads never pollute `for_each` source items).
   - Extended `ResolveSymbolicStepInput` (`runState?`, `trackingState?`), `SymbolicDecision` (`latchedStepIndices?`, `subgoalStack?`, `forEachAction?`, `forEachUpdate?`), and `SymbolicBenchmarkLoopResult` (`trackingState?`).

3. **`packages/fluxiq/src/runtime/connections/planner/candidate-eval.ts`**
   - Added `batch_read` collection suppression inside `evaluateCandidateMatchesForRule` so already-read `(stateSignature, targetNodeId)` data actions emit `cycle_detected` runner-ups on `extract_data` (advancing cleanly to `next_batch` instead of looping even when marked `repeatable: true`).
   - Added `skipCycleCheck` for `for_each` return-to-source transitions (still gated by `repeatGuard`).
   - Added pure shared helpers: `buildBatchReadKey`, `collectBatchReadFactKeys`, `buildBatchReadContextFacts`, `isNodeGroundedWithConcept`, `hasNextBatchControlInView`, `countExtractedRows`, `extractForEachSourceItems`, `scoreCandidateForForEachItem`, `isCandidateReturnControl`, and `advanceSymbolicTrackingState`.

4. **`packages/fluxiq/src/runtime/connections/planner/resolve.ts`**
   - Connected to WS-5's 5-argument `evaluateGoalSatisfaction(goal, inferenceState, workingMemory, payloads, effectiveRunState)` and imported `GoalEvaluationRunState` from `./goal-check.ts`.
   - Fixed outer constraint leakage in `mergeActiveGoal`: only `any_of` alternatives inherit outer `constraints` / `select`; `sequence`, `for_each`, and `extract_data` subgoals never inherit outer filters or limits.
   - Replaced `break;` on unsatisfied `MethodRule` `{ kind: "subgoal" }` steps with recursive, cycle-safe Soar-style `expandMethodSubgoals` (canonical `serializeCanonicalJson(subAtom)` cycle check, emitting `decision.subgoalStack` and adding unsatisfied subgoal atoms to transition causal alignment).
   - Added `sequence` contiguous prefix step latching (`latchCompleted !== false`) returning `latchedStepIndices`.
   - Added `extract_data` `sort_applied` prerequisite subgoal emission (when `extraction.sort.applyInEnvironment === true`), `batch_read` fact injection, and unread-batch-before-`next_batch` ordering.
   - Added `resolveForEachStepPlan` handling `extract_source`, `open_next_item` (keeping `activeGoal: goal` so `active_goal_kind("for_each")` matches item-open rules and freezing `sourceDataEndIndex`), `run_item_goal`, `return_to_source` (keeping `activeGoal: goal` so return rules match), and `done`.

5. **`packages/fluxiq/src/runtime/connections/planner/session.ts`**
   - Removed duplicate `groundAttributeTextWithWsd` and switched to unified `groundAttributeText` with `wsdContext` (restoring WS-1 `parsed_metric`, `parsed_abbreviated_number`, `parsed_duration`, and `parsed_relative_time` observations in session loops).
   - Exported `buildNodeWsdContextMap` (and `NodeWsdBaseContext`) for reuse by `driver.ts`.
   - Threaded `SymbolicRunTrackingState` and `runState` through `executeSingleSessionStep`, updating state via `advanceSymbolicTrackingState`.

6. **`packages/fluxiq/src/runtime/connections/adapter/repeat-guard.ts`**
   - Added `ProgressAwareRepeatCheckInput`, `ProgressAwareRepeatRecordInput`, and `ProgressAwareSymbolicRepeatGuard` tracking per-entry `visitedItemIds` snapshots privately (preserving `SymbolicRepeatGuard` compatibility).
   - Permits revisiting `(stateSignature, actionKey)` during drill-down when `visitedItemIds` strictly grew since the prior step; still refuses unchanged-state non-repeatable repeats and true short cycles with zero new visited items.

7. **`packages/fluxiq/src/runtime/connections/adapter/driver.ts`**
   - Unified view grounding via `buildNodeWsdContextMap` + `groundAttributeText(..., { wsdContext })`.
   - Threaded `trackingState` and `runState` into `decideStep` and advanced via `advanceSymbolicTrackingState`.
   - Re-ranks `safe_probe` resolutions with `goal` and `inferenceState` via `selectSafeProbeCandidate` (since `knowledge-gap/types.ts` and `teacher-bridge.ts` are outside WS-6 owned paths).
   - Added pre-dispatch fail-closed guard refusing node-targeted actions with empty params and no `targetNodeId` (`endingCode: "target_ref_unresolved"`).
   - Fixed the `repeatable` catch-22 by recording data-returning actions (`actionDef?.returns === "data"`) in `plannerHistory` and `triedProbeKeys` (via `buildSafeProbeKey`) even when marked `repeatable: true`.
   - Passed `effectiveVisitedIds` and `isDrillDownReturn` to `repeatGuard.check` and `repeatGuard.record`.

8. **`packages/fluxiq/src/runtime/connections/planner/tests/subgoal-planner.test.ts`**
   - Added 6 closed-loop unit tests (zero web vocabulary, zero live sites, zero LLM):
     1. `nav -> search -> sort -> extract 2 batches (repeatable read_list) -> stops before batch 3 without leaking outer constraints`
     2. `latches completed sequence steps even after leaving step 1's view (and respects latchCompleted: false)`
     3. `expands MethodRule { kind: 'subgoal' } stacks and catches cyclic subgoals`
     4. `executes for_each drill-down + return in runSymbolicFluxNode without short_cycle_detected while still blocking real cycles`
     5. `ranks safe probes by goal relevance and never dispatches node-targeted read without targetNodeId`
     6. `produces identical WSD + WS-1 metric observations in driver.ts and session.ts`

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/planner/tests/subgoal-planner.test.ts` (final run after `exactOptionalPropertyTypes` edit)
   - `Test Files  1 passed (1)` / `Tests  6 passed (6)` / `Duration  3.31s` (tests 111ms).
2. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/planner/tests src/runtime/connections/adapter/tests src/runtime/connections/knowledge-gap/tests`
   - `Test Files  3 failed | 10 passed (13)` / `Tests  3 failed | 59 passed (62)` / `Duration  34.09s`.
   - Passed: `subgoal-planner.test.ts` (6/6), `driver.test.ts` (7/7), `live-slice.test.ts` (9/9), `verbnet-causal-planner.test.ts` (3/3), `knowledge-gap.test.ts` (7/7), `diagnose.test.ts` (2/2), `goal-check.test.ts` (5/5), `planner.test.ts` (3/3), `phase1-benchmarks.test.ts` (6/6), `action-spec.test.ts` (4/4).
   - Failed (all out-of-scope WS-4 / WS-5 files — not edited):
     - `constraints.test.ts`: `expected [ 'workspace_tariff', 'base_tariff', 'container_price' ] to deeply equal [ 'workspace_tariff', 'base_tariff' ]`
     - `extraction-engine.test.ts`: `expected [] to deeply equal [ { title: 'First Story', ... } ]`
     - `session-wsd.test.ts`: `expected 'sort_control' to be 'place_order'`
3. `pnpm --filter fluxiq exec tsc --noEmit` (final run after `exactOptionalPropertyTypes` fix)
   - Exit code 2: **0 errors in all 8 WS-6 owned files.**
   - Remaining 2 out-of-scope failures: `src/framework/persistence/automation/connections/model-db/tests/fxkm-iter2-regressions.test.ts` (4 errors: `.find`/`.filter` on `ReadonlyMap`) and `src/runtime/connections/planner/extraction-engine.ts:174` (1 error: `exactOptionalPropertyTypes` on `value: JsonValue | undefined`).
4. `node scripts/structure-audit.mjs`
   - Exit code 1: **0 violations in all 8 WS-6 owned files** (cleared 2 earlier `statement-packing` hits in `resolve.ts` and `subgoal-planner.test.ts`). Only remaining repo violation: pre-existing `FAIL [working-docs] docs/working/README.md is out of date with the documents' header blocks`.
5. Line counts checked: `types.ts` 227, `candidate-eval.ts` 720, `resolve.ts` 670, `session.ts` 675, `driver.ts` 718, `repeat-guard.ts` 120, `safe-prober.ts` 610, `subgoal-planner.test.ts` 762 (all strictly under 800 lines).

## Not Verified

- Did not re-run live Chrome Lab benchmarks (outside worker scope; lead runs live verification).
- Did not edit or re-verify `knowledge-gap/types.ts` or `knowledge-gap/teacher-bridge.ts` (outside owned paths).
- Did not re-run `planner/tests` after the 3-line type-only `truth?: string | undefined` edit in `candidate-eval.ts` (`subgoal-planner.test.ts` and `tsc --noEmit` were re-run after that edit).
- Did not run `packages/fluxiq` full test suite or `packages/fxkm` Rust parity tests.

## Open Questions or Contradictions Found

1. **Follow-up in `knowledge-gap/types.ts` + `teacher-bridge.ts`:** Forwarding optional `goal` and `inferenceState` through `SelectSafeProbeInput` inside `resolveKnowledgeGap` will remove the single re-rank call in `adapter/driver.ts`.
2. **WS-4 / WS-5 integration failures observed (untouched, outside WS-6 ownership):**
   - `planner/tests/constraints.test.ts:322` fails because WS-4 added an L1 `field_projection` for `price` -> `container_price`.
   - `planner/tests/session-wsd.test.ts:201` fails because WS-4 added `l1.lex.sort_control` containing `"order by"`, outranking `"place_order"` on `order-btn`.
   - `planner/tests/extraction-engine.test.ts:440` and `planner/extraction-engine.ts:174` (`exactOptionalPropertyTypes`) belong to WS-5.
   - `model-db/tests/fxkm-iter2-regressions.test.ts` lines 193/221-224 have 4 `ReadonlyMap` type errors outside WS-6.
3. **WS-5 `goal-check.ts` signature update matched:** WS-5 added `runState?: GoalEvaluationRunState` as the **5th optional argument** (per lead's interface update message), and `resolve.ts` now passes it directly.
