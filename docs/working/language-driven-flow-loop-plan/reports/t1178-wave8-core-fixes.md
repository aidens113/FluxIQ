# Wave 8 Core Fixes Report (t1178)

## Outcome
Done (all 5 Wave 8 Core fixes, unit tests, and version bump `0.89.7` -> `0.89.8` implemented in `C:\Users\osrs_\FluxStuff\fxwork\t1178\!FluxIQ`).

- `node scripts/typecheck-changed.mjs` -> `typecheck-changed: 41 file(s) in 1 project(s), 0 error(s), 20.5 s` (exit `0`).
- `node scripts/structure-audit.mjs` -> `structure-audit: passed (478 warning(s), 1134 baselined).` (exit `0`).
- Targeted vitest run across 27 suites (`--minWorkers=1 --maxWorkers=2`): 26 files passed (`348 passed (349)`), including `no-web-words.test.ts` (`2 passed`); 1 pre-existing failure in `packages/fluxiq/src/runtime/llm/decision-handlers/tests/loop-decision.test.ts:235` unrelated to these changes (details below).

## What Changed and Why

### 0. Package Version & Workspace Dependencies
- `packages/fluxiq/package.json`: Bumped `"version"` from `"0.89.7"` to `"0.89.8"`.
- Rebuilt workspace packages `@fluxiq/contracts` and `@fluxiq/sdk` prior to Core checks.

### 1. Company Website P0 — Offline Draft Pruning, Walker Recovery, Unchanged Refusal & Stale `rowHandles`
- **Preserve initial entry step (`initial.core.run_node`):**
  - `packages/fluxiq/src/runtime/flow-authoring/draft/compose/dead-end.ts`: Exempt `initial.core.run_node` (`callId === "initial.core.run_node" || callId?.startsWith("initial.")`) from `dead_end` pruning whenever any later `kept` step exists in `ordered`.
  - `packages/fluxiq/src/runtime/flow-authoring/draft/compose/orphaned-dismiss.ts`: Guarded initial entry steps from being marked as orphaned dismissals.
  - Tests: `packages/fluxiq/src/runtime/flow-authoring/draft/compose/tests/compose.test.ts` (`38 passed`).
- **Recover cleanly after optional interruption-dismissal mismatch:**
  - `packages/fluxiq/src/client-gateway/trace-state/types.ts`, `packages/fluxiq/src/client-gateway/trace-state/walker.ts`: Added `optional?: boolean` to `ClientGatewayTraceStateCommand` and `answer(..., options?: { optional?: boolean })`; tracked `recoverableByPlaceTransition` so `argument_mismatch` on optional / `oneTimeLayer` dismissal acts allows subsequent self-contained `absolute` `page_move` transitions to realign cleanly on the recording (`offRecording = false`, `positionLost = false`) instead of permanently poisoning them with `after_unrecorded_act`.
  - Tests: `packages/fluxiq/src/client-gateway/trace-state/tests/walker.test.ts` (`39 passed`).
- **Stop re-running offline check on unchanged `draftSignature` after `change_approach` / `finish_with_best`:**
  - `packages/fluxiq/src/framework/automation-service/service/answer-first/offline-engine/unchanged-refusal.ts`, `after-draft.ts`, `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/run-attempt.ts`: Removed the `finishWithBest === true ||` bypass in `unchanged-refusal.ts`; returning `{ unchangedStop: true }` when repair returns with `draftSignature` unchanged stops `after-draft.ts` immediately without re-running offline verification.
  - Tests: `packages/fluxiq/src/framework/automation-service/service/answer-first/offline-engine/tests/unchanged-refusal.test.ts` (`1 passed`), `after-draft.test.ts` (`15 passed`).
- **Clear stale `rowsKept.handles` across round boundaries:**
  - `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/feed.ts`, `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/flow-stage.ts`, `rounds.ts`, `run-attempt.ts`: Added `clearRowHandles()` on the feed and called it after `flow-stage.ts` replay, on round reset and `withinRun` `finally` in `rounds.ts`, and before `round-note` in `run-attempt.ts` repair so stale `rowsKept.handles` (`rows-1..rows-4`) do not persist across rounds.
  - Tests: `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/tests/round-note.test.ts` (`18 passed`).

