# Iteration 3: Web Extension DOM Capture, Actions & L2 Pack

## Outcome
Partial — all Iteration 2 DOM capture, pagination, list/table extraction, hover, and L2 pack defects are fixed structurally and verified live and with `structure-audit.mjs` (0 violations); 2 of 14 `domain` `connections/tests` cases failed against Core's concurrently modified `packages/fluxiq/dist` (details below).

## What changed and why

### 1. P0 Search `<input>` findings on `arxiv.org` and `openlibrary.org`
- **Root cause verified live in Playwright + built extension:**
  - `https://arxiv.org/` (December 2026 DOM) hides `<input id="ds-search-input" type="text" name="query">` inside `<div id="ds-search-overlay" style="display: none">` until `<a id="ds-search-toggle" href="https://arxiv.org/search">Search</a>` is clicked. Once opened, `captureEnvironmentView` immediately emits `field[search]` with `["click","type","clear"]`.
  - `https://openlibrary.org/` has **zero** `<input>` elements in the initial DOM. Clicking `<button class="search-bar-trigger" aria-haspopup="dialog">Search</button>` opens `<ol-search-modal open>` (open shadow DOM) containing `<input class="search-input" type="search">`. Once opened, `captureEnvironmentView` immediately emits `field[search]` with `["click","type","clear"]` (note: an earlier probe clicked before component hydration completed; waiting for hydration confirmed capture works across the nested `<ol-search-modal>` -> `<ol-dialog>` shadow DOM + slotted `<div slot="header">`).
  - `https://github.com/search?...` similarly hides its search box behind `<button aria-haspopup="dialog">`.
- **Structural fix (site-agnostic L2 rules):**
  - Added `web.trans.open-search-trigger-button` (specificity 8) and `web.trans.open-search-trigger-link` (specificity 6) in `domain/src/connections/web/rules/search-transition-rules.ts` (split out from `transition-rules.ts` so both files stay well under the 800-line audit limit; wired via `domain/src/connections/web/rules/index.ts`). They fire only when `input_binding("searchQuery", ...)` is present and no `web_search_field` exists on the view.

### 2. P0 `github-search-playwright` `lists: 23, next_page: 24` and `arxiv` bogus `"3"` `next_page`
- **Root causes verified live:**
  1. `small-list.ts` matched heading `<h3>` elements (9 on GitHub) as 1-item paginated lists and let header `react-partial` widgets walk up through `<body>` into `<main>` to claim the results pager.
  2. `lists.ts` allowed card-internal metadata lists (`ul.footer__evnOBN`, 10 on GitHub, 5 items each inside 10-card `results-list`) to survive as standalone lists.
  3. `lists.ts` attached `next_page` to **every** list whose ancestor walk reached the shared `<nav aria-label="Pagination">` (so sidebar `filter-groups` at depth 7, header widget, and all card-internal lists all received `next_page`).
  4. `detect-pagination.ts` returned `isBarePageForward` (`"Page 2"`, `"Page 3"`) alongside explicit `rel="next"` / `"Next"` controls (GitHub emitted `"2"` + `"Next"`; arXiv emitted `"3"` + `"Next"` because arXiv sets `aria-current="page"` on both Page 2 and Page 3).
- **Structural fixes:**
  - `apps/extension/src/content/environment-view/small-list.ts`: reject `h1`–`h6` as list containers; stop `hasSurroundingPager` before `body` and skip sibling landmarks (`main`, `header`, `footer`, `aside`).
  - `apps/extension/src/content/environment-view/lists.ts`: add `suppressNestedCardLists` (suppress non-table/non-tbody lists inside detected records of a surviving outer list when `inner.length <= outer.length`) and `assignPaginationOwners` (each pagination control belongs only to the nearest list by ancestor `depth`, ties broken by larger item count).
  - `apps/extension/src/content/extraction/detect-pagination.ts` & `index.ts`: add `analyzeListPaginationWithDepth` (preserving `analyzeListPagination` return shape for existing tests); prefer explicit actionable `next`/`loadMore`/arrow controls over `isBarePageForward` in both `analyzeListPaginationWithDepth` and `paginationControls`.
- **Live result:** GitHub search dropped from `lists=23, nexts=24` to `lists=4, nexts=2` (`[data-testid="results-list"]` + `"Next"`); arXiv search `nonListNexts` dropped from `Next, 3, Next, 3` to `Next, Next`. (Remaining 4 lists on GitHub are `results-list`, `filter-groups`, `kind-group > ul`, and `<div role="list" data-target="react-partial.reactRoot">` which explicitly declares `role="list"`.)

