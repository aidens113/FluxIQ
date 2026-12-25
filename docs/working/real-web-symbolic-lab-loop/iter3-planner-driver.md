# Iteration 3: Core Planner, Extraction, Safe-Prober & Driver Hardening

## Outcome

Partial — all owned Core fixes, end-to-end tests, and TypeScript checks pass (`15/15` test files, `67/67` tests, `tsc --noEmit` exit `0`), while `node scripts/structure-audit.mjs` reports `2` remaining `bounds-register` violations: one in our owned `safe-prober.ts` (`DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES`, requested by the brief, needs registration in `scripts/structure-audit/bounds-register.json` outside our owned paths) and one in unowned `goal-compiler/filter-parser.ts:269`.

## What changed and why

1. **Non-fatal `safe_probe` failure recovery & dense offline recordings (`adapter/driver.ts`, `knowledge-gap/teacher-bridge.ts`, `knowledge-gap/types.ts`)**
   - In `runSymbolicFluxNode` (`adapter/driver.ts`), exploratory `safe_probe` calls that return `ok: false` (e.g., `hover` revealing nothing) no longer abort with `action_dispatch_failed`. They remain recorded in `triedProbeKeys`, `repeatGuard`, and `plannerHistory` so they are never repeated on the same state, do not pollute `dataReturned`, do not falsely commit `forEachUpdate`, and increment `consecutiveNoProgressProbes`.
   - Unchanged-state failed `safe_probe` attempts are omitted from `recordings`, and all recorded entries now use dense `stepIndex: recordings.length` so `default-host.ts` (`buildStepsAndRecordings`) and `verifyCompiledFlowOffline` never hit `recording_order_mismatch` or continuity failures.
   - `driver.ts` now passes `activeProbeGoal` (`mergeActiveSubgoalForProbe(input.goal, decision.goalEvaluation.activeSubgoal)`), `inferenceState`, `consecutiveNoProgressProbes`, and `maxConsecutiveNoProgressProbes` directly into `resolveKnowledgeGap` (eliminating duplicate unguided `selectSafeProbeCandidate` calls so `onGapResolution` sees the exact selected goal-guided probe).
   - `teacher-bridge.ts` appends a plain note to `reasonForPause` when probing stopped due to `probeBudgetExhausted`.

2. **Fruitless `safe_probe` boilerplate read-storm prevention (`knowledge-gap/safe-prober.ts`)**
   - Exported `DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES = 5` as the shared bound on consecutive no-progress probes before escalating to `teacher` / `waiting_for_person`.
   - Split `role` and `kind` tokens (handling bracketed kinds such as `field[search]`, `list[items]`) into data-container, chrome-container, interactive-control, and passive-content role classes.
   - Passive inspection probes (`read`, `hover`, `focus`, `inspect`) are now skipped on static/non-interactive boilerplate nodes that have no interactive role/action and zero goal relevance.
   - For `read_list` probes, `scoreNodeForProbe` now strongly boosts data-container roles and sublinear container size (`Math.round(Math.log2(sizeSignal + 1) * 6)`, no hard cap) and penalizes chrome containers/labels (`nav`, `footer`, `sponsor`, etc.).

