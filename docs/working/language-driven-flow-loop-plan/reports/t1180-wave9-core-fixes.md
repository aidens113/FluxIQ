# Wave 9 Core Root-Cause Fixes (`t1180`)

## Outcome
Done. All five Wave 9 Core root causes in `packages/fluxiq` are fixed, covered by targeted unit tests, verified with zero TypeScript errors across all 38 changed files, zero `structure-audit` violations, and zero `no-web-words` violations. `packages/fluxiq/package.json` is bumped from `0.89.8` to `0.89.9`.

## What changed and why

### 1. Fan-Out / Drill-Down P0 — Cross-page multi-column row accumulation (`result-feed/`, `result/`, `records/`, `result-processing/`)
- **Root cause:**
  1. `PLACE_PATTERN` in `packages/fluxiq/src/engine/automation/records/read/place.ts` rejected `/` and `:` in `place` values (so path/URI item places such as `"/crates/serde"` or `"location=/items/alpha"` became `undefined`).
  2. `isIncompatibleFollowUp` in `result-feed/feed.ts` rejected switching from an incomplete summary listing read to a multi-column `record:` read (or a follow-up covering more requested/processing columns) as incompatible (`!overlap` / `missingRequired`), demoting the `record:` reads into `workingOnlySteps` and trapping completion in `answer_first.not_asked_table`.
  3. `automationStudioAnswerFirstResultOutputGroup` (`result/output-group.ts`) filtered prior sibling reads using `sameGroupWhere`, which excluded earlier visited item steps whenever their `where` address differed or `state === undefined`; `superseded` (`result/page-set.ts`) also skipped cross-page replacement unless `other.where === page.where`.
  4. `rows()` in `result-feed/feed.ts` fell back to empty `[]` columns when `answer.columns` and `step.reads.fields` were empty, and its legacy `processed(...)` projection required exact `Object.hasOwn(row, column)` without resolving requested aliases like `"repository URL"` against `"repositoryUrl"`; additionally `automationStudioAnswerFirstStepsWithResultProcessing` (`result-processing/processing.ts`) only wrote `recordOutput.process` onto `outputGroup` leaders rather than folded sibling steps (`step.folded`).
- **Fix:**
  - Widened `PLACE_PATTERN` in `packages/fluxiq/src/engine/automation/records/read/place.ts` to accept rooted paths, `scheme://...` URIs, and `name=value` tokens whose values carry `/` or `:` or URIs while preserving existing validation rejections.
  - Extracted `packages/fluxiq/src/framework/automation-service/service/answer-first/result/record-series.ts` (exported via `result/index.ts`) identifying 1-row multi-column cross-page record series (`record:...` or non-slice-pager `place`), updated `result/output-group.ts` to accumulate all matching `listKey` record-series steps across distinct item locations and `where` addresses, and updated `result/page-set.ts` so re-reading the exact same `listKey` + `place` replaces only that item's page (even when `where` is omitted or changed) while keeping all distinct `place`s.
  - Extracted `packages/fluxiq/src/framework/automation-service/service/answer-first/result-feed/follow-up-compatibility.ts` (exported via `result-feed/index.ts`) to allow switching into a 1-row multi-column `record:` extraction or a read strictly reducing missing requested/processing columns (matching via `automationStudioResultHeldColumn`), switched `rows()` column fallback to `[...groupColumns(group)]`, resolved asked column aliases cleanly in legacy `processed(...)` row projection, and included `step.folded` ids in `automationStudioAnswerFirstStepsWithResultProcessing` (`result-processing/processing.ts`).
  - Added tests: `engine/automation/records/read/tests/record-place.test.ts`, `result/tests/record-series.test.ts`, and `result-feed/tests/record-series-fanout.test.ts`.

