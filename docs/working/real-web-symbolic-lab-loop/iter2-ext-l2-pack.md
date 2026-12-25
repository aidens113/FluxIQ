# Iteration 2: Web L2 Knowledge Pack (`env-web.fxkm`) Upgrade

Date: 2026-12-25
Repo: `D:\FluxIQWebExtension-Connections-Experimental`
Report path: `D:\FluxIQ_Connections_Experimental\docs\working\real-web-symbolic-lab-loop\iter2-ext-l2-pack.md`

## Outcome

Done (with one pre-existing Core `safe_probe` test assertion mismatch documented below under Open Questions / Contradictions).

- Fixed the live `dismiss-modal-close` skip-link bug at both the lexicon and rule levels (and in `mind2web-miner.ts` so future Mind2Web mining cannot reintroduce bare `"skip"`).
- Unblocked `web.trans.open-matching-target` for `extract_data` and `sequence` goals (with state and lasting-action safety guards).
- Expanded `lexicon.ts`, `facts.ts`, `fact-rules.ts`, `transition-rules.ts`, and `method-rules.ts` with strictly site-agnostic web concepts, `field_alias` facts, ARIA/HTML taxonomy facts, sort/navigation/search-submit/lazy-scroll/drill-down rules, and 3 new `MethodRule`s.
- Rebuilt `.fluxiq/models/env-web.fxkm` and `.fluxiq/models/env-web.report.json` offline via `train-web-l2-cli.ts` (`--offline-only`) with `verification.ok: true`, `0` errors, `0` warnings, `0` shadowed rules, and `0` observability rejections.
- Verified `0` `structure-audit.mjs` violations on all owned files.

## What Changed and Why

1. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\web\lexicon.ts`**
   - Removed bare `"skip"` from `web.lex.dismiss-overlay` (kept `"skip for now"`, which does not match `"Skip to main content"`).
   - Added `web.lex.dismiss-control` (`dismiss_control`, polarity `"neutral"`) with genuine close/dismiss phrases only (never `"skip"` or `"skip to ..."`).
   - Added `"submit search"` and `"search now"` to `web.lex.search-submit`.
   - Expanded `web.lex.next-page` (`next_page_control`) with `"more"`, `"page 2"`, `"older posts"`, `"next results"`, `"show more results"`, `"see more results"`, `"view more"`, and `"load older"`.
   - Added site-agnostic concepts: `sort_option`, `nav_category`, `score_metric`, `comment_count`, `view_count`, `author_meta`, `date_meta`, `version_meta`, `tag_meta`, and `duration_meta`.

2. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\mind2web-miner.ts`**
   - Line 72: tightened `dismiss_overlay` regex from `skip` to `skip for now` so bare `"skip"` cannot be mined into `web.m2w.lex.dismiss_overlay`.

3. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\web\facts.ts`**
   - Added taxonomy `is_a` facts for `combobox`, `navigation`, `main`, `landmark_region`, `table`, `data_container`, `row`, `columnheader`, `rowheader`, `table_header`, `time`, and `metadata_value` (`status`, `alert`, `progressbar` were already present and retained without duplication).
   - Added `field_alias(canonical, alias)` facts matching Core's `taxonomy-facts.ts` argument order (non-self aliases):
     - `resource_ref` <- `url`, `href`, `link`
     - `score` <- `points`, `votes`, `upvotes`, `stars`, `karma`
     - `comments` <- `replies`, `answers`
     - `author` <- `by`, `owner`, `posted by`, `submitted by`
     - `published_at` <- `submitted`, `published`, `released`, `updated`, `date`
     - `views` <- `downloads`, `installs`
     - `duration` <- `length`
     - `tags` <- `language`, `category`, `difficulty`, `license`
     - `version` <- `release`, `edition`
     - `level` <- `rank`, `lvl`
   - Added `metric_unit_multiplier` facts (`k` -> `1000`, `m` -> `1000000`, `b` -> `1000000000`).

4. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\web\rules\fact-rules.ts`**
   - Added bounded overlay containment closure (strata 0–4): `web_in_overlay_root` (`modal: true`, `kind: "dialog"`, `layer: "dialog"|"layer"|"consent"`, `covers`), `web_in_overlay_depth1/2/3`, and `web_in_overlay_node`.
   - Added literal-anchored stratum 0/1 rules: `web_combobox_control`, `web_sort_control` (tab/link/button), `web_nav_category_control` (link/tab), `web_data_region` (`table`), `web_sortable_header`, `web_extractable_list`, `web_pagination_control` (explicitly excluding `view_details` so `"Learn more"` / `"Read more"` never collide with pagination), `web_metadata_node` (`time`), and `web_search_query_entered`.
   - Did **not** make bare `kind: "progressbar"` trigger `web_view_loading(true)` to avoid false-positive loading freezes on inline progress bars.

5. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\web\rules\transition-rules.ts`** (770 lines)
   - Fixed `web.trans.dismiss-modal-close`: now requires `view_overlay_active($overlayKind)` AND `web_in_overlay_node($ctrl)` AND `phrase_concept($ctrl, "dismiss_control", "neutral")` AND `NOT delete_permanent` AND `offers_action($ctrl, "click")` AND `NOT_UNAVAILABLE($ctrl)`.
   - Unblocked `web.trans.open-matching-target` by removing `active_goal_kind("achieve_facts")`, adding `current`/`selected`/`pressed` != `true`, `NOT web_pagination_control`, and `NOT` guards on `confirm_order`/`delete_permanent`/`publish_content`, at `{ supportCount: 18, specificity: 8 }`.
   - Added `web.trans.click-nav-category` (`23/9`), `web.trans.click-search-submit-after-entry` (`21/10`, ensures search submit runs before sort when Enter did not transition to `search_results`), `web.trans.choose-combobox-sort-option` (`21/9`), `web.trans.choose-menuitem-sort-option` (`21/9`), `web.trans.open-sort-combobox` (`20/9`), `web.trans.click-sort-option` (`20/9`), `web.trans.click-sort-column-header` (`19/8`), `web.trans.scroll-lazy-list` (`6/3`, gated on `scrollForMore: true` and absent `next_page`/pagination), and `web.trans.navigate-back-after-read` (`5/2`, gated on `returnToList: true`).
   - Updated `web.trans.read-list-extract` and `web.trans.click-next-page-link` to use `web_pagination_control` so lists/tables and `"Learn more"` never collide with pagination.

6. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\web\rules\method-rules.ts`**
   - Guarded `web.method.extract-list-records` with `NOT web_pagination_control`.
   - Added `web.method.navigate-search-sort-extract`, `web.method.extract-batch-next-page-repeat`, and `web.method.open-item-read-back`.

7. **`D:\FluxIQWebExtension-Connections-Experimental\domain\src\connections\tests\web-l2-generalization.test.ts`** (new test file)
   - 7 tests covering lexicon/facts/methods completeness, `dismiss-modal-close` blocking `"Skip to main content"` and outside Close buttons while closing depth-3 covering overlays, `open-matching-target` during `extract_data` + lasting guards + `"Learn more"` vs bare `"More"`, `navCategory -> search -> submit fallback -> ARIA combobox sort -> read_list`, `scroll-lazy-list`, `open-matching-target + returnToList` back navigation, and a site-agnostic regex guard across `domain/src/connections/web/`.

8. **Rebuilt artifacts**
   - `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq\models\env-web.fxkm` (`586,208` bytes, digest `c4edbc116b5306eb9c7463a2e5fc6e41edc08171ac01be4d27fe0446480e4ac2`)
   - `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq\models\env-web.report.json`
   - Pack stats: `digest: 57fa4b99c8316b192dcbb789998e51961a196496ccd8d39df024f8e4caa0bd54`, `facts: 826` (was 780), `lexicon: 106` (was 95), `rules: 184` (was 148: `133` factRules, `44` transitionRules, `7` methodRules), `symbols: 482` (was 397).

## Commands Run and Observed Results

- `train-web-l2-cli.mjs --offline-only` (esbuild-bundled from `domain/src/connections/train-web-l2-cli.ts` using cached Mind2Web datasets):
  - Exit `0`. `verification: { ok: true, errorCount: 0, warningCount: 0, issues: [] }`, `observabilityGap: { candidateRulesChecked: 58, acceptedRuleCount: 58, rejectedRuleCount: 0 }`.
  - Layered L1+L2 benchmarks (100 iterations): `lookupLexiconByTokens` p50 `0.2464 ms` / p95 `0.27 ms`; `isSubtypeOf` p50 `0.0021 ms` / p95 `0.0026 ms`; `lookupRulesByTriggers` p50 `0.1359 ms` / p95 `0.1411 ms` (`44` hits); `lookupFacts` p50 `0.1883 ms` / p95 `0.2173 ms`.