3. **Multi-clause `sequence`, `select`, `extract_data`, and `for_each` hardening (`planner/`)**
   - `planner/action-spec.ts`: added `matchOptionFromList`, `isOptionSelectAction`, and `isOptionParamKey`, wired into `resolveActionSpec` so option-selection actions (`select`, `select_option`, `choose`, `set_option`, `pick_option`) automatically map requested values to the exact matching label from `node.attributes.options` (exact > whole-word phrase > substring > token overlap, preserving original casing and list order).
   - `planner/candidate-ranking.ts` (new, exported via `planner/index.ts`):
     - `scoreCandidateTargetMatch`: prefers exact/whole-word/prefix/token target-label matches on actionable control roles for unconstrained `achieve_facts` steps, and boosts dropdowns whose `options` match the requested option label.
     - `scoreCandidateDataCollection`: prefers `read_list` on primary data tables/lists (using `sourceHint`, requested `goal.fields` against node/child headers, data-container role, chrome penalty, and sublinear `Math.round(Math.log2(itemCount + 1) * 10)` size scoring) over tiny nav/sponsor lists.
   - `planner/resolve.ts`:
     - Applies `scoreCandidateDataCollection` when multiple data-returning candidates compete on the same layer/alignment for `extract_data`.
     - After the primary collection on a view has been read (`alreadyReadThisView === true`), `next_batch` now ranks ahead of secondary unvisited `read_list` collections on the same view even if `read_list` has higher `supportCount`.
     - Applies `scoreCandidateTargetMatch` for unconstrained `achieve_facts` steps when comparing candidates from the same rule or tied on layer, alignment, and `totalScore`.
     - Fixed a `for_each` bug in `resolveForEachStepPlan`: `itemRunState` now clears `batchesRead` (`undefined`) when evaluating `itemGoal` so the outer source's `batchesRead === 1` no longer falsely refutes `itemGoal: { kind: "extract_data", extraction: { batchLimit: 1 } }` on arrival at item 1.
   - `planner/extraction-engine.ts` & `planner/for-each-shaping.ts` (new, exported via `planner/index.ts`):
     - `remapRowColumns` now falls back from `col.key` to `col.label`, `col.name`, or `col.header`.
     - `extractAndShapeRecords` now enriches from working memory whenever any row is missing a requested field (previously skipped if any other row already had it).
     - Extracted `collectExtractGoals`, `findForEachGoal`, and `tryShapeForEachOutputs` into `planner/for-each-shaping.ts` (keeping `extraction-engine.ts` under 800 lines and cycle-free); `shapeSymbolicRunOutputs` now merges leading `for_each` source rows with subsequent per-item detail payloads when `source` and `itemGoal` have distinct field sets, avoiding phantom null rows and preserving existing single-payload/same-field behavior.

4. **End-to-end tests added**
   - `knowledge-gap/tests/safe-probe-recovery.test.ts`: non-fatal `hover` probe failure recovery + dense offline verification, plus 120-paragraph boilerplate skipping, primary `read_list` ranking, and bounded no-progress probe escalation to `teacherPort`.
   - `planner/tests/end-to-end-fixture.ts` & `planner/tests/end-to-end-hardening.test.ts`:
     - Nav-click exact label match (`"Show"` over `"Showroom"`, paragraph `"Show"`, `"Show archived releases"`) + 2-page `read_list` beating nav/sponsor lists + `next_page` over higher-support secondary `read_list` + numeric filter + dedupe + `col.label` remapping + column projection + `compileSymbolicTraceToFlow` + `verifyCompiledFlowOffline` + Attempt-2 `replayCompiledSymbolicFlow` with `0` reasoning decisions.
     - Search `type` (`kind: "field[search]"`, generic `"Query"` label) + `press_key Enter` + `select` fuzzy option resolution (`"submission newest"` -> `"Submission date (newest first)"` on the sort dropdown, skipping language filter dropdown) + 2-page `extract_data` + offline verify.
     - `for_each` top-2 drill-down with `itemGoal.extraction.batchLimit: 1`, return-to-index, merged `source + detail` columns (`["id", "label", "summary"]`), and offline verify.

## Commands run and observed results

- Baseline: `Set-Location D:\FluxIQ_Connections_Experimental\packages\fluxiq; $env:NODE_OPTIONS="--max-old-space-size=4096"; npx vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/planner/tests/ src/runtime/connections/adapter/tests/ src/runtime/connections/knowledge-gap/tests/`
  - Exit `0`: `Test Files 13 passed (13)`, `Tests 62 passed (62)`, `28.29s`.