### 2. SPA Node-Handle Suffix Growth P0 (`environment-nodes/identity/ids/`, `framework/environments/evidence/run-views/`)
- **Root cause:** `ids.ts` recorded every retired handle in a blind `#used` Set across views, and `run-views/ids.ts` seeded all previously seen hashes identically, so revisiting an earlier SPA view collided with dead nodes from intermediate views and grew suffixes (`nk6uu` -> `nk6uuf` -> `nk6uuf6` -> ...).
- **Fix:**
  - Updated `packages/fluxiq/src/runtime/environment-nodes/identity/ids/ids.ts` (`#retired = new Map<string, Assigned>()`) and widened `mint.ts` (`{ has(id: string): boolean }`) so Pass 2 retires unpaired `#previous` nodes and only blocks reuse of a retired ID when `#conflictsWithRetired` finds a different identity key or `environmentNodesContradict(entry, earlier)` holds—allowing unchanged nodes on SPA revisits to reclaim their original short hashes cleanly.
  - Updated `packages/fluxiq/src/framework/environments/evidence/run-views/ids.ts` to track `#preRestartRetired` solely across persisted host restarts while scoping in-process disambiguation to live view IDs (and conflicting retired nodes).
  - Updated `runtime/environment-nodes/identity/ids/tests/ids.test.ts` and `framework/environments/evidence/tests/run-views.test.ts` with 4-revisit SPA hash stability tests.

### 3. Mechanical Judge Defect Verification P0 (`runtime/result-verification/`)
- **Root cause:** Judge diagnoses claiming `kept_not_asked`/`wrong_value` on unkept/nonexistent rows (Bigbox), `asked_missing` on already-kept rows (Auction), or alleging an unapplied `where: { field, absent: true }` exclusion when `processing` excluded the marker and kept `rowPreviews` showed none were trusted verbatim as `"no"`.
- **Fix:**
  - Added `packages/fluxiq/src/runtime/result-verification/verdict/verify-defects.ts` (exported via `verdict/index.ts`), wired into `verdict/from-diagnosis.ts`, `verdict/result-verdict.ts`, `flow-less/asked-missing-refuted.ts`, and `flow-less/judge.ts`: drops ungrounded `kept_not_asked`/`wrong_value` (when complete kept rows are known), `asked_missing` matching kept rows/cells (`automationStudioResultMatchKeptRow`), and false `where: { field, absent: true }` claims backed by declared `processing.where` and unmarked kept `rowPreviews`; normalizes verdict to `"unsure"` when 0 defects remain and `!explorationNeeded && !patchNeeded`.
  - Added `packages/fluxiq/src/runtime/result-verification/verdict/tests/verify-defects.test.ts` (5 tests).

### 4. Anthropic Prompt Cache Stability & Loop Hygiene P1 (`runtime/llm/`)
- **Root cause:** Dynamically toggling `core.loop_decision` inside `eligibleNow` mid-run changed the Anthropic `tools` array and busted the cached prefix; rejected `core.loop_decision` calls lacked visible answer step logs; and `repeat-guard/retry-later.ts` exempted unbounded consecutive identical `environment.view_not_settled` failures on an unchanged view digest from loop escalation.
- **Fix:**
  - Kept `core.loop_decision` constant in `evidence-loop.ts` (`fixedOffered` / `eligibleNow`) across turns and enforced `"core.loop_decision.not_requested"` / `"core.loop_decision.ask_person_not_offered"` refusals in `decision-handlers/model-decision.ts`.
  - Registered `AUTOMATION_STUDIO_LLM_LOOP_DECISION_TOOL_ID` + refusal feedback in `step-log/answer-step.ts` and `evidence-loop/trace.ts` so rejected `core.loop_decision` calls always emit step folders and `steps/index.md` error feedback.
  - Updated `repeat-guard/outcomes.ts`, `repeat-guard/retry-later.ts` (using existing registered `AUTOMATION_STUDIO_LLM_EVIDENCE_MAX_REFUSED_REPEATS_IN_A_ROW`), `decision-handlers/loop-check.ts`, and `decision-handlers/refusal-run.ts` so `>= 3` consecutive identical `environment.view_not_settled` failures on an unchanged view digest stop being exempted and escalate on the loop ladder.
  - Updated `loop-decision.test.ts`, `refusals-of-one-kind.test.ts`, and `outcomes.test.ts`.

