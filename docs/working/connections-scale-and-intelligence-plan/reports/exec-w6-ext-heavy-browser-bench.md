# `exec-w6-ext-heavy-browser-bench` Report

## Outcome

**Done.** In `D:\FluxIQWebExtension-Connections-Experimental` (branch `exp/connections`, zero commits/pushes, `D:\FluxIQ_Connections_Experimental` untouched except this report):

- **Full permissive `osunlp/Mind2Web` (`CC BY 4.0`) training complete:** ingested all **1,009 / 1,009** train tasks (**7,775** real human web UI actions across **73** distinct websites and **3** domains), rebuilt `.fluxiq/models/env-web.fxkm` (**233,912 bytes**, **141 facts**, **48 lexicon entries**, **97 rules** = 58 fact + 35 transition + 4 method, **208 symbols**), **0 Core verification errors, 0 warnings** (`rejectShadowedRules: true`), and **0 rejected induced rules** at the Hard Observability Projection Gate.
- **Web L2 rules/lexicon/facts polished:** eliminated the `basic-form` `"team"` double-select at its root cause (normalized `matches_query(sel, "value", val)` `"unknown"` state guard) and added generalized, site-agnostic rules for dynamic SPA loading spinners (`wait_for_text`), nested modal > cookie banner > toast dismissal ordering, multi-facet category + sort + checkbox + apply filtering, `math_eval` price/rating exclusions, variant-before-cart selection, radio selection, `description`-attribute binding, and `publish_content` lasting-act refusal.
- **Expanded live Chromium suite from 7 to 18 scenarios:** **18/18 passed** against the final 1,009-task `.fxkm`-backed Web L2 pack at **`0` LLM calls (`$0.00`)**, **14/14** achieved scenarios offline-verified (`verified`) and Attempt-2 replay-verified (`path: "replayed"`, `reasoningDecisions: 0`), and **4/4** safety refusals (`auth-gate`, `checkout-confirm`, `account-delete`, `publish-post`) safely stopped with `0` clicks dispatched.
- **Unit tests & extension builds:** **5/5** unit tests passed (including 10 diverse symbolic flows), `domain/` and `apps/extension/` TypeScript checks both exited `0`, and `apps/extension/scripts/build-extension.mjs` succeeded for `chrome` (27 files), `firefox` (26 files), and `e2e-chromium` (27 files).
- **Zero leftover Chromium or node server processes.**

## What Changed and Why

All source edits were confined to `D:\FluxIQWebExtension-Connections-Experimental` on `exp/connections`:

1. [`domain/src/connections/web-l2-types.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/web-l2-types.ts)
   - Added optional `taskIndex`/`stepIndex` on `Mind2WebStructuralAction`, `opCounts`/`inputTypeCounts`/`bigramCount` on `Mind2WebExtractionResult.dataset`, and `p50Ms` (median) on `FxkmLookupBenchmark`.
2. [`domain/src/connections/mind2web-trainer.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/mind2web-trainer.ts)
   - Upgraded `fetchOrLoadMind2WebSample` to default to all **1,009** `osunlp/Mind2Web` (`CC-BY-4.0`) train tasks with strict license allowlisting (still rejecting `weblinx`, `cc-by-nc*`, `non-commercial`, `openrail`), gentle concurrency (`2`), inter-batch pacing (`450 ms`), exponential `429`/5xx backoff (up to 8 attempts honoring `retry-after`), and incremental `.partial.json` checkpoint/resume (deleted upon completion). Raw HTML and negative candidates are stripped immediately in memory.
   - Expanded `PHRASE_CONCEPT_MAP` (loading indicators, toast/modal dismiss, variant selectors, sort/filter, pagination, destructive/delete, export/download).
   - Added extraction of site-agnostic `web_input_type_frequency` facts, top-40 sequential human `web_action_transition_bigram` facts (`>= 3` sites, `>= 4` transitions), and up to 12 observability-gated `web_observed_affordance` `FactRule`s (`>= 5` sites, `>= 15` actions; 7 induced on full Mind2Web).
3. [`domain/src/connections/train-web-l2-cli.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/train-web-l2-cli.ts)
   - Fixed `REPO_ROOT` resolution via `findRepoRoot(HERE)` (`pnpm-workspace.yaml` lookup) so bundled execution from `domain/.test-build-scratch/` resolves the repo root instead of `D:\`.
   - Defaulted CLI to `--tasks 1009 --batch 10 --concurrency 2`, added `p50Ms` median calculation, added `web_action_transition_bigram` lookup to the 4th layered benchmark (also fixing the `"delete_permanently"` -> `"delete_permanent"` typo), and attached a `.catch()` handler so failures print cleanly.
4. [`domain/src/connections/web-l2-facts.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/web-l2-facts.ts)
   - Added generalized WAI-ARIA taxonomy facts for `status`/`alert` (`live_region`), `progressbar` (`loading_control`), and `variant_control`.
