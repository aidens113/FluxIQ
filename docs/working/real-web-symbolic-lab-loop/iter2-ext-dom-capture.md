# Iteration 2 Extension DOM Capture, Overlay, Table, Pagination, Combobox, and Settle Fixes

- **Date:** 2026-12-25
- **Repo:** `D:\FluxIQWebExtension-Connections-Experimental`
- **Outcome:** Done (with documented out-of-scope blockers on `domain/src/connections/mind2web-miner.ts` and `scripts/connections/real-web-lab.mjs`)

## What Changed and Why

Zero site-specific selectors, CSS classes, or URLs were added; every change is structural DOM, ARIA, or geometry logic.

1. **False-positive `covering` layers & loading spinners**
   - `apps/extension/src/content/document-layers/scan.ts` + `index.ts`:
     - Exported `isOffscreenOrClipped(element, doc)` to detect `sr-only` clipping (`clip: rect(0/1px)`, `clip-path: inset(>=50%)`, `<= 2px` clipped overflow boxes) and elements positioned permanently above/left of the scrollable viewport origin (or `fixed` outside the viewport), leaving zero-sized stub rects untouched.
     - Skipped off-screen/clipped and `opacity: 0` controls as occlusion hit-test candidates.
     - Filtered `victimsMap`/`blockerByVictim` through `isBlockingLayer`, keeping open dialogs/modals, non-chrome pinned overlays that are not thin edge bars (`height <= 25%` of viewport height at top, or at bottom covering `< 2` controls), raised/large center-covering non-content layers, and empty backdrop/scrim containers (`div`/`section`/`aside` with `>= 80x80` box and no text/controls), while rejecting ordinary content overlaps (`<a>`, `<p>`, headings) and `<header>`/`<nav>`/`<footer>` chrome bars.
   - `apps/extension/src/content/evidence/loading.ts`:
     - Split authoritative markers (`[data-skeleton]`, `[data-loading]`, `[data-busy='true']`, `[data-state='loading']`, `progress`, `[role='progressbar']`, loading `status`/`alert`) from heuristic class/id/testid matches (`HEURISTIC_SPINNER_SELECTOR`).
     - Added `isGenuineHeuristicSpinner`: token-boundary matching with negated/completed/idle/lazy rejection (`not`, `no`, `non`, `done`, `loaded`, `complete`, `finished`, `stopped`, `idle`, `inactive`, `lazy`, `ready`, `preloaded`), rejection of semantic content/nav tags and containers holding interactive/heading descendants, `LOADING_PHRASE_ONLY` verification on any non-empty label text (removing arbitrary char-length caps), and active CSS animation / SVG `<animate>` check when `getComputedStyle(...).animationName` is exposed so static icons and stale `loading` classes (OpenLibrary's 13 false spinners) do not stall `settled`.

2. **Off-screen skip-links & 109-attempt `obstructed_target` spin loop**
   - `apps/extension/src/content/environment-view/capture.ts`: skipped emitting `isOffscreenOrClipped` nodes as visible nodes (preserving `emittedChildren` and leaving `computeWordCarriers` intact so icon buttons keep `sr-only` labels).
   - `apps/extension/src/content/action-runtime/reveal/page-work.ts`: tightened `isShown` to reject elements with zero client rects or `isOffscreenOrClipped(...) === true` instead of trusting `checkVisibility()` alone.
   - `apps/extension/src/content/action-runtime/recovery/attempt.ts`: added `unshownWithoutWorkAttempts` so if `pageWork` reports `shown() === true` while zero page work occurred and the actionability gate still rejects `TARGET_NOT_SHOWN`, recovery stops after 2 attempts instead of spinning for the full 12s command timeout.

3. **Table headers, `colspan`/`rowspan`, and paired multi-row records**
   - Created `apps/extension/src/content/extraction/table-grid/{grid.ts,index.ts}` (re-exported from `extraction/index.ts`): sparse `Map`-based `colspan`/`rowspan` occupancy matrix (supporting `rowspan="0"` bounded by section end, no arbitrary `MAX_TABLE_SPAN` cap), `<thead>`-first header detection, mixed `th`/`td` header rows (e.g. empty corner `<td>` or single leading mixed header above `<td>` data rows), multi-row `"Parent / Child"` headers without duplicating vertical `rowspan` labels, and rejection of 2-column key-value infoboxes.
   - Updated `apps/extension/src/content/extraction/infer-fields.ts` (`columnSources`, `coverageOf`/`resolvesIn` with per-pass `WeakMap<Element, TableGrid>`), `apps/extension/src/content/extraction/field/reader.ts` (`readColumn`), and `apps/extension/src/content/environment-view/lists.ts` (`collectTableColumns`) to share `buildTableGrid`.
   - Wired `detectTableRowStride` + `companionRowAt` in `environment-view/lists.ts` returning `rowGroups` + `groupedCompanions`; updated `capture.ts` to omit `groupedCompanions` from flat sibling emission and nest them beneath their primary `<tr>` record node.
   - Indexed `detectTableRowStride` groups in `apps/extension/src/content/extraction/table-stride/stride.ts` using `Map`s and cached `cellStructure`.
   - Extracted `detectSmallList` into `apps/extension/src/content/environment-view/small-list.ts` to keep `lists.ts` under the 800-line audit limit.

4. **Semantic containers, `time[datetime]`, full navigation `shown.link`, and O(N) capture speed**
   - `domain/src/environment/attributes/shown.ts` + `capture.ts` + `shown.ts` + `snapshot-attributes.ts`: added `datetime` shown attribute for `<time>`, preserved bare semantic containers (`table`, `thead`, `tbody`, `nav`, `main`, `form`, `ul`, `ol`) when they have emitted children, added `"time"` to `TEXT_KINDS`, preserved explicit semantic ARIA roles (`status`, `alert`, `progressbar`, `combobox`, `listbox`, `tablist`, `navigation`, `main`, `table`, `row`, `columnheader`, `rowheader`, `region`, `dialog`, `alertdialog`) as `kind` even when `carriedText` is present, and broadened search-field cues (`keyword`, `keywords`, `term`, `s`, `find`).
   - `apps/extension/src/content/environment-view/address.ts`: preserved query strings/hashes up to 512 chars on navigation/pagination/search/sort links (`rel="next"|"prev"` or nav query params), keeping the existing 120-char `[parameters left out]` behavior for other long URLs.
   - `apps/extension/src/content/environment-view/identity-readers.ts`: added `withIdentityCaptureCache` (single `[id]` pass, cached `idCounts`, per-parent tag-name sibling index cache, memoized XPath prefixes) eliminating quadratic `doc.querySelectorAll('[id="..."]')` scans.
   - `environment-view/lists.ts`: cached `ancestorCustomTagSet`, switched `hasContentLinkOrMedia` to `cache.childrenOf(element)`.
   - `environment-view/capture.ts` + `shown.ts`: merged `buildChildrenMap`/`buildParentMap` into `buildTreeMaps` and passed `carriers.listedIds` (`ReadonlySet<string>`) into `isMissingForLabel` for O(1) lookup.

5. **Pagination, ARIA combobox select, SPA settle, and lazy scroll**
   - `apps/extension/src/content/extraction/pager-reading/label.ts` (extracted to keep `detect-pagination.ts` under 800 lines) + `pager-reading/index.ts` + `pager-reading/drawn-control.ts` + `detect-pagination.ts`: recognized bare `"More"` (query param or `/page/<N>` path), `"Page 2 >>"` / `"Page N"` (relative to `aria-current` or when no lower `"Page M"` sibling exists), `title` fallback when text is empty/symbol-only, `MAX_ANCESTOR_LEVELS = 16` bounded by `<main>`/`<body>`, and memoized `pageDrawnControls` inside `analyzeListPagination` without `querySelectorAll("*")`.
   - `environment-view/roles.ts`, `state.ts`, `snapshot-attributes.ts`, `domain/src/environment/check/select.ts`, `apps/extension/src/content/actions/select.ts`: mapped `role="combobox"` to `kind: "combobox"` offering `select`, populated `options`/`value` when `aria-controls`/`aria-owns` references a present `[role="listbox"]`, allowed closed `combobox` triggers without pre-listed `options` in `checkSelectAction`, and implemented ARIA `combobox`/`listbox` click-open + `[role="option"]` selection + verification in `selectAction`.
   - `apps/extension/src/content/actions/execute.ts`: tracked transitions on `select`, `check`, `scroll`, `next_page`; prevented `promoteQuietPaintedView` from promoting empty `main` shells.
   - `apps/extension/src/content/actions/transition-settle.ts`: observed `childList`/`characterData` mutations from action start so non-navigating async DOM updates wait for `askPageQuiet`.
   - `apps/extension/src/runtime/navigation/settle-view.ts`: measured hydration inside `<main>` / `[role="main"]` (excluding `nav`/`header`/`footer` chrome when no `<main>` exists).
   - `apps/extension/src/background/connection/active-page.ts`: stopped permanently dropping `settledViewWatches` on `tabComplete` when an SPA view is still unsettled and not a quiet painted candidate; added `hasEmptyMainShell` guard to `isQuietPaintedViewCandidate`.
   - `apps/extension/src/content/actions/scroll.ts`: added `waitForLazyGrowth` on downward `scrollByDirection` before capturing the final snapshot.
   - `apps/extension/src/content/actions/type.ts` + `action-runtime/keyboard/press-key.ts`: replaced bare 50ms timeout with frame-aware `waitForInputSettle`; added `noFormSubmission` on `KeyPressOutcome` so `type` with `submit: true` checks for URL/DOM reaction on non-`<form>` search inputs and fails honestly when nothing happened.

## Commands Run and Observed Results

- `domain`: `$env:DOMAIN_TEST_BUILD_LABEL='iter2-ext-dom'; node scripts/test-domain.mjs environment/tests/` -> **`# tests 68 / # pass 68 / # fail 0`** (`DOMAIN_TEST_EXIT=0`, 21.17s).
- `apps/extension` full affected suite: `$env:EXTENSION_TEST_BUILD_LABEL='iter2-ext-dom'; node scripts/test-extension.mjs environment-view/tests evidence/tests/loading extraction/table-grid/tests extraction/table-stride/tests extraction/tests/detect-pagination extraction/tests/infer-fields actions/tests/select-option-label actions/tests/execute actions/tests/scroll actions/tests/type-unsent-form actions/tests/next-page action-runtime/recovery/tests runtime/navigation/tests/settle-view background/connection/tests/active-page` -> **`# tests 286 / # pass 286 / # fail 0`** (`EXT_TEST_EXIT=0`, 18.94s).
- `apps/extension` post-extraction check (`detect-pagination` + `environment-view/tests/lists`): **`# tests 29 / # pass 29 / # fail 0`** (`EXT_TEST_EXIT=0`, 1.12s); earlier run including `pager-reading/tests` and `table-grid/tests` + `table-stride/tests`: **`# tests 78 / # pass 78 / # fail 0`**.
- `apps/extension`: `npx tsc -p tsconfig.json --noEmit` -> **`EXT_TSC_EXIT=0`**.
- `apps/extension`: `node scripts/build-extension.mjs` -> **`EXT_BUILD_EXIT=0`** (`chrome: verified 27 files`, `firefox: verified 26 files`, `e2e-chromium: verified 27 files`).
- `node scripts/structure-audit.mjs` -> **0 violations in all owned files**; **3 pre-existing violations** in must-not-touch `scripts/connections/real-web-lab.mjs` (`failure-as-empty`, `file-lines` 1149, `swallowed-failure`).
- `pnpm --filter @fluxiq-web-extension/domain build` -> **Blocked** by `scripts/check/core-build.mjs` (parallel Core lanes modified Core sources without rebuilding Core `dist`). Direct `tsc -p tsconfig.json` in `domain/` reported **0 errors in `domain/src/environment/*`**, failing only on 2 TS errors in must-not-touch `domain/src/connections/mind2web-miner.ts` (lines 487, 490: missing `evidenceGrade`, `stepIndex`, `observedAtMs`).

### Profiling Notes (5,000-Node `dom-harness.ts` Benchmark)
- `lists.test.ts` verified `perIdQueries === 0`, `allIdQueries === 1`, `wildcardSelectorCalls === 0`.
- Pure-JS `dom-harness.ts` breakdown on 5,000 nodes (`356 ms` total vs `< 200 ms` target in native Chromium): `xpathForElement` **`4.3 ms`**, `selectorFor` **`12.1 ms`**, `shownAttributesFor` **`31.1 ms`**, `lists.ts` **`64.7 ms`**, `loadingEvidence` **`69.4 ms`** (pure-JS regex `querySelectorAll`), `identity/record.ts` `recordIdentity` **`85.4 ms`** (outside owned paths).
- `analyzeLists` on 1,657-node Polymer/YouTube DOM: **`177.26 ms`** (`< 200 ms` passing).

## Not Verified

- Live 12-website Chrome rerun (`real-web-lab.mjs`) was not run here (parallel lanes own Core / `domain/src/connections/*` / `real-web-*.mjs`).
- Native Chromium wall-clock timing on a 5,000-node real page was not measured directly; only Node `dom-harness.ts` timing and query counts were measured.
- `domain/dist` rebuild is blocked until Core `dist` is rebuilt and Extension Lane G updates `domain/src/connections/mind2web-miner.ts`.
- Playwright T2 content tests (`test:content`) and full `pnpm -r test` were not run.
- `apps/extension/src/content/actions/next-page.ts` `"ended"` -> `REFUSED_BY_PAGE` mapping was intentionally preserved because it matches Core's `environmentActEffect` contract.

## Open Questions / Follow-Up Opportunities

1. **`identity/record.ts` capture cost:** On the 5,000-node synthetic DOM, `recordIdentity` accounted for `85.4 ms` of `141.3 ms` in `identityAttributes` (outside owned paths). Worth profiling if native Chromium capture on dense wiki pages exceeds 150–200 ms.
2. **`domain/src/connections/mind2web-miner.ts` build error:** Fails `tsc -p tsconfig.json` with missing `evidenceGrade`, `stepIndex`, `observedAtMs` (for Lane G).
3. **`scripts/connections/real-web-lab.mjs` audit violations:** 3 pre-existing `structure-audit` violations (`failure-as-empty`, `file-lines`, `swallowed-failure`).
4. **Core `dist` freshness:** Rebuild Core packages before running `pnpm --filter @fluxiq-web-extension/domain build` or `pnpm --filter @fluxiq-web-extension/extension build` wrappers.