### 5. Wikipedia `refresh-view.ts` Probe Timeout P1 (`framework/environments/evidence/run-node/retries/refresh-view.ts`)
- **Root cause:** Hardcoded `3_250 ms` `backoffMs` abort cutoff terminated slow document captures (~4.8s) prematurely and allowed concurrent/retried callers to queue overlapping probes.
- **Fix:**
  - Exported `COMMAND_ANSWER_MARGIN_MS` and `resolveClientGatewayConfig` from `packages/fluxiq/src/client-gateway/index.ts`.
  - Updated `refresh-view.ts` to derive `VIEW_REFRESH_PROBE_TIMEOUT_MS = resolveClientGatewayConfig().commandTimeoutMs` (`30_000 ms`, backstop `+ COMMAND_ANSWER_MARGIN_MS`), deduplicate active probes per `(port, sessionId)` via `inFlightViewRefreshProbes`, race cleanly with `store.onKept` settlement, and preserve `store.accept` ordering via `waiters` reference counting.
  - Updated `framework/environments/evidence/run-node/tests/call-retries.test.ts` (including a 4.8s slow-capture probe completion & single-probe deduplication test).

### Package version
- Bumped `packages/fluxiq/package.json` `"version"` from `"0.89.8"` to `"0.89.9"`.

## Commands run and observed results

1. `Set-Location C:\Users\osrs_\FluxStuff\fxwork\t1180\!FluxIQ; node scripts/structure-audit.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; node scripts/typecheck-changed.mjs`
   - Observed: `structure-audit: passed (478 warning(s), 1134 baselined).`
   - Observed: `typecheck-changed: 38 file(s) in 1 project(s), 0 error(s), 67.5 s` (exit code 0).

2. `Set-Location C:\Users\osrs_\FluxStuff\fxwork\t1180\!FluxIQ\packages\fluxiq; node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql src/engine/automation/records/read/tests/ src/framework/automation-service/service/answer-first/result/tests/ src/framework/automation-service/service/answer-first/result-feed/tests/record-series-fanout.test.ts src/framework/automation-service/service/answer-first/result-feed/tests/incompatible-follow-up.test.ts src/framework/automation-service/service/answer-first/result-feed/tests/evidence.test.ts src/framework/automation-service/service/answer-first/result-feed/tests/read-process.test.ts src/framework/automation-service/service/answer-first/result-feed/tests/place-of.test.ts src/framework/automation-service/service/answer-first/completion/tests/asked-table.test.ts src/framework/automation-service/service/answer-first/completion/tests/result-columns.test.ts src/runtime/flow-authoring/draft/tests/second-copy.test.ts src/runtime/flow-authoring/draft/compose/tests/ src/runtime/llm/decision-handlers/tests/second-copy.test.ts src/runtime/environment-nodes/identity/ids/tests/ src/framework/environments/evidence/tests/run-views.test.ts src/framework/environments/evidence/tests/deep-run-views.test.ts src/framework/environments/evidence/tests/run-views-restart.test.ts src/framework/environments/evidence/run-node/tests/call-retries.test.ts src/runtime/result-verification/verdict/tests/ src/runtime/result-verification/flow-less/tests/judge.test.ts src/runtime/result-verification/flow-less/tests/contradictory-yes.test.ts src/runtime/result-verification/flow-less/tests/named-contradiction.test.ts src/runtime/result-verification/flow-less/tests/judged-no-found.test.ts src/runtime/result-verification/flow-less/tests/read-pages.test.ts src/runtime/result-verification/flow-less/tests/records-yes.test.ts src/runtime/result-verification/asked-words/tests/ src/runtime/result-verification/cited-yes/tests/records-yes.test.ts src/runtime/llm/decision-handlers/tests/loop-decision.test.ts src/runtime/llm/decision-handlers/tests/refusals-of-one-kind.test.ts src/runtime/llm/decision-handlers/tests/finish-with-best-refused.test.ts src/runtime/llm/tests/unknown-tool-offered.test.ts src/runtime/llm/repeat-guard/tests/outcomes.test.ts src/runtime/llm/provider-task/tests/no-web-words.test.ts`
   - Observed (`parallel`): `Test Files  54 passed (54)`, `Tests  462 passed (462)`, exit code 0 (`[vitest-groups] all groups passed: parallel, real-sql`), including:
     - `record-place.test.ts` (2 passed), `list-key-and-place.test.ts` (4 passed), `record-series.test.ts` (3 passed), `output-group.test.ts` (10 passed), `record-series-fanout.test.ts` (1 passed), `incompatible-follow-up.test.ts` (1 passed), `second-copy.test.ts` (draft: 9 passed; decision-handlers: 7 passed), `compose.test.ts` (38 passed)
     - `ids.test.ts` (14 passed), `continuity.test.ts` (20 passed), `large-continuity.test.ts` (3 passed), `contradiction.test.ts` (24 passed), `run-views.test.ts` (7 passed), `deep-run-views.test.ts` (5 passed), `run-views-restart.test.ts` (11 passed)
     - `verify-defects.test.ts` (5 passed), `judge.test.ts` (45 passed), `records-yes.test.ts` (flow-less: 14 passed; cited-yes: 15 passed), `named-contradiction.test.ts` (5 passed), `judged-no-found.test.ts` (4 passed), `read-pages.test.ts` (9 passed), `semantic-evidence.test.ts` (6 passed), `cited-yes.test.ts` (8 passed), `call-failure-words.test.ts` (2 passed)
     - `loop-decision.test.ts` (17 passed), `refusals-of-one-kind.test.ts` (8 passed), `finish-with-best-refused.test.ts` (4 passed), `unknown-tool-offered.test.ts` (2 passed), `outcomes.test.ts` (23 passed)
     - `call-retries.test.ts` (10 passed)
     - `no-web-words.test.ts` (2 passed)