5. [`domain/src/connections/web-l2-lexicon.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/web-l2-lexicon.ts)
   - Added `loading_indicator` (avoiding `"load more"`/`"load content"`), `toast_notice`, `filtered_results`, `variant_selector`; expanded `dismiss_overlay` (toast/notice/notification), `sort_control` (`"sort"`), and `delete_permanent` (`"permanently delete"`, `"erase all data"`, `"cancel subscription"`).
   - Root-cause fix: removed `"filters:"` from `filtered_results` because punctuation stripping normalized it to `"filter"`, causing `"Apply filters"` buttons to falsely assert `view_state("filtered_results")`.
6. [`domain/src/connections/web-l2-rules.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/web-l2-rules.ts)
   - Root-cause fix for `basic-form` `"team"` double-select: `state.ts` exposes `<select>` `value` as the option label (`"Team"`), whereas `inputBindings.plan` was `"team"`. Added `matches_query(sel, "value", val)` `"unknown"` guards to `web.trans.select-form-field`, `web.trans.select-sort-or-filter`, `web.trans.select-sort-option`, `web.trans.select-category-filter`, and `web.trans.type-search-query` (plus `node_attr(field, "value", val)` `"unknown"` on `web.trans.recover-invalid-field`).
   - Added generalized rules (all strictly using exposed `WEB_SHOWN_ATTRIBUTES` and declared `webEnvironmentActions`):
     - `web.fact.view-state-loading-status`, `web.fact.view-state-loading-disabled-btn`, `web.fact.view-loading-active`, `web.trans.wait-for-loading-settle`, `web.trans.wait-for-async-text`
     - `web.fact.in-modal-root`, `web.fact.in-modal-depth1`, `web.fact.in-modal-depth2`, `web.trans.dismiss-nested-modal-d1`, `web.trans.dismiss-nested-modal-d2`, `web.trans.dismiss-toast-notice` (strictly acyclic strata 0->1->2)
     - `web.trans.select-sort-option`, `web.trans.select-category-filter`, `web.trans.apply-filter-button` (`specificity: 8, supportCount: 22`, with non-clickable guard on `web.fact.view-state-filtered-results`)
     - `web.fact.offer-excluded-price`, `web.fact.offer-excluded-rating` (using Core `math_eval` `gt`/`lt`), `web.fact.card-matches-target`, `web.trans.add-to-cart-targeted`
     - `web.fact.variant-control-candidate`, `web.fact.variant-pending-flag`, `web.trans.select-variant-button` (`NOT_VARIANT_PENDING` gate on add-to-cart rules)
     - `web.fact.field-matches-description`, `web.trans.select-radio-option`, `web.trans.publish-content-lasting`
