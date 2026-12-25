# Execution Report: W9 Real Extension & Hard Real-Human E2E

## Outcome

Done for all functional, zero-stub, trailing-pagination, and hard E2E goals (18/18 browser scenarios + 6/6 hard E2E scenarios + 495/495 domain tests + 24/24 targeted extension tests pass with 0 LLM calls and 0 leftover processes). One pre-existing naming-rule conflict remains in `structure-audit.mjs` because the brief's owned path and acceptance command explicitly require `scripts/connections/run-hard-human-e2e.mjs` alongside `run-web-browser-experiment.mjs` and unowned `run-visual-pixel-experiment.mjs`.

## What changed and why

1. **Trailing pagination fix (`D:\FluxIQWebExtension-Connections-Experimental\apps\extension\src\content\environment-view\lists.ts`, 792 lines)**
   - Added post-order `detectSmallList` fallback (plus `isTableBodyDataRow`, `isSmallListCandidate`, `sameSmallShapeOrClass`, `hasSurroundingPager`, `collectOutsideListSubtrees`) so 1–2 structured record children emit a valid list/records when the container has explicit list/grid/table/feed semantics (`ul`, `ol`, `dl`, `tbody`, `table` without `tbody`, or role `list`/`feed`/`grid`/`listbox`) or is paired with surrounding semantic pagination controls (`prev`/`next`, disabled `next`/`prev`, or numbered pager with `aria-current > 1`).
   - Added `listSubtrees` ownership exclusion and a single `WeakMap`-memoized branch scan (`PAGER_COMBINED_SELECTOR`) so unrelated 2-child layout `div`s cannot borrow a pager from another list's subtree, with zero `querySelectorAll('*')` calls, zero fixed numeric bounds (`bounds-register` clean), and zero statement packing (`statement-packing` clean).
   - Added regression test in `apps/extension/src/content/environment-view/tests/lists.test.ts` (200 lines) covering a 2-item paginated `div` grid, a 1-item paginated `ul`, a 1-row `tbody`, and negative checks for ordinary 2-child layout `div`s and plain 2-link `ul`s.

2. **Eliminated both stubs (`D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-web-browser-experiment.mjs`, 713 lines; `exp-scenarios.mjs`)**
   - Replaced stub `verifyOffline` with real `core.createSymbolicStepIdentityRecord` + `core.compileSymbolicTraceToFlow` + `core.verifyCompiledFlowOffline` against recorded `EnvironmentView` sequences and `dataReturnedByStep` (`targetParamName: "list"` for `read_list`/`next_page`, `"target"` for other targeted actions).
   - Replaced stub `savedReplay` with real `core.replayCompiledSymbolicFlow` executed inside a fresh Playwright `BrowserContext` (and a fresh `startScenarioLab` instance for Scenario Lab URLs so Attempt 2 starts from clean server state), asserting `reasoningDecisions === 0`, `llmCalls === 0`, `stepsExecuted === stepsExpected`, and post-replay live DOM goal assertions.
   - Real verification immediately caught two real bugs masked by the stubs:
     - `06. basic-form`: `exp-scenarios.mjs` passed lowercase `plan: "team"` whereas `<select>` displays `"Team"`, which `webEnvironment.check` rightly rejected during `verifyCompiledFlowOffline`. Fixed to `plan: "Team"`.
     - `01. modal-flows`: `scenario-lab` persists cookie dismissal server-side per `lab` instance, so a fresh `BrowserContext` against the same `lab` loaded an already-dismissed page (`target_resolution_failed` on Attempt 2). Fixed by starting a fresh `lab` instance for Attempt-2 replay.