3. `Set-Location C:\Users\osrs_\FluxStuff\fxwork\t1180\!FluxIQ\packages\fluxiq; node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql src/runtime/llm/anthropic/tests/environment-run-cache-prefix.test.ts src/runtime/llm/evidence-loop/tests/request-prefix.test.ts src/runtime/llm/tests/provider-cache-prefix.test.ts src/runtime/llm/tests/evidence-loop.test.ts`
   - Observed: `parallel` `Test Files  2 passed (2)` / `Tests  56 passed (56)`; `real-sql` `Test Files  2 passed (2)` / `Tests  2 passed (2)`; `[vitest-groups] all groups passed: parallel, real-sql`, exit code 0.

## Not verified
- Full repository `pnpm test` suite (only targeted suites for the modified modules and neighboring areas were run).
- Live end-to-end WebExtension / browser benchmark replays against Bigbox, crates.io, Wikipedia, MDN, or Auction (external targets / WebExtension repo outside worktree scope).
- Note on pre-existing unrelated failures observed in broader earlier directory sweeps before narrowing to targeted files (files not modified by this task): `completion/tests/notes.test.ts:43` (`check.check.length`), `completion/tests/judge-continues-decider.test.ts:81`, `decision-handlers/tests/amendment-told.test.ts:41`, `flow-less/tests/judge-tool-call-answered.test.ts`, `flow-less/tests/judge-unreadable.test.ts`, `flow-less/tests/judge-unsent.test.ts` (env var `FLUXIQ_LLM_STEP_LOG_DIR` vs `server.llmStepLogDir`), and `flow-less/tests/default-question.test.ts` (unupdated `question.ts` snapshot).

## Open questions or contradictions found
- None in the implemented fixes. Upstream `packages/fluxiq` suites that still inject `process.env.FLUXIQ_LLM_STEP_LOG_DIR` without `bindServerSettings` will fail step-log assertions independently of these changes.