### 2. Bigbox Retail P0 — `rowPreviews` Column Selection, Markers & Scalar Read Evidence
- **Resolve `labelColumn` from declared metadata first and carry discriminating markers:**
  - `packages/fluxiq/src/runtime/result-verification/flow-less/read-pages-shown.ts`, `judged-summary.ts`: `resolvedLabelColumn` now prioritizes `processing.declared.columns[0]` and `declaration.bindings`, then `summary.rows.columns[0]`, then `evidencePage.fields`, and scores raw fallback keys to reject sparse columns (null on most rows, e.g. `span_1` 1/15) or raw reference/identifier columns (`://`, `/...`) in favor of dense descriptive text columns. Added `extractRowMarkers` from `declared.where`, `declared.anyOf`, `leftOut.where`, and `evidencePage.conditions`, attaching screened `markers` on `resultEvidence.pages[i].rowPreviews`.
  - Tests: `packages/fluxiq/src/runtime/result-verification/flow-less/tests/read-pages.test.ts` (`9 passed`).
- **Preserve small scalar verification reads in evidence:**
  - `packages/fluxiq/src/framework/environments/evidence/hooks/judge/data-facts.ts`: Added `isSmallScalarRows` so `data.rows` is preserved when `data.captured === 1` and the captured row is a small single scalar row (e.g. `[["best_match"]]`).
  - Tests: `packages/fluxiq/src/framework/environments/evidence/hooks/judge/tests/project.test.ts` (`5 passed`).

### 3. Auction Marketplace P0/P1 — Superseded `working` Summarization, `ephemeral` Cache, Contradictory `no`, Inclusive Clauses & `core.loop_decision` Gating
- **Summarize superseded working reads:**
  - `packages/fluxiq/src/runtime/result-verification/flow-less/judged-summary.ts`: Added `summarizeSupersededWorkingReads` to omit raw `rows` (`superseded: true, rowsOmitted: N`) on superseded `working` entries (explicitly replaced in `sourceReplacements.receipts`, `carried: true` when non-carried active `pages` exist, older version of the same step, or superseded same `datasetId`) while keeping unsuperseded companion reads intact.
  - Tests: `read-pages.test.ts` (`9 passed`), `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/tests/working-rows.test.ts` (`14 passed`), `packages/fluxiq/src/runtime/result-verification/flow-less/tests/window-fitting-order.test.ts` (`6 passed`), `packages/fluxiq/src/runtime/result-verification/result-evidence/tests/screen.test.ts` (`6 passed`).
- **Remove `cache_control: ephemeral` on one-shot final judge `resultSummary` block:**
  - `packages/fluxiq/src/runtime/models/providers/anthropic/continuation.ts`: Removed `cache_control: { type: "ephemeral" }` from `judgeBlock`; extracted `contradictoryVerdict` in `extractRetryFeedback`.
  - Tests: `packages/fluxiq/src/runtime/models/providers/anthropic/tests/run-mwohvt8n-continuation.test.ts` (`3 passed`), `judge-held-whole.test.ts` (`4 passed`), `packages/fluxiq/src/runtime/llm/anthropic/tests/environment-run-cache-prefix.test.ts` (`1 passed`), `packages/fluxiq/src/runtime/llm/tests/provider-cache-prefix.test.ts` (`19 passed`).
- **Normalize/re-ask contradictory `answersRequest: "no"` with zero defects/exploration/patch:**
  - `packages/fluxiq/src/runtime/result-verification/verdict/from-diagnosis.ts`, `packages/fluxiq/src/runtime/result-verification/flow-less/named-contradiction.ts`, `judge.ts`: Normalized `answersRequest: "no"` when `defects.length === 0 && !explorationNeeded && !patchNeeded` to `unsure`, excluded it from named contradictions, and re-asked once in `judge.ts` with `contradictoryVerdict` before settling as `unsure`.
  - Tests: `packages/fluxiq/src/runtime/result-verification/verdict/tests/semantic-evidence.test.ts` (`6 passed`), `packages/fluxiq/src/runtime/result-verification/flow-less/tests/judge.test.ts` (`45 passed`), `named-contradiction.test.ts` (`5 passed`).
- **Clarify inclusive clauses in generic judge instructions (zero web words):**
  - `packages/fluxiq/src/runtime/result-verification/flow-less/question.ts`, `packages/fluxiq/src/runtime/llm/diagnosis-instructions.ts`, `packages/fluxiq/src/runtime/llm/deepseek/tests/system-prompt-pins.json`: Added domain-neutral wording clarifying that inclusive clauses ("items that also offer X count; Y-only do not") permit X rather than requiring X; updated prompt pins.
  - Tests: `packages/fluxiq/src/runtime/llm/deepseek/tests/system-prompt.test.ts` (`45 passed`), `packages/fluxiq/src/runtime/llm/provider-task/tests/no-web-words.test.ts` (`2 passed`).