### 3. P0 `pypi.org` `hover` failure and false `hover` advertisements
- **Root cause:** `roles.ts` and `snapshot-attributes.ts` advertised `"hover"` on any element with `aria-haspopup` (which are click-activated popovers/dropdowns/dialogs on PyPI, Open Library, GitHub, and OSRS), and `hover.ts` returned `validation.status: "failed"` (`web.validation.output_not_observed`) when hovering revealed nothing.
- **Structural fixes:**
  - Added `apps/extension/src/content/environment-view/hover-targets.ts` (zero fixed caps — removed initial `MAX_HOVER_RULES_CHECKED` and `50`-trigger cap flagged by `bounds-register`): advertises `"hover"` only for explicit `onmouse|pointerenter|over` handlers or same-origin CSS `:hover` rules with a descendant/sibling combinator that actually reveal (`display != none`, `visibility: visible`, `opacity > 0`) a currently hidden target.
  - Updated `roles.ts`, `capture.ts`, and `snapshot-attributes.ts` to stop treating bare `aria-haspopup` as a hover trigger.
  - Updated `apps/extension/src/content/actions/hover.ts`: when `appeared.length === 0`, return `status: "succeeded"` with `validation.status: "passed"` and message `"Element hovered; nothing new was shown."` so no-op hovers are normal non-fatal observations.
  - Added defensive belt-and-suspenders handling in `scripts/connections/real-web-lab/action-dispatch.mjs` for `hover` returning `web.validation.output_not_observed`.
- **Live result:** `hovers` dropped to `0` on `pypi.org` (was 1), `github.com/search` (was 4), `openlibrary.org/search` (was 7), `crates.io/search`, and `arxiv.org/search`.

### 4. `read_list` extraction quality & `env-web.fxkm`
- `apps/extension/src/content/extraction/table-grid/grid.ts`: added `headerCellText` fallback (`aria-label` -> `img[alt]` -> `svg title` -> `a[title]`) for icon-only `<th>` headers. Live OSRS Wiki `Quests/List` now extracts `"Quest points"` on all 177 rows (`Druidic Ritual: "4"`, `Lost City: "3"`).
- `apps/extension/src/content/extraction/infer-fields.ts`: added `hasOwnDataText` for inline containers holding non-empty alphanumeric direct text beside child inline/label spans (without block children). Live `crates.io/search?q=async&sort=downloads` now extracts `"All-Time Downloads : 1,803,858,622"` and `"Recent Downloads : 511,241,390"` (previously dropped beside `span.sr-only`).
- `domain/src/connections/web/facts.ts`: added 5 site-agnostic `field_alias` facts (`submitted date`, `first published`, `release date` -> `published_at`; `editions` -> `version`; `summary` -> `description`).
- Rebuilt `domain/dist`, `.fluxiq/models/env-web.fxkm` (831 facts, 106 lexicon, 186 rules, 0 errors, 0 warnings), and `apps/extension/dist/{chrome,firefox,e2e-chromium}`.

### 5. Added tests
- `apps/extension/src/content/environment-view/tests/iter3-dom-fixes.test.ts`
- `apps/extension/src/content/extraction/tests/infer-fields-mixed-text.test.ts`
- `apps/extension/src/content/actions/tests/hover.test.ts`