- Final vitest with brief's exact flags (`--pool=forks --poolOptions.forks.singleFork`):
  - Before final 1-file test tweak (`task-107`): Exit `1`, `14 passed | 1 failed (15)`, `66 passed | 1 failed (67)` (only `safe-probe-recovery.test.ts` test 1 needed stronger target label match so `hover` ran before `activate`).
  - Targeted `safe-probe-recovery.test.ts` after tweak (`task-125`): Exit `0`, `1 passed (1)`, `2 passed (2)`.
  - Re-running all 15 files with `--pool=forks --poolOptions.forks.singleFork` (`task-146` and retries): crashed inside `tinypool@1.1.1` on Node `v22.11.0` (`RangeError: Maximum call stack size exceeded` / `Worker exited unexpectedly` even at `400ms` with 20 GB free RAM).
  - Full 15-file run with `--pool=threads --poolOptions.threads.singleThread` (`task-156`): Exit `0`, `Test Files 15 passed (15)`, `Tests 67 passed (67)`, `18.49s`.
- Typecheck: `node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --pretty false` in `packages/fluxiq` (`task-142`): Exit `0` (0 diagnostics).
- Structure audit: `node scripts/structure-audit.mjs` (`task-108`, after removing the 3 unnecessary `min`/`slice` bounds and splitting `end-to-end-fixture.ts`):
  - Exit `1`: `structure-audit: 2 violation(s) across 1 rule(s).`
    - `FAIL [bounds-register] packages/fluxiq/src/runtime/connections/goal-compiler/filter-parser.ts:269` (`stripTrailingHeadRecordNoun:length:2`) — outside owned paths.
    - `FAIL [bounds-register] packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts:21` (`DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES`) — needs registration in `scripts/structure-audit/bounds-register.json` (outside owned paths).
  - `0` violations for `web-vocabulary`, `file-lines`, `import-cycles`, `imports`, `exported-values`, `naming`.

## Not verified

- Live web runs against `pypi` / `arxiv` / real browser extension (`D:\FluxIQWebExtension-Connections-Experimental` was out of scope).
- `symbolic-run.ts` (located outside owned paths; see below) and `default-host.ts` end-to-end integration with `.fxkm` / Rust runtime fallback.
- Full repo `pnpm check` / `pnpm test` across unrelated packages.

## Open questions or contradictions found

1. **Path mismatch in brief:** `packages/fluxiq/src/runtime/connections/adapter/symbolic-run.ts` does not exist. The actual file is `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts` (outside owned paths, left untouched). Inspected read-only: its `dispatch` wrapper only emits step telemetry (`succeeded`/`failed`); the `action_dispatch_failed` abort lived in `adapter/driver.ts` (fixed).
2. **`bounds-register.json` entry needed (outside owned paths):** `DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES = 5` in `knowledge-gap/safe-prober.ts:21` is explicitly requested by the brief to bound consecutive no-progress probes. Lead should register it in `scripts/structure-audit/bounds-register.json` (class `"safety"` or `"rule"`).
3. **Unowned `goal-compiler` audit violation:** `packages/fluxiq/src/runtime/connections/goal-compiler/filter-parser.ts:269` (`stripTrailingHeadRecordNoun:length:2`) currently fails `bounds-register` in `structure-audit.mjs` (left untouched).
4. **Observation on `default-host.ts` (`ts_reference` fallback, read-only, untouched):** When falling back to TS for `for_each`, `extract_data` with `filter`/`batchLimit`/`rowLimit`/`dedupeBy`/`sort`, or latched `sequence`, `default-host.ts` rebuilds `groundedWm` inside `decideStep` without `previous` or `dataReturned` (only `latestCleanView`), so diff-based observations (`appeared_node`, `changed_attr`) would not appear on that fallback path if rules depend on them.
5. **Observation on `default-host.ts` Flow persistence:** `verifyOffline` + `onSaveRecording` in `driver.ts` align with `default-host.ts`'s `buildStepsAndRecordings` once failed unchanged `safe_probe` entries are omitted and `stepIndex` stays dense (`recordings.length`). No false offline mismatch remains for `read_list`, `sequence`, `extract_data`, or `for_each` in our offline verifier tests.
6. **Pre-existing dirty files left untouched:** `git status` showed pre-existing changes under `goal-compiler/**` and `docs/working/**` outside our owned paths.