- **Gate `core.loop_decision` exposure on active loop-check waiting state:**
  - `packages/fluxiq/src/runtime/llm/evidence-loop.ts`, `packages/fluxiq/src/runtime/llm/repeat-guard/loop-detection/attempt-record.ts`, `watch.ts`: Dynamically gated `core.loop_decision` in `offered` (`fixedOffered()`) and `eligibleNow()` on `handling.loops.record.awaitingDecision`, clearing `awaitingDecision` on progress in `watch.ts` (`cleared()`). Updated tool-exposure expectations in `loop-decision.test.ts` and `no-count-ends.test.ts`.
  - Tests: `packages/fluxiq/src/runtime/llm/evidence-loop/tests/no-count/tests/no-count-ends.test.ts` (`12 passed`), `packages/fluxiq/src/runtime/llm/decision-handlers/tests/model-decision.test.ts` (`2 passed`), `packages/fluxiq/src/runtime/llm/evidence-loop/tests/request-prefix.test.ts` (`1 passed`), `packages/fluxiq/src/runtime/llm/decision-handlers/tests/loop-decision.test.ts` (`14 passed / 1 pre-existing fail`).

### 4. MDN & YouTube P1 — Prose-vs-Row `process: null` Handling
- `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/feed.ts`, `stage.ts`, `result-processing/completion.ts`, `attempt/round.ts`: Passed `result` into `automationStudioAnswerFirstApplyCompletionProcessing`; preserved existing valid `set_result_processing` criteria when `complete` omits or nulls `process` on tabular tasks; allowed `complete` with `processing: { process: null }` + non-empty `result.answer` on non-tabular tasks (`!requiresData && !askedColumns.length`) to clear existing row mode (`allowClearToActionOnly: true`, `task: null`, `readiness: not-applicable`) so prose `result.answer` renders cleanly.
- Tests: `packages/fluxiq/src/framework/automation-service/service/answer-first/result-processing/tests/processing.test.ts` (`11 passed`), `packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/processing.test.ts` (`4 passed`), `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/tests/processing-repeat.test.ts` (`1 passed`).

### 5. Company Website P1 — `repeat_check` Recovery After Mid-Action Overlay Dismissal & `set.declaration.bindings` Feedback
- **Allow retry on same pre-view digest after mid-action interruption cleared:**
  - `packages/fluxiq/src/runtime/llm/repeat-guard/outcomes.ts`: Recorded `failedWithViewChange` when a failed call produced a different state (`call.stateAfter !== state`), and cleared those failed entries once a subsequent non-refused call restores `stateAfter`.
  - Tests: `packages/fluxiq/src/runtime/llm/repeat-guard/tests/outcomes.test.ts` (`22 passed`).
- **Show output-alias mappings in `set.declaration.bindings` feedback:**
  - `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/feed.ts`, `result-processing/amend.ts`: Exposed `columnAliases()` and formatted alias mappings (`asked <- field`, e.g. `name <- h3`) in feedback copy `evidence.set.declaration.bindings` while leaving bound field IDs unchanged.
  - Tests: `packages/fluxiq/src/framework/automation-service/service/answer-first/result-processing/tests/processing.test.ts` (`11 passed`).

## Commands Run and Observed Results
All commands ran inside `C:\Users\osrs_\FluxStuff\fxwork\t1178\!FluxIQ` after final edits (except the initial workspace dependency builds before Core test execution):

1. `pnpm.cmd --filter @fluxiq/contracts build` and `pnpm.cmd --filter @fluxiq/sdk build` -> built cleanly prior to Core checks.
2. `node scripts/typecheck-changed.mjs` *(note: root `package.json` uses `scripts/typecheck-changed.mjs`; `pnpm.cmd typecheck-changed` is not defined as a root script)*:
   - Observed: `typecheck-changed: 41 file(s) in 1 project(s), 0 error(s), 20.5 s` (exit `0`).
3. `node scripts/structure-audit.mjs`:
   - Observed: `structure-audit: passed (478 warning(s), 1134 baselined).` (exit `0`).
4. `pnpm.cmd vitest run packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/tests/processing-repeat.test.ts`:
   - Observed: `Test Files 1 passed (1)`, `Tests 1 passed (1)` (`2609ms`, exit `0`).