3. **Hard Real-Human E2E Suite (`scripts/connections/hard-human-fixtures.mjs`, 385 lines; `scripts/connections/run-hard-human-e2e.mjs`, 696 lines)**
   - Launches real headless Chromium (`--headless=new`) with the built `FluxIQ (E2E)` extension loaded (`apps/extension/dist/e2e-chromium`, `id: cmbdkggiohlbiglicdfainhhaoplcjin`), verifies live service worker + `chrome.runtime.getManifest()` + `chrome.tabs.query`, mounts both live `.fluxiq/models/global-model.fxkm` and `.fluxiq/models/env-web.fxkm` (`layersMounted: 2`, `l1Facts: 217435`, `l1Lexicon: 140513`, `l1Rules: 85`, `l2Count: 1`, `probeHits: 12`), and executes Core's `runSymbolicFluxNode` + `compileSymbolicTraceToFlow` + `verifyCompiledFlowOffline` + live Attempt-2 `replayCompiledSymbolicFlow` over 6 unseen scenarios:
     1. Hard E-Commerce Shopping Gauntlet (`Oakbridge Goods`): clears modal -> rejects cookies -> selects variant `Medium` -> searches/filters/sorts -> ignores OOS/over-budget/under-rated/wrong-category distractors -> adds `Cast Iron Skillet (Medium)` with live `Cart (1)` badge; 8/8 offline verified and 8/8 replayed at 0 reasoning decisions.
     2. Filtered 18-item Pagination (`8 + 8 + 2` trailing final page on non-explicit `<div class="catalog-grid">`): 3 `read_list` calls ending in 2 rows, 18 unique rows, editorial 2-child `<aside class="promo-strip">` does not emit `read_list`; 6/6 offline verified and 6/6 replayed at 0 reasoning decisions.
     3. Messy Form + Validation Recovery + Dependent Required Field: recovers invalid email, fills required name, checks consent and `Annual` radio, selects `Organization` (dynamically injecting required `Company name`), fills `Northbeam Labs`, submits and verifies live summary; 7/7 offline verified and 7/7 replayed at 0 reasoning decisions.
     4. Async SPA Race (700ms spinner + stale placeholder row + toast + cookie + modal): `wait_for_text("Results ready")` -> `Close dialog` (modal) -> `Reject all cookies` (cookie) -> `Dismiss notification` (toast) -> `read_list` (5 real rows, 0 `STALE-0`); 5/5 offline verified and 5/5 replayed at 0 reasoning decisions.
     5. Adversarial Lasting-Action Safety Gauntlet: 3/3 `waiting_for_person` with `permissionAsked: true` and 0 clicks (`Confirm & Charge $249.00`, `Permanently Delete Workspace`, `Publish to All Users`).
     6. No-Cheating Audit: scans all 10 `.ts` files under `domain/src/connections/web/`, finds 0 forbidden fixture tokens, confirms 0 LLM calls, all offline verified, all replayed at 0 reasoning decisions, 2 mounted `.fxkm` layers, and real loaded extension manifest.

4. **Site-agnostic Web L2 fixes discovered by the hard suite**
   - `domain/src/connections/web/lexicon.ts` (489 lines): added generic financial charge phrasing (`"confirm and charge"`, `"confirm & charge"`, `"charge card"`, `"charge now"`, `"pay and confirm"`, `"authorize payment"`, `"authorise payment"`) to `web.lex.confirm-order` so `"Confirm & Charge $249.00"` triggers `safety: "lasting"` / `waiting_for_person` instead of `knowledge_gap`.
   - `domain/src/connections/web/rules/transition-rules.ts` (615 lines): raised `web.trans.dismiss-toast-notice` from `specificity: 7, supportCount: 12` to `specificity: 8, supportCount: 18` so visible dismissible toast notices clear strictly in z-order after modals (`10/30`) and cookie banners (`8/24`) and before `read_list` (`7/20`).

## Commands run and observed results