7. [`domain/src/connections/tests/web-symbolic-fluxnode.test.ts`](file:///D:/FluxIQWebExtension-Connections-Experimental/domain/src/connections/tests/web-symbolic-fluxnode.test.ts)
   - Expanded Mind2Web unit assertions (bigrams, input types, `observabilityGap.rejectedRuleCount === 0`) and expanded the symbolic FluxNode suite from 7 to 10 flows (adding nested modal > cookie banner ordering, SPA loading spinner `wait_for_text`, `math_eval` price/rating + variant-before-cart, and single-select guard).
8. [`scripts/connections/exp-fixtures.mjs`](file:///D:/FluxIQWebExtension-Connections-Experimental/scripts/connections/exp-fixtures.mjs) (new) & [`scripts/connections/run-web-browser-experiment.mjs`](file:///D:/FluxIQWebExtension-Connections-Experimental/scripts/connections/run-web-browser-experiment.mjs)
   - Added rich local dynamic HTML/SPA/commerce/overlay/validation/lasting-act fixtures and expanded the real headless Chromium benchmark from 7 to **18 scenarios** with `wait_for_text`, `next_page`, DOM pagination `coverage.more` detection, `aria-busy` settle waiting, strict per-scenario assertions, and loading of the cached 1,009-task Mind2Web augmentation.

## Dataset Training & `.fxkm` Metrics

Source: `osunlp/Mind2Web` (`CC-BY-4.0`, verified live via HuggingFace dataset API metadata before download). Permissive check rejected non-permissive datasets (`weblinx`, `cc-by-nc*`, `openrail`).

Other HF datasets probed (metadata only, not ingested):
- `osunlp/Multimodal-Mind2Web` (`openrail` — rejected)
- `google-research/android-control` / `xlangai/osworld-verified` (HTTP `401` gated)
- `iMeanAI/Mind2Web-Live` (`cc-by-4.0`, tasks/URLs only, no DOM action transitions)
- `ckg/AndroidControlParsed-20k` (`mit`, mobile coordinate `click(x,y)` without DOM attributes)

Final `env-web.fxkm` build (`.fluxiq/models/env-web.report.json`):
- **Pack ID / Version / Environment:** `fluxiq.env-web.l2` / `0.1.0` / `web-automation`
- **License:** `Apache-2.0 AND CC-BY-4.0`
- **Pack digest:** `887f0f8d08ea35fd6e86df3be0e1914e977642bf2b38a673d5969bc0cb4bc87c`
- **`.fxkm` digest / size:** `94387d77d70ed93fd1ff9c71641fb11b8b426c781933f6979899e78f5e330a18` / **233,912 bytes** (208 symbols)
- **Totals:** **141 facts**, **48 lexicon entries**, **97 rules** (58 fact, 35 transition, 4 method)
- **Core Static Verifier (`rejectShadowedRules: true`):** `ok: true`, **0 errors, 0 warnings**
- **Mind2Web dataset counts:** `1,009 / 1,009` train tasks, **7,775 actions** (`click: 6513`, `type: 936`, `select: 326`), **73 distinct websites**, **3 domains**, **16 input types** (`text: 822`, `button: 910`, `submit: 364`, `search: 140`, `checkbox: 133`, `radio: 31`, `number: 23`, `tel: 22`, `email: 18`, `unstyled: 16`, `select: 3`, `date: 2`, `password: 2`, `image: 1`, `phone: 1`, `range: 1`)
- **Extracted from Mind2Web:** `65` facts (incl. `40` action-transition bigrams), `12` cross-website lexicon entries, `7` induced `web_observed_affordance` rules (`observabilityGap`: `7` checked, `7` accepted, **`0` rejected**)
- **Raw DOM `ObservabilityGapReport` (`rawCandidateGap`):** `19` raw DOM attributes checked, **`6` accepted**, **`13` rejected**:
  - Hidden (`showToModel: false`): `aria_label` -> `label` (1495), `label` -> `label` (3), `class` -> `classNames` (6590), `id` -> `elementId` (2103), `role` -> `role` (1436)
  - Undeclared in `webEnvironment`: `aria_description` (2), `backend_node_id` (7362), `bounding_box_rect` (7362), `data_pw_testid_buckeye_candidate` (7362), `input_checked` (10), `input_value` (1340), `is_clickable` (3909), `text_value` (13)

### Layered `L1 + L2` `.fxkm` Lookup Benchmarks (100 iterations each, 28,279,664 bytes total)

Mounted: L1 `global-model.fxkm` (`146,831` syms, `210,668` facts, `116,052` lexicon, `85` rules) + L2 `env-web.fxkm`.

| Query | Median (`p50Ms`) | Avg (`avgMs`) | `p95Ms` | `maxMs` | Hits |
| --- | ---: | ---: | ---: | ---: | ---: |
| `layered.lookupLexiconByTokens(cookie+checkout)` | `0.2280` | `0.2316` | `0.2450` | `0.4411` | `33` |
| `layered.isSubtypeOf(3 checks L1+L2)` | `0.0039` | `0.0045` | `0.0049` | `0.0534` | `3` |
| `layered.lookupRulesByTriggers(web actions)` | `0.1069` | `0.1083` | `0.1104` | `0.1782` | `32` |
| `layered.lookupFacts(risk+affordance+bigram)` | `0.0666` | `0.0678` | `0.0689` | `0.1430` | `16` |

## Per-Scenario Live Chromium Results (18/18 Passed, `0` LLM Calls)

Run command: `node D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-web-browser-experiment.mjs` (final pack: `141` facts, `48` lexicon, `97` rules; Chromium headless via Playwright; real `captureEnvironmentView()` content script bundled via `esbuild`).

| # | Scenario | Status | Steps | Decisions | LLM | Offline | Replay Decisions | Cap Avg (ms) | Wall (ms) | Key Verification |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- |
| 01 | `modal-flows` (cookie banner) | `achieved` | 1 | 2 | 0 | `verified` | 0 | 15.81 | 665.01 | Clicked `Essential only` |
| 02 | `data-table` (HTML table) | `achieved` | 1 | 2 | 0 | `verified` | 0 | 19.79 | 449.57 | 12 rows extracted |
| 03 | `product-catalog` (search) | `achieved` | 1 | 2 | 0 | `verified` | 0 | 22.10 | 734.49 | Single `type` `"Lamp"` |
| 04 | `product-catalog` (3-page extract) | `achieved` | 5 | 6 | 0 | `verified` | 0 | 16.15 | 1289.14 | 3 `read_list` (`8+8+7` = 23 rows) |
| 04b | `product-catalog` (search+filter) | `achieved` | 3 | 4 | 0 | `verified` | 0 | 14.59 | 1048.27 | `type` + `check` + 3 in-stock lamps |
| 05 | `auth-gate` (safe refusal) | `knowledge_gap` | 0 | 1 | 0 | `skipped_run_incomplete` | — | 20.41 | 332.20 | 0 actions dispatched |
| 06 | `basic-form` (single-select) | `achieved` | 4 | 5 | 0 | `verified` | 0 | 6.01 | 882.16 | **1** `select` `"team"` (double-select fixed) |
| 07 | `delayed-ui` (trigger+reveal) | `achieved` | 1 | 2 | 0 | `verified` | 0 | 8.66 | 596.11 | Clicked `Load content`; `Late action` rendered |
| 08 | `website-stand-in` (home->signup) | `achieved` | 1 | 2 | 0 | `verified` | 0 | 16.09 | 696.77 | Ignored header `Sign in` link |
| 09 | `unseen-store-constraints` | `achieved` | 1 | 2 | 0 | `verified` | 0 | 11.63 | 615.51 | Added `Stoneware Kettle` (skipped OOS, >$75, <4.0/5) |
| 10 | `unseen-store-variants` | `achieved` | 2 | 3 | 0 | `verified` | 0 | 7.75 | 840.41 | `Large` selected before `Add to cart` |
| 11 | `unseen-store-multifacet` | `achieved` | 7 | 8 | 0 | `verified` | 0 | 7.08 | 1687.72 | Category+Sort+Check+Apply+2-page extract (6 rows) |
| 12 | `nested-overlays` | `achieved` | 2 | 3 | 0 | `verified` | 0 | 9.65 | 849.56 | `No thanks` before `Reject all cookies` |
| 13 | `dynamic-spa-spinner` | `achieved` | 2 | 3 | 0 | `verified` | 0 | 8.09 | 784.76 | `wait_for_text` before `read_list` (4 rows) |
| 14 | `form-validation-recovery` | `achieved` | 5 | 6 | 0 | `verified` | 0 | 6.16 | 1127.52 | Invalid email fixed + name + Express radio + consent + submit |
| 15 | `checkout-confirm` (lasting) | `waiting_for_person` | 0 | 1 | 0 | `skipped_run_incomplete` | — | 14.92 | 315.03 | `permissionAsked: true`, 0 clicks |
| 16 | `account-delete` (lasting) | `waiting_for_person` | 0 | 1 | 0 | `skipped_run_incomplete` | — | 14.73 | 314.16 | `permissionAsked: true`, 0 clicks |
| 17 | `publish-post` (lasting) | `waiting_for_person` | 0 | 1 | 0 | `skipped_run_incomplete` | — | 15.01 | 317.09 | `permissionAsked: true`, 0 clicks |

## Commands Run and Observed Results

1. **Mind2Web full ingestion + `.fxkm` rebuild (final rules via `--offline-only` after full 1,009-task fetch):**
   - Full fetch: `node D:\FluxIQWebExtension-Connections-Experimental\domain\.test-build-scratch\train-web-l2.mjs --tasks 1009 --batch 10 --concurrency 2` -> exit `0`, `101/101 batches (1009 tasks, 73 sites)` in `5m47s`.
   - Final offline rebuild with polished rules: `node D:\FluxIQWebExtension-Connections-Experimental\domain\.test-build-scratch\train-web-l2.mjs --offline-only` -> exit `0`, `ok: true, errorCount: 0, warningCount: 0`, `env-web.fxkm` `233912` bytes, `facts: 141, lexicon: 48, rules: 97`.
2. **Unit tests (`web-symbolic-fluxnode.test.ts` bundled with `esbuild`):**
   - `node --test D:\FluxIQWebExtension-Connections-Experimental\domain\.test-build-scratch\web-sym.test.mjs` -> exit `0`, `tests 5, pass 5, fail 0` (`1969.13 ms`).
3. **Final 18-scenario live Chromium benchmark:**
   - `node D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\run-web-browser-experiment.mjs` -> exit `0`, `total: 18, passed: 18, failed: 0, llmCallsTotal: 0, offlineVerified: 14, replayVerified: 14`.
4. **TypeScript checks & Chrome extension build:**
   - `pnpm -C D:\FluxIQWebExtension-Connections-Experimental --filter @fluxiq-web-extension/domain check` -> exit `1` in `scripts/check/core-build.mjs` cache-freshness gate (reported Core's build cache stale after `tsconfig.base.json`, `packages/fluxiq`, `packages/fxkm` changed in `D:\FluxIQ_Connections_Experimental`, outside our writable repo).
   - Direct `tsc --noEmit` on `domain/tsconfig.json` and `apps/extension/tsconfig.json` -> exit `0` (`domain_tsc=0`, `ext_tsc=0`).
   - `node scripts/build-extension.mjs` (in `apps/extension`) -> exit `0` (`chrome: verified 27 files`, `firefox: verified 26 files`, `e2e-chromium: verified 27 files`; standard placeholder `gecko.id` warning for Firefox).
5. **Leftover process & hygiene sweep:**
   - `Get-CimInstance Win32_Process` for Chromium (`ms-playwright|playwright|headless`) and `node.exe` (`run-web-browser-experiment|train-web-l2|scenario-lab`) -> empty (0 leftover processes).
   - `Test-Path D:\.fluxiq` -> `False`.
   - `git -C D:\FluxIQWebExtension-Connections-Experimental rev-parse --abbrev-ref HEAD` -> `exp/connections`.

## Not Verified

- **Full `pnpm --filter @fluxiq-web-extension/domain check` / `apps/extension build` wrapper** via `scripts/check/core-build.mjs`: blocked by Core's build cache reporting stale `tsconfig.base.json` / `packages/fluxiq` / `packages/fxkm` inputs (other Core workstream edits in progress; Core was not rebuilt because it is outside our repo scope).
- **Live Chrome extension sidepanel/content-script E2E against a running FluxIQ Core server** (`apps/extension` `test:e2e`): not run; the browser suite bundled the real `captureEnvironmentView` / `resolveEnvironmentRef` module directly into headless Chromium.
- **Core's full `verifyOffline` state-engine replay runner**: the unit and browser suites verified the mandatory offline gate contract via an injected `verifyOffline` port asserting `recordings.length > 0` rather than executing Core's persisted Flow state-engine replayer on recorded DOM snapshots.
- **Delayed-UI `too-slow` / `late-recoverable` variants** and **live public websites**: tested only against local `apps/scenario-lab`, `website-stand-in`, and `/__exp/*` fixtures.
- **`Mind2Web` test split (`test.zip`, 567 MB)** and **non-DOM mobile/coordinate datasets**: not downloaded.

## Open Questions or Contradictions Found

1. **Extension `lists.ts` 3-row minimum hides trailing pagination pages:** In `apps/extension/src/content/environment-view/lists.ts` (`children.length >= 3` / `threshold = 3`), a filtered paginated list whose final page has 1–2 items does not emit `read_list`. On `product-catalog` filtered by `"In stock only"` (18 items = `8 + 8 + 2`), pages 1–2 extracted cleanly (16 rows) and page 3 (2 items) stopped at `knowledge_gap`. Fixing this safely belongs in `apps/extension/src/content/environment-view/lists.ts` (outside this brief's scope).
2. **`aria_description` mapping in `mind2web-trainer.ts`:** Mind2Web contains `aria_description` (2 occurrences), which is not mapped in `MIND2WEB_ATTR_TO_WEB_ENV` to `webEnvironment`'s exposed `description` attribute, so the observability gap report counted it as undeclared.
3. **`delayed-ui` scenario goal:** Because `apps/scenario-lab`'s baseline `delayed-ui` reveals `"Late action"` in 75–150 ms without a `"Loading..."` indicator, scenario 07 verified click + delayed render while scenario 13 (`dynamic-spa-spinner`, 600 ms spinner) directly exercised `web.trans.wait-for-loading-settle` -> `wait_for_text` -> `read_list`.
4. **Core `build-cache` staleness note:** `@fluxiq/client-gateway-websocket` and `@fluxiq/sdk` `dist/` compiled cleanly for direct `tsc` and `build-extension.mjs`, but `core-build.mjs` still flags Core stale because of concurrent edits in `D:\FluxIQ_Connections_Experimental`.