5. Consolidated 27-suite targeted Vitest run (`pnpm.cmd vitest run --minWorkers=1 --maxWorkers=2 ...` covering all changed modules, `no-web-words.test.ts`, and Anthropic cache-prefix tests):
   - Observed (`Test Files 1 failed | 26 passed (27)`, `Tests 1 failed | 348 passed (349)`, Duration `145.27s`):
     - `packages/fluxiq/src/runtime/llm/deepseek/tests/system-prompt.test.ts`: 45 passed (42ms)
     - `packages/fluxiq/src/runtime/result-verification/flow-less/tests/judge.test.ts`: 45 passed (182ms)
     - `packages/fluxiq/src/runtime/llm/tests/provider-cache-prefix.test.ts`: 19 passed (208ms)
     - `packages/fluxiq/src/runtime/llm/repeat-guard/tests/outcomes.test.ts`: 22 passed (25ms)
     - `packages/fluxiq/src/client-gateway/trace-state/tests/walker.test.ts`: 39 passed (37ms)
     - `packages/fluxiq/src/runtime/flow-authoring/draft/compose/tests/compose.test.ts`: 38 passed (34ms)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/tests/working-rows.test.ts`: 14 passed (272ms)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/result-processing/tests/processing.test.ts`: 11 passed (238ms)
     - `packages/fluxiq/src/runtime/llm/evidence-loop/tests/no-count/tests/no-count-ends.test.ts`: 12 passed (463ms)
     - `packages/fluxiq/src/runtime/llm/decision-handlers/tests/loop-decision.test.ts`: 14 passed, 1 failed (146ms) — `what the Lab sees of a decision > is a step folder with the decision and the repeat it was about` (`AssertionError: expected [] to have a length of 1 but got +0` at line 235)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/tests/round-note.test.ts`: 18 passed (38ms)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/offline-engine/tests/after-draft.test.ts`: 15 passed (28ms)
     - `packages/fluxiq/src/runtime/result-verification/flow-less/tests/read-pages.test.ts`: 9 passed (30ms)
     - `packages/fluxiq/src/runtime/llm/evidence-loop/tests/request-prefix.test.ts`: 1 passed (2846ms)
     - `packages/fluxiq/src/runtime/result-verification/flow-less/tests/named-contradiction.test.ts`: 5 passed (59ms)
     - `packages/fluxiq/src/runtime/result-verification/flow-less/tests/window-fitting-order.test.ts`: 6 passed (45ms)
     - `packages/fluxiq/src/runtime/llm/provider-task/tests/no-web-words.test.ts`: 2 passed (2384ms)
     - `packages/fluxiq/src/runtime/result-verification/result-evidence/tests/screen.test.ts`: 6 passed (114ms)
     - `packages/fluxiq/src/runtime/llm/anthropic/tests/environment-run-cache-prefix.test.ts`: 1 passed (5747ms)
     - `packages/fluxiq/src/runtime/models/providers/anthropic/tests/judge-held-whole.test.ts`: 4 passed (7ms)
     - `packages/fluxiq/src/runtime/models/providers/anthropic/tests/run-mwohvt8n-continuation.test.ts`: 3 passed (17ms)
     - `packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/processing.test.ts`: 4 passed (21731ms)
     - `packages/fluxiq/src/framework/environments/evidence/hooks/judge/tests/project.test.ts`: 5 passed (11ms)
     - `packages/fluxiq/src/runtime/llm/decision-handlers/tests/model-decision.test.ts`: 2 passed (56ms)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/offline-engine/tests/unchanged-refusal.test.ts`: 1 passed (8ms)
     - `packages/fluxiq/src/runtime/result-verification/verdict/tests/semantic-evidence.test.ts`: 6 passed (14ms)
     - `packages/fluxiq/src/framework/automation-service/service/answer-first/attempt/tests/processing-repeat.test.ts`: 1 passed (1616ms)

## Not Verified
- Full repository Vitest suite (`pnpm test`) and full package build (`pnpm --filter fluxiq build`) were not executed; validation ran targeted suites covering all modified modules plus repo-level `typecheck-changed`, `structure-audit`, and `no-web-words.test.ts`.
- Live end-to-end Wave 8 web-extension scenario runs (Company Website, Bigbox Retail, Auction Marketplace, MDN, YouTube) against a running FluxIQ Core server were not executed from this Core worktree.

## Open Questions or Contradictions Found
- **Pre-existing failure at `packages/fluxiq/src/runtime/llm/decision-handlers/tests/loop-decision.test.ts:221-237`:** `what the Lab sees of a decision > is a step folder with the decision and the repeat it was about` sets `process.env.FLUXIQ_LLM_STEP_LOG_DIR`, whereas `packages/fluxiq/src/runtime/llm/step-log/directory.ts` (commit `6ec98dc4e`, *Settings E8: move server-only settings to file/server layer and delete legacy env reads*) reads `server.llmStepLogDir` from `activeServerSettings` instead of the legacy env var. Left untouched because that pre-existing test/settings mismatch is outside this brief's scope.
- **Script name note:** `pnpm.cmd typecheck-changed` is not registered in the root `package.json`; the repo's changed-files typecheck command is `node scripts/typecheck-changed.mjs`.