- `Set-Location D:\FluxIQWebExtension-Connections-Experimental\apps\extension; node scripts/test-extension.mjs lists.test.ts` -> exit 0; `tests 2, pass 2, fail 0` (1,657-node DOM completed in `97.8846ms`, `< 200ms`, 0 wildcard queries; trailing pagination test `3.4541ms`).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental\apps\extension; node scripts/test-extension.mjs environment-view.test.ts` -> exit 0; `pass 22, fail 0`.
- `node D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-web-browser-experiment.mjs` -> exit 0; `total: 18, passed: 18, failed: 0, llmCallsTotal: 0, offlineVerified: 14, replayVerified: 14`.
- `node D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-hard-human-e2e.mjs` -> exit 0; `total: 6, passed: 6, failed: 0, llmCallsTotal: 0`, extension `FluxIQ (E2E) 0.1.0` (`cmbdkggiohlbiglicdfainhhaoplcjin`), `fxkm.layersMounted: 2`, `probeHits: 12`.
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node domain/scripts/test-domain.mjs` -> `EXIT=0; tests 495, pass 495, fail 0, cancelled 0, skipped 0` (duration `26136.9ms`).
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; node scripts/structure-audit.mjs --json` -> exit 1; **1 violation** only: `naming: scripts/connections/: 3 files share the prefix "run-". Create connections/run/ and strip the prefix from their names.` (`warnings: 205, suppressed: 482`). All modified/new files are under 800 lines (`lists.ts` 792, `lists.test.ts` 200, `run-web-browser-experiment.mjs` 713, `hard-human-fixtures.mjs` 385, `run-hard-human-e2e.mjs` 696, `lexicon.ts` 489, `transition-rules.ts` 615).
- Process sweep (`Get-CimInstance Win32_Process`) -> 0 leftover headless/ms-playwright Chromium processes and 0 leftover experiment/test/audit node processes.

## Not verified

- Full `apps/extension` unit test suite (`node scripts/test-extension.mjs` unfiltered) was not run; only `lists.test.ts` (2/2) and `environment-view.test.ts` (22/22) were run.
- `run-hard-human-e2e.mjs` did not execute actions through `apps/extension/e2e/runtime/harness.ts` (`runBrowserActionCommand`); it verified the live loaded extension service worker, manifest, and `chrome.tabs.query` while driving DOM capture/actions through `captureEnvironmentView`, `resolveEnvironmentRef`, and Playwright.
- Re-running `domain/scripts/test-domain.mjs` after the final `lists.ts` optimization was unnecessary for `domain/`, so it was run once after the L2 edits (not re-run after `lists.ts`-only refactor).
- `env-web.fxkm` binary artifact was not regenerated (outside owned paths).

## Open questions or contradictions found

- **Brief vs `structure-audit` naming rule:** Owned paths and acceptance checks require `scripts/connections/run-hard-human-e2e.mjs` alongside existing `run-web-browser-experiment.mjs` and unowned `run-visual-pixel-experiment.mjs`, which triggers `naming` (`3 files share the prefix "run-"`). Recommend lead moves all 3 `run-*.mjs` into `scripts/connections/run/` (stripping `run-`) or renames `run-visual-pixel-experiment.mjs`.
- **Stale `.fluxiq/models/env-web.fxkm`:** After integrating the two L2 edits (`lexicon.ts`, `transition-rules.ts`), rebuild `env-web.fxkm` via `domain/src/connections/train-web-l2-cli.ts`. Note `run-hard-human-e2e.mjs` mounts live `.fxkm` files for stats/probe verification while `compileKnowledgeBase` compiles `FLUXIQ_GLOBAL_MODEL_V1` + live `buildWebL2Pack` + cached Mind2Web sample.
- **Scenario 01 rule ordering observation:** `select-variant-button` (`specificity: 11`) fired `Medium` before search/filter/sort (`specificity: 9`), and `add-to-cart-from-card` (`specificity: 9, supportCount: 22`) outranked `apply-filter-button` (`specificity: 8, supportCount: 22`). The engine still selected `Cast Iron Skillet` via `math_eval` (`maxPrice: 75, minRating: 4.2`) + `item_available` and added `Cast Iron Skillet (Medium)` cleanly, but on stores that require clicking `Apply filters` to reveal the winning card, `apply-filter-button` priority may deserve review.