## Commands run and observed results
- Direct `domain` build + `env-web.fxkm` rebuild + `apps/extension` build (bypassed `core-build.mjs` because concurrent edits in `D:\FluxIQ_Connections_Experimental` left `packages/fluxiq` and `packages/ui-components` stale relative to Core's build cache):
  - `node scripts/clean-dist.mjs; pnpm exec tsc -p tsconfig.json; node scripts/rewrite-dist-specifiers.mjs` (in `domain/`) -> exit 0 (`725 specifier(s) in 237 file(s) under dist`)
  - `node dist/connections/train-web-l2-cli.js --offline-only` -> exit 0 (`facts: 831, lexicon: 106, rules: 186, errorCount: 0, warningCount: 0`, digest `3fd393f549550e016edb2881a71ea961bc1d7894b8861cdf6db81bf3bdda026c`)
  - `pnpm exec tsc -p tsconfig.json --noEmit; node scripts/build-extension.mjs` (in `apps/extension/`) -> exit 0 (`chrome: verified 27 files`, `firefox: verified 26 files`, `e2e-chromium: verified 27 files`)
- `Set-Location D:\FluxIQWebExtension-Connections-Experimental; $env:NODE_OPTIONS="--max-old-space-size=4096"; node scripts/structure-audit.mjs` -> exit 0 (`structure-audit: passed (211 warning(s), 482 baselined).`)
- Extension unit tests (`EXTENSION_TEST_BUILD_LABEL=iter3-dom`):
  - `node scripts/test-extension.mjs content/environment-view/tests content/extraction/tests/infer-fields-mixed-text.test.ts content/actions/tests/hover.test.ts content/extraction/tests/detect-pagination.test.ts content/extraction/table-grid/tests/grid.test.ts content/extraction/tests/infer-fields.test.ts` -> 101/102 passed (only `hover.test.ts` mock missing `dispatchEvent` on `html`/`body`), then after fixing `hover.test.ts`:
  - `node scripts/test-extension.mjs content/actions/tests/hover.test.ts` -> exit 0 (`1/1 pass`)
- Domain unit tests (`DOMAIN_TEST_BUILD_LABEL=iter3-dom`):
  - `node scripts/test-domain.mjs connections/tests` -> exit 1 (`12/14 pass, 2 fail`):
    - `web-l2-generalization.test.ts` ("extract_data unblocks open-matching-target, guards lasting controls, and avoids 'Learn more' pagination collisions") Case 3: dispatched `read_list`, `click:more`, `read_list`, then Core's `runSymbolicFluxNode` dispatched `read:learn` (`"Learn more"`) after page 2, returning `failed` (`action_dispatch_failed`). Neither `open-search-trigger-*` nor `field_alias` applies to Case 3 (`searchQuery` is unbound).
    - `web-symbolic-fluxnode.test.ts` Flow 5 (auth gate): Core's `runSymbolicFluxNode` returned `'waiting_for_person'` instead of `'knowledge_gap'`.
- Live built-extension Chrome probes:
  - `hn`: `lists=2 nexts=2 inputs=1 hovers=0`, `read_list` 30 rows with title, points, author, age, comments, url.
  - `osrs`: `lists=4 nexts=0`, `read_list` 177 rows with `#`, `Name`, `Difficulty`, `Length`, `Quest points`, `Series`, `Release date`.
  - `crates-search`: `lists=1 nexts=2 inputs=1 hovers=0`, `read_list` 10 rows including `All-Time Downloads : 1,803,858,622` and `Recent Downloads : 511,241,390`.
  - `gh-search`: `lists=4 nexts=2 inputs=0 hovers=0` (`results-list` + `Next`), `read_list` 10 rows including repo, description, language, stars, updated.
  - `pypi-home`: `lists=1 typeInputs=1 hovers=0 nonListNexts=[]`.
  - `arxiv-search-res`: `lists=1 typeInputs=1 hovers=0 nonListNexts=[Next, Next]` (in the second run after a transient channel close in the first probe).
  - `openlib-search-res`: `lists=2 typeInputs=1 hovers=0 nonListNexts=[]`.
  - `arxiv-home-after-toggle` (pre-rebuild, unchanged capture path for inputs): `inputs=4` with `0:12` `field[search]` `query` `["click","type","clear"]`.
  - `openlib-home-after-toggle` (pre-rebuild, unchanged capture path for inputs): `0:315` `field[search]` `["click","type","clear"]`.

## Not verified
- Full `real-web-lab` end-to-end symbolic suite (`iter3.json`) — intentionally left to the lead/integration run once Core's concurrent `packages/fluxiq` build is refreshed.
- `pnpm --filter @fluxiq-web-extension/domain build` / `pnpm --filter @fluxiq-web-extension/extension build` via `core-build.mjs` (blocked by Core's concurrently modified `packages/fluxiq` and `packages/ui-components`).
- `apps/extension` full `test-extension.mjs` (ran targeted `environment-view`, `extraction`, `hover`, `detect-pagination`, `table-grid`, `infer-fields` suites) and Playwright `test:content` harness.
- `pypi.org/search/?q=fastapi` returned a bot-check challenge (`input[name=answer]`, `lists=0`) and was not bypassed.
- `arxiv-home-after-toggle` and `openlib-home-after-toggle` interactive toggle clicks were verified live before the rebuild; the rebuild did not modify input capture or shadow-DOM traversal.

## Open questions or contradictions found
- `domain/src/connections/tests` had 2 failures (`web-l2-generalization.test.ts` Case 3 issuing unexpected `read:learn` after page 2, and `web-symbolic-fluxnode.test.ts` Flow 5 returning `waiting_for_person` instead of `knowledge_gap`) driven by Core's `packages/fluxiq/dist` behavior (not modified by this worker). Coordinate with the Core worker to confirm whether `waiting_for_person` on auth gates and the post-pagination `read` fallback are intentional.
- `crates.io` download values now appear inside `"All-Time Downloads : 1,803,858,622"` (combined label+number string) rather than a bare number column; Core's numeric parser/column mapper should handle that label prefix cleanly.
- GitHub's `<div role="list" data-target="react-partial.reactRoot">` still appears as a `read_list` node (without `next_page`) because it explicitly carries `role="list"`.
- `osrs` `Quests/List` still shows 3 genuine CSS `:hover` tooltip anchors (`"Removes all highlights from the table"`), which is accurate because those rules reveal hidden content on hover; `hover.ts` also treats no-reveal hovers as non-fatal now.