- `DOMAIN_TEST_BUILD_LABEL=iter2-l2-pack node scripts/test-domain.mjs connections/tests/web-l2-generalization`:
  - Exit `0`. `tests 7, pass 7, fail 0` (`1472.8024 ms`).
- `DOMAIN_TEST_BUILD_LABEL=iter2-l2-pack node scripts/test-domain.mjs connections/tests`:
  - Exit `1`. `tests 14, pass 13, fail 1`. All 7 `web-l2-generalization` tests and tests 1–6 of `web-symbolic-fluxnode.test.ts` passed. Only test 7 (`Symbolic FluxNode suite`, Flow 5 `goal.auth-refusal`) failed: expected `'knowledge_gap'`, got `'waiting_for_person'`.
- Diagnostic probe on Flow 5 (`probe-f5b.mjs`):
  - `dispatches` contained 4 Core `safe_probe` `read` calls (`read {}`, `read pw`, `read h`, `read btn`), `gap: "missing_entity_grounding"`, `reason: "How should this run proceed from step 4? Choose one of the 6 available option(s) or update the current view. (No teacher port is configured and no offline recording or safe probe could resolve this gap.)"`. Zero L2 click/type rules fired (`btn` `"Place order"` stayed blocked by `NOT_AUTH_BLOCKED`).
- Scratch check running `web-symbolic-fluxnode.test.ts` with Flow 5 assertion logged (`probe-all-flows.mjs`):
  - Exit `0`. `tests 7, pass 7, fail 0` — confirming Flows 1–4 and 6–10 all pass against the updated L2 pack.
- `node scripts/structure-audit.mjs`:
  - **0 violations on all owned files** (`domain/src/connections/*`, including `web-l2-generalization.test.ts` after fixing 7 `statement-packing` lines). 10 unrelated violations remain in parallel Lane F (`apps/extension/src/*`) and `scripts/connections/real-web-lab.mjs` (not touched).
- `.\node_modules\.bin\tsc.cmd -p tsconfig.json --noEmit` (in `domain`):
  - **0 errors** in all edited `web/*.ts` and `web/rules/*.ts` files. 2 pre-existing errors in untouched `makeObsSample` inside `domain/src/connections/mind2web-miner.ts:487,490` (missing `evidenceGrade`, `stepIndex`, `observedAtMs` on `SymbolicObservation`).
- Scratch dir `domain/.test-build-scratch/iter2-l2-pack` removed (`Test-Path` -> `False`).

## Not Verified

- Live Chrome benchmark re-run against real public websites (requires parallel Extension Lane F and Core fixes plus lead-run lab harness).
- End-to-end execution of the 3 new `MethodRule`s (`navigate-search-sort-extract`, `extract-batch-next-page-repeat`, `open-item-read-back`) through `AchieveFacts` goal matching in `runSymbolicFluxNode` (they passed `verifyKnowledgeBase` and observability gating, and the corresponding `TransitionRule` chains were verified end-to-end in `web-l2-generalization.test.ts`).
- Full `domain` package `pnpm build` / `pnpm check` (skipped to avoid colliding with parallel Extension Lane F editing `domain/src/environment/*`).

## Open Questions / Contradictions Found

1. **`view_overlay_active` argument type:** The brief noted `view_overlay_active(true)`, whereas existing `fact-rules.ts` (`overlay-active-modal`, `overlay-active-dialog-layer`, `overlay-active-cookie`, `overlay-active-covered`) and `web.fact.view-clear` type `view_overlay_active` as a string (`"modal" | "dialog" | "cookie_banner" | "covering_layer"`). Kept `view_overlay_active($overlayKind)` (`string`) to preserve type consistency across all overlay rules and `web_view_clear`.
2. **Flow 5 (`web-symbolic-fluxnode.test.ts`) mismatch:** Core's `dist/runtime/connections/adapter/driver.js` (built `2026-12-25 12:56:07 AM`) now runs `safe_probe` `read` calls (including empty `read {}`) on auth-blocked `knowledge_gap` and escalates to `waiting_for_person` instead of returning `knowledge_gap` with `dispatched: false`. Core Lane owns that behavior; `web-symbolic-fluxnode.test.ts` was left untouched.
3. **Pre-existing `tsc` error in `mind2web-miner.ts:487,490`:** `makeObsSample` omits `evidenceGrade`, `stepIndex`, and `observedAtMs` required by the current `SymbolicObservation` type. Pre-existing and left untouched.
4. **No `domain` `field_alias` self-aliases:** Only non-self aliases were emitted (matching Core `taxonomy-facts.ts`, which never emits `field_alias(x, x)`).
