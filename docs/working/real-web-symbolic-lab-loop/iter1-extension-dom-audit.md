# Iteration 1 Audit: Web Extension DOM-to-EnvironmentView, Action Runtime, and `env-web.fxkm`

- **Date:** 2026-12-25
- **Scope:** Read-only architectural audit of `D:\FluxIQWebExtension-Connections-Experimental` against messy real-world public websites (the 12-site benchmark suite in `real-web-symbolic-lab-loop.md`).
- **Source changes made:** None (report only).

## Executive Summary

The extension's DOM capture pipeline has **no arbitrary node-count cap** (`renderedElements()` walks the entire composed tree without truncation), and `read_list` already contains strong machinery (`table-stride` for multi-row Hacker News items, `field-budget`, `compatibleTemplateRuns`, `isMorePageLink`, `trackingFreeLinkIdentity`). However, there is a **major structural gap between `captureEnvironmentView` (what Core sees and reasons over) and `read_list` (the extraction engine)**, plus several concrete correctness gaps on messy tables, SPAs, custom dropdowns, pagination, and `env-web.fxkm` rules:

1. **Non-interactive data is captured as flat, untyped text leaves, while structural context is stripped.** `capture.ts` drops semantic wrappers without `ownText`/`aria-label`/actions (`<table>`, `<thead>`, `<tbody>`, `<nav>`, `<main>`, `<header>`, `<footer>`, `<section>`, `<form>`, `<ul>`/`<ol>` when not flagged as a list). `roles.ts` leaves `kind` as `undefined` for `div`, `span`, `p`, `time`, `small`, `strong`, `code`, `b`, `em` whenever they have direct text, and drops `time[datetime]`, `rowIndex`, `colIndex`, `rowspan`, and `colspan` from shown attributes.
2. **Table structure breaks on real wikis and multi-row layouts.** `collectTableColumns` (`lists.ts:750-767`) returns **zero column headers** if *any* cell in the first row is not `<th>`. Both `infer-fields.ts:404-419` and `field/reader.ts:127-140` index `row.cells[columnIndex]` directly with no `colspan`/`rowspan` expansion (breaking Wikipedia Apollo Missions and OSRS Wiki). `lists.ts:212-218` emits Hacker News's title `<tr>`, subtext `<tr>`, and spacer `<tr>` as separate sibling record nodes in `EnvironmentView`, detaching `title` from `points`/`author`/`comments` under different `tr` parents even though `table-stride/stride.ts` already pairs them for `read_list`.
3. **Custom ARIA dropdowns/comboboxes cannot be selected.** `select.ts:110-118` rejects anything other than `HTMLSelectElement`, `domain/src/environment/check/select.ts:11-13` rejects nodes without `options`, and `roles.ts:27` maps `role="combobox"` to `kind: "field"` (while excluding it from `FIELD_ROLES`).
4. **SPA settle & `web-automation.view` push have silent drop/premature-settle paths.** `active-page.ts:451,471` clears the settled-view watch permanently if an SPA is still fetching when `tabs.onUpdated` fires `complete`; `execute.ts:213-220` skips transition watching on `select`, `check`, `scroll`, and `next_page`; `active-page.ts:251-256` and `execute.ts:247-262` can promote quiet-painted shells to `settled: true` before deferred fetches begin; and `type.ts:113` + `implicit-submission.ts:30-37` silently report `held: true` when `Enter` fails to submit non-`<form>` search inputs.
5. **Pagination misses common real-world patterns.** `detect-pagination.ts` misses Lobste.rs (`"Page 2 >>"`), ignores `title` attributes (only reads `aria-label` or text), caps ancestor walk at 6 levels (`MAX_ANCESTOR_LEVELS = 6`), and omits `pageDrawnControls` in `analyzeListPagination`.
6. **`env-web.fxkm` is heavily skewed toward e-commerce forms and lacks navigation/scraping/research rules.** Of its 35 static `TransitionRule`s, none cover `scroll`, custom ARIA dropdown/tab sorting, drill-down navigation, or table/card metadata extraction; `web.trans.open-matching-target` is gated to `active_goal_kind("achieve_facts")` so it cannot fire on `extract_data` tasks; `lexicon.ts` lacks bare `"more"` and `"page N"`; and Mind2Web (`env-web.report.json`) contributed 0 scrolls, 0 hovers, and 0 extractions from only 3 domains.

---

## 1. `captureEnvironmentView` on Real Messy Websites

### 1.1 Node counts, caps, truncation, and timeouts

| Layer | File & Lines | Cap / Limit Found | Real-Site Impact |
| --- | --- | --- | --- |
| Composed DOM walk | `apps/extension/src/content/rendered-elements.ts:8-11, 86-127` | **No node cap** (explicitly removed; skips `script`, `style`, `noscript`, `template`, `display: none` unless `includeHidden: true`). | Keeps all table rows, cards, pagination links, and search inputs on Wikipedia, HN, OSRS Wiki, GitHub, arXiv, SO, etc. |
| View node emission | `apps/extension/src/content/environment-view/capture.ts:39-196` | **No node cap** or slice. | Full DOM breadth is preserved if emitted (see 1.2 for pruning). |
| `<select>` options | `capture.ts:89`, `state.ts:100-115, 183-201` | **No option cap.** Child `<option>` elements are intentionally skipped as tree children and emitted in `attributes.options` + `attributes.value` via `collectSelectOptions` even when closed. | All native `<select>` options are visible to Core. (`OPTIONS_LISTED_ON_FAILURE = 20` in `actions/select.ts:75` only truncates error text.) |
| Displayed link URL (`shown.link`) | `apps/extension/src/content/environment-view/address.ts:3-4, 32-39` | **`LINK_DISPLAY_SPAN = 120`, `LINK_DISPLAY_PREFIX = 100`.** Replaces query/hash with `" [parameters left out]"` when `whole.length > 120`. Full URL kept only in hidden `matched.href` (`identity-readers.ts:79`, `showToModel: false`). | Long GitHub search/filter URLs, pagination cursors, arXiv query links, and tracking-heavy URLs lose query params and get clipped for model/rules. |
| Candidate/proposed fields in `read_list` | `apps/extension/src/content/extraction/infer-fields.ts:183`, `field-budget/kept-sources.ts:11, 22, 30` | **`MAX_CANDIDATE_FIELDS = 64`, `MAX_PROPOSED_FIELDS = 64`** (`RESERVED_PARTIAL_CONTROLS = 4`, `RESERVED_PARTIAL_FIELDS = 8`). | Very dense cards or wide wiki tables with >64 descendants/columns can drop lower-coverage or late fields. |
| Per-frame capture IPC timeout | `apps/extension/src/background/connection/dom-snapshot.ts:90`, `background/connection/environment-view/capture.ts:69, 78-83` | **`FRAME_SNAPSHOT_WAIT_MS = 10_000` ms.** Returns `undefined` on timeout (falls back to `onLateView`). | Synchronous `captureEnvironmentView` on huge DOMs (OSRS Wiki Quests/List, Wikipedia Apollo articles) runs `getComputedStyle` + `checkVisibility` + `analyzeLists` (including `ancestorCustomTagSet` per element at `lists.ts:448` and `hasContentLinkOrMedia` bypassing `cache.childrenOf` at `lists.ts:619-627`) + `xpathForElement` (`doc.querySelectorAll('[id="..."]')` per ancestor at `identity-readers.ts:436-438`). Risk of main-thread stalls or 10s IPC timeout. |
| Hidden subtrees | `apps/extension/src/content/environment-view/capture.ts:42`, `background/connection/server-command-channel.ts:507` | `includeHidden` defaults to `false` and gateway captures do not pass `includeHidden: true`. | Closed custom dropdown menus, collapsed Wikipedia sections, and hidden filter drawers are absent until opened. |

### 1.2 Hierarchy, links, tables, cards, `<select>`, and non-interactive data nodes

- **Hierarchy (`node.children` vs `parentId`):** `EnvironmentNode` encodes hierarchy via nested `children` arrays (`capture.ts:173-178`), not a flat `parentId` field. However, `capture.ts:152-155` drops every element where `hasShownContent(shown, actions, secret)` is false and `isRecordNode(...)` is false, splicing its children upward:
  - Semantic landmarks without `aria-label` / direct text (`<nav>`, `<header>`, `<main>`, `<footer>`, `<aside>`, `<section>`, `<form>`, `<table>`, `<thead>`, `<tbody>`, `<ul>`, `<ol>`, `<dl>`) are **silently stripped** unless `analyzeLists` flags them as a `list`.
  - Result: Core loses whether a link sits in `<nav>`, `<main>`, `<header>`, `<footer>`, `<aside>`, or `<form>`, and loses `<table>` boundaries when `<tbody>` (not `<table>`) is flagged as the list host.
  - Note: `<nav aria-label="Pagination">` *is* kept because `shown.ts:74-75` copies `aria-label` into `shown.text` and `shown.ts:86` sets `kind = role ?? tag`.
- **Non-interactive data nodes (scores, dates, authors, prices, descriptions):**
  - *Are they captured?* **Partially yes — when they carry direct text nodes.** `shown.ts:69-75, 118-121` extracts direct text nodes via `ownText()` (`sensitive-text.ts:60-69`), so leaf `<td>`, `<th>`, `<li>`, `<span>`, `<div>`, `<p>`, `<time>`, `<a>` elements with text *do* emit `attributes.text`.
  - *What is lost:*
    - `roles.ts:40-42` defines `TEXT_KINDS = new Set(["li", "td", "th", "dt", "dd", "figcaption", "caption", "legend", "blockquote", "img"])`. For `p`, `div`, `span`, `time`, `small`, `strong`, `em`, `code`, `b`, `shown.ts:86` yields **`kind: undefined`** whenever `carriedText` is truthy (even on `role="status"`, `role="alert"`, or `role="progressbar"` elements that carry text, breaking `WEB_L2_FACTS`'s `status`/`alert`/`progressbar` taxonomy!).
    - `<time datetime="2026-01-15">2 days ago</time>` loses `datetime` in shown attributes (`WEB_SHOWN_ATTRIBUTES` in `domain/src/environment/attributes/shown.ts` has no `datetime`, `data-*`, `lang`, or `value` on non-inputs).
    - Inline runs split across mixed tags (e.g., `<a>`, `<b>`, `<span>`, text node siblings like `"42 points by alice 3 hours ago | 15 comments"`) become separate sibling nodes with no `kind`, or drop `parent` semantic grouping when the wrapper `<div>`/`<span>` has no `ownText` and isn't a detected record.
    - Icon-plus-number stats (e.g., GitHub star count where number is inside `<span aria-label="1234 stars">1.2k</span>` or sibling `<svg>` + text) lose `aria-label` equivalence when `shown.ts:74` prefers `carriedText` over `aria-label` (though `name` preserves it when different, `WEB_L2_RULES` and `roles.ts` don't interpret numeric abbreviations like `12.4k`).
- **Table structure (`<table>`, `<tr>`, `<td>`, `<th>`, headers, indices, spans):**
  - `lists.ts:750-767` (`collectTableColumns`) **fails outright on messy real-world tables**:
    - Line 755: `if (headers.length === 0 || headers.some((cell) => cell.tagName.toLowerCase() !== "th")) return;` — a single `<td>` (even an empty corner cell) in the first row suppresses **all** `column` labels for the entire table.
    - Ignores `<thead>` vs preceding banner/caption/filter rows, ignores multi-row headers, ignores `colspan`, and ignores `rowspan`.
    - Emits only `attributes.column` (header text string, and only when `words !== undefined` per `shown.ts:102-105`). Does **not** emit `rowIndex`, `colIndex`, `rowspan`, `colspan`, or `table`/`thead`/`tbody` container kinds.
  - **Same `colspan`/`rowspan` bug in `read_list`:** `infer-fields.ts:404-419` (`columnSources`) and `field/reader.ts:127-140` (`readColumn`) index `headerRow.cells[columnIndex]` / `row.cells[index]` directly (`field/reader.ts:48` explicitly notes `colspan is not modelled`). On Wikipedia Apollo Missions and OSRS Wiki tables with `rowspan`/`colspan`, columns silently shift left into the wrong headers or return `null`!
- **Paired multi-row layouts (Hacker News `tr.athing` + subtext `tr` + spacer `tr`):**
  - `read_list` handles this via `content/extraction/table-stride/stride.ts` (`infer-list.ts:156-163`, `infer-fields.ts:227-237`), prefixing companion selectors with `:scope + tr`.
  - **`captureEnvironmentView` does NOT use `table-stride`!** `lists.ts:171-218` (`detectSiblingRuns`, `width = 1..4`) marks every row in the stride as a separate flat member of `records`. Thus in `EnvironmentView`, Hacker News `title` and `url` sit under one `tr` node while `points`, `author`, `age`, and `comments` sit under the *next sibling* `tr` node, with no grouping node or link between them.
- **Repeating sibling card groups:**
  - `lists.ts:83-135, 160-299` detects contiguous runs (width 1–4, threshold 3 for structured/explicit records or 6 otherwise), non-contiguous clusters across ad/promo slots (`appendNonContiguousRuns`), and small 1–2 item lists (`detectSmallList`).
  - Gap: `lists.ts:619-627` (`hasContentLinkOrMedia`) walks raw `element.children` instead of `cache.childrenOf(element)`, and `isDataRecord` (`lists.ts:738-748`) requires `textLeaves >= 2 && textChars >= 12`, which can miss compact single-line stat/tag records. `detectSiblingRuns` requires 3+ matching siblings for structured records and 6+ for non-explicit `<div>` cards unless `childrenOf(sample).length >= 2` (`lists.ts:635`).
- **`href` / URLs:**
  - Full resolved HTTP(S) URLs are stored in hidden `matched.href` (`address.ts:29`, `identity-readers.ts:79`).
  - Shown `link` is relative on same origin and clipped/stripped beyond 120 chars (`address.ts:3-4, 34-37`). Non-`a`/`area` elements with `data-href` or JS navigation have no `link`.
- **Snapshot fallback parity:** `snapshot-attributes.ts:17, 32, 249` mirrors the same `TEXT_KINDS`, `combobox: "field"`, and `<select>`-only `actions.push("select")` limitations as live capture.

---

## 2. Web Actions, SPA Readiness & `web-automation.view` Pushing

### 2.1 Action capability matrix against the 12-site benchmark

| Human Action | Current Implementation | Status | Concrete Root Cause / Gap (File:Line) |
| --- | --- | --- | --- |
| Click nav links | `actions/click.ts:218-237`, `action-runtime/click-gesture.ts:26-59`, `action-runtime/in-place-effect.ts` | Mostly works | Synthetic pointer+mouse sequence + `in-place-effect` watch handles SPA links. Gap: `execute.ts:276` `initiatedLinkNavigation` only checks `validation.actual.includes("was initiated")`, not whether `target="_blank"` or a router opened a new tab; `action-runner.ts:262-265` does not treat `initiatedLinkNavigation` directly as `navigated` if `tabNavigationEpochs` hasn't bumped yet. |
| Type into search + Enter / submit | `actions/type.ts:109-133`, `action-runtime/keyboard/press-key.ts:81-98`, `keyboard/implicit-submission.ts:29-42` | Partial | 1. `type.ts:113` waits a hardcoded **50 ms** before value read-back (fragile on controlled React/Ember inputs that re-render). 2. `implicit-submission.ts:30` only submits `HTMLInputElement` text fields inside a `<form>` with a submit button or 1 field. On JS/SPA search bars without `<form>` (or multi-field forms without submit button), `press-key.ts:95` returns **`held: true`** even though nothing submitted! |
| Native `<select>` sort/filter | `actions/select.ts:100-142`, `domain/src/environment/check/select.ts:4-21` | Works | Matches by `value`, `label`, or `index`, falls back to unique label match (`onlyOptionReading`), waits up to `OPTION_WAIT_MS = 2_000` ms for late-filled options. **Gap:** `execute.ts:213-220` does not track SPA transitions (`transition-settle.ts`) after `select`! |
| Custom ARIA combobox / listbox / menu sort (GitHub, Crates.io, SO) | `roles.ts:13, 27, 29, 172`, `actions/select.ts:110`, `domain/src/environment/check/select.ts:11-13` | **Broken** | `select` refuses every non-`HTMLSelectElement` (`TARGET_NOT_ACTIONABLE`) and every node without `attributes.options`. `roles.ts:27` maps `role="combobox"` to `kind: "field"` (not `"combobox"`/`"select"`) and omits `combobox` from `FIELD_ROLES`, emitting only `["click"]` (plus `"hover"` if `aria-haspopup` is set). Options inside unmounted/hidden popovers are invisible. |
| Pagination: "Next" / "More" / "Page 2 >>" | `actions/next-page.ts:94-179`, `extraction/detect-pagination.ts:93-170, 242-319, 456-494`, `actions/extract/inferred-list.ts:207-213` | Partial | 1. HN `"More"` works via `isMorePageLink` (`detect-pagination.ts:157-168`). 2. **Misses Lobste.rs `"Page 2 >>"`** (fails `NEXT_LABEL`, `FORWARD_LABEL`, exact `"more"`, `ARROW_NEXT_GLYPHS`, and bare-digit check). 3. Ignores `title` attribute on pagination controls (`detect-pagination.ts:329, 341, 490`). 4. `MAX_ANCESTOR_LEVELS = 6` (`detect-pagination.ts:93`) stops short on deeply nested SPA wrappers. 5. `analyzeListPagination` (`detect-pagination.ts:242-279`) omits `pageDrawnControls`, unlike `detectPagination` (`:289`). 6. `next-page.ts:66-76, 154-156` turns `"ended"` into a failed `REFUSED_BY_PAGE` for `web-automation.next_page`. |
| Scrolling for lazy-loaded items | `actions/scroll.ts:155-196, 267-320` | Partial | `scroll({ mode: "untilStable" })` handles infinite growth (`GROWTH_WINDOW_MS = 900` ms), **but** `web-automation.scroll` uses `{ direction: "up" | "down" | "into_view" }`: `scrollByDirection` (`scroll.ts:171-196`) only moves 1 viewport height and returns immediately with **no wait for lazy-loaded DOM/network content** and `execute.ts:213-220` does not watch transitions on `scroll`. |
| Waiting for SPA network/DOM settle (GitHub, Crates.io, OpenLibrary) | `content/actions/transition-settle.ts:55-84`, `runtime/navigation/settle-view.ts:26-50`, `shared/scheduled-work-event.ts:59` | Fragile | 1. `transition-settle.ts:68-73`: if URL did not change and `isPageWorkBusy(view)` is false after 2 animation frames (~32–100 ms; e.g. fetch triggered via microtask/`setTimeout`/framework scheduler, or page-world work tracker not yet wired), returns `{ settled: true }` immediately without waiting! 2. `PAGE_QUIET_WINDOW_MS = 100` ms (`scheduled-work-event.ts:59`) is very short for async Ember/React fetch waterfalls between skeleton paint and data arrival. 3. `settle-view.ts:56-62` treats any view with `>= 3` nodes and `>= 80` chars as hydrated (header/nav chrome alone passes 3 nodes / 80 chars even while `<main>` results are still empty/loading!). |

### 2.2 Reliability of gateway `web-automation.view` pushes

Verified in `apps/extension/src/background/connection/active-page.ts`, `server-command-channel.ts:271, 506-510`, `runtime/action-runner.ts:115, 262-275`, and `content/actions/execute.ts:247-285`:

- **After navigation commands (`navigate`, `back`) and `navigated` clicks:** Reliable when `tabNavigationEpochs` or `result.navigation?.began` triggers `action-runner.ts:266-274` -> `waitForTabReady` + `ensureContentScript` + `attachEnvironmentView(..., true)`.
- **Premature settlement bug #1 (`active-page.ts:451, 471` + `376-380`):** When an action leaves `settled: false`, `noteUnsettledView` arms a 2s poll (`DEFAULT_SETTLED_VIEW_POLL_MS = 2_000`). If `tabs.onUpdated` fires `status === "complete"` while an SPA is *still* fetching/rendering (`view.settled === false` and not yet quiet-painted), line 471 calls `this.clearSettledViewWatch(tabId)` and **drops the watch permanently**. If `followUpUsed` was set to `true` at line 451 before `complete`, `scheduleSettledViewPoll` (line 380) refuses to retry.
- **Premature settlement bug #2 (`active-page.ts:251-256, 560-570` and `execute.ts:247-262`):** `promoteQuietPaintedView` / `isQuietPaintedViewCandidate` flips `settled: false` to `settled: true` and strips `context.loading` whenever `view.nodes.length > 0` and no `aria-busy="true"` or indicator is painted yet — firing falsely on SPA app shells whose header/sidebar rendered before the search fetch started.
- **Silent miss on URL-unchanged SPA updates (`active-page.ts:236-243`):** Heartbeats skip view capture when `lastSent.settled === true && lastSent.url === currentUrl`. If a client-side fetch/filter/lazy-load updates the DOM without changing `location.href` or firing `tabs.onUpdated`, no background `web-automation.view` update is pushed.
- **No `web-automation.view` after `read`/`read_list`:** Intentional (`execute.ts:236`, `action-runner.ts:121, 775`) — fine unless a read discloses collapsed text (`discloseText`).
- **Late IPC recovery:** `captureMergedEnvironmentView` (`background/connection/environment-view/capture.ts:78-83`) handles `onLateView` -> `noteObservedEnvironmentView`, which properly guards against emitting 0-node stubs.

---

## 3. L2 Web Pack (`env-web.fxkm`) Coverage Audit

From `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq\models\env-web.report.json` (built 2026-12-24, digest `3aed55f6…`, 508 KB):
- **Total:** 780 facts (76 static + 704 Mind2Web), 95 lexicon entries (36 static + 59 Mind2Web), 148 rules (109 factRules = 51 static + 58 Mind2Web ILP; 35 transitionRules = all static; 4 methodRules = all static).
- **Mind2Web source bias (`env-web.report.json:24-45`):** 1,009 tasks across 73 sites in **only 3 domains**; actions are 6,513 `click`, 936 `type`, 326 `select`, and **0 `hover`, 0 `scroll`, 0 `read_list`/`read`, 0 `next_page`**. `mind2web-miner.ts:103` also puts `"scores"`, `"stats"`, `"community"`, `"new"` in `NOISE_UI_TOKENS`.

### 3.1 What exists today vs. what general web-domain knowledge is missing

| Capability | Present Today (`domain/src/connections/web/`) | Missing General, Site-Agnostic Knowledge |
| --- | --- | --- |
| **Navigation & drill-down** | `lexicon.ts:227-239`: `home_link`, `view_details` (`view details`, `see details`, `learn more`, `view item`, `open details`, `read more`). `transition-rules.ts:422-437`: `web.trans.open-matching-target` (**gated to `achieve_facts`!**). | No `nav_section`/`category_tab`/`breadcrumb`/`newest`/`top`/`show` navigation concepts; `open-matching-target` is blocked during `extract_data` goals; no drill-down (`open_item -> read -> back`) method rule; no `scroll` transition rules at all. |
| **Search** | `lexicon.ts:144-169`: `search_submit`, `search_results`. `transition-rules.ts:138-174`: `web.trans.type-search-query` (requires `kind === "field[search]"`), `web.trans.click-search-submit`. | `roles.ts:154-164` only tags `field[search]` for `type=search`, `role=searchbox`, `name ∈ {q, search, search_query, query}`, or `placeholder`/`aria-label` starting with `search`. Misses `"Find a repository…"`, `"Filter…"`, `"Type to search"`, `name="keyword(s)"|"term"|"s"|"query"`. No fallback rule for non-`<form>` search + click submit button. |
| **Sort** | `lexicon.ts:201-205`: `sort_control`. `transition-rules.ts:175-194`: `web.trans.select-sort-option` (requires `kind === "select"`). | No rules for ARIA combobox/menu sort (`click` trigger -> `click` `option`/`menuitem`), tab/link-based sort controls (e.g. `?tab=Votes`, `"Newest"`, `"Top"`, `"Most stars"`, `"Best match"`, `"Recently updated"`), or ascending/descending column header sort buttons. |
| **Filter** | `lexicon.ts:171-200`: `filtered_results`, `apply_filter`, `clear_filters`. `transition-rules.ts:195-272`: select/checkbox/apply-button rules. | No rules for clickable pill/chip/tag/facet links, numeric min/max range filter inputs, or client-side predicate filtering concepts over extracted rows. |
| **Pagination** | `lexicon.ts:212-224`: `next_page_control` (`next page`, `next`, `older`, `load more`, `show more`, `more results`, `see more`), `prev_page_control`. `transition-rules.ts:292-319`: `web.trans.next-page-action`, `web.trans.click-next-page-link` (both gated to `extract_data`). | Static `lexicon.ts` is missing bare `"more"`, `"page 2"` / `"next page"`, `"older posts"`, `"show more results"`, `"view more"`, `"see more results"`, `"load older"`, arrow-only glyphs (`»`, `›`, `→`). Note `mind2web-miner.ts:62` matches `"more"`, `"view more"`, `"next month"`, but doesn't populate static lexicon. No `read_list -> next_page` sequencing method rule. |
| **Tables** | `facts.ts:74-80`: `is_a(li|tr|article|item, record_item)`, `is_a(td|th, table_cell)`. | Zero table rules: no header-to-cell mapping semantics, no multi-row stride pairing concept, no `rowspan`/`colspan` semantics, no sortable-column-header concept, no wiki infobox/key-value (`<dl>`/`dt`/`dd` or 2-col `th`/`td`) concept. |
| **Cards & multi-column extraction** | `facts.ts` + `fact-rules.ts:390-412` only model e-commerce `container_price` and `container_rating` (`maxPrice`, `minRating`). `method-rules.ts:27-37`: `extract-list-records`. | Zero general metadata lexicon/concepts for: score/points/votes/upvotes/stars/forks/watchers, comments/replies/answers, views/downloads/installs, author/byline/user/creator/owner, date/published/submitted/updated/released/duration/length, version/tag/edition/language/difficulty/license/status, ID/DOI/ISBN, domain/source/link. Zero numeric-abbreviation semantics (`12.4k`, `1.2M`, `3B`). Zero `read_list` -> `read` multi-field extraction method rules. |
| **Overlays / safety / forms / SPA loading** | Strong coverage (`cookie_banner`, `cookie_reject`, `dismiss_overlay`, `toast_notice`, `loading_indicator`, `auth_gate`, `confirm_order`/`delete_permanent`/`publish_content` lasting safety, validation recovery). | `loading_indicator` misses skeleton/placeholder ARIA markers (`aria-busy="true"` works in capture, not as a `kind` rule when text is present). `role="status"`/`"alert"`/`"progressbar"` facts in `facts.ts:116-122` can never match nodes that also have text because `roles.ts`/`shown.ts:86` drops `kind`. |

---

## 4. Ranked, Site-Agnostic Upgrade Blueprint (Partitioned by File)

Zero site-specific selectors, CSS classes, URLs, or domain hacks. Ordered by highest real-world benchmark impact per change:

### P0 — Unlock accurate structured data & tables for Core and `read_list`

1. **`domain/src/environment/attributes/shown.ts`** (coordinate with Core contracts if new attrs added)
   - Add optional shown attributes: `rowIndex`, `colIndex`, `rowspan`, `colspan`, `datetime` (for `<time>`), `dataKind`/`semanticTag` (optional), and allow `link` full display or longer limit (or query-preserving truncation).
2. **`apps/extension/src/content/environment-view/lists.ts`**
   - Replace strict `collectTableColumns` (`:750-767`) with a `<thead>`-first, multi-row-aware, **`colspan`/`rowspan` grid-matrix** builder that tolerates mixed `th`/`td` header cells (e.g. empty corner cell) and emits `{ header, colIndex, rowIndex, rowspan, colspan }`.
   - Reuse `../extraction/table-stride` (`detectTableRowStride` + `companionRowAt`) inside `analyzeLists` so multi-row table strides (e.g. primary row + subtext companion row, skipping spacer rows) are grouped into a single logical record wrapper instead of flat unrelated sibling `<tr>`s.
   - Fix `hasContentLinkOrMedia` (`:619-627`) to use `cache.childrenOf(element)` and avoid rebuilding `ancestorCustomTagSet` (`:448`) per element (cache per capture).
3. **`apps/extension/src/content/extraction/infer-fields.ts` & `apps/extension/src/content/extraction/field/reader.ts`**
   - Share the same `colspan`/`rowspan` table grid matrix helper (placed in `content/extraction/table-grid/` per code-structure rules) so `columnSources` (`infer-fields.ts:404-419`) and `readColumn` (`field/reader.ts:127-140`) map every cell to its true visual header even under Wikipedia/wiki `rowspan` and `colspan`.
4. **`apps/extension/src/content/environment-view/capture.ts` & `roles.ts` & `shown.ts` & `snapshot-attributes.ts`**
   - Preserve semantic structural containers (`table`, `thead`, `tbody`, `nav`, `main`, `header`, `footer`, `aside`, `section`, `form`, `ul`, `ol`, `dl`) in `capture.ts:152-155` when they contain emitted descendants (or collapse only redundant `<div>`/`<span>` wrappers), so Core retains container/region hierarchy without blowing up node count.
   - Preserve ARIA/semantic `kind` (`roles.ts` / `shown.ts:86`): emit `role` as `kind` for `status`, `alert`, `progressbar`, `combobox` (distinct `"combobox"`, not `"field"`!), `listbox`, `tablist`, `navigation`, `main`, `table`, `row`, `columnheader`, `rowheader`, `time` even when direct text is present; add `"time"` `datetime` to shown attributes.
   - Broaden `SEARCH_TEXT_CUE` / `SEARCH_FIELD_NAMES` (`roles.ts:11-12, 154-164`, `snapshot-attributes.ts:276-294`) with general, site-agnostic cues (`find`, `query`, `keyword`, `keywords`, `term`, `s`, `aria-label`/`placeholder` matching `/^\s*(?:search|find)\b/iu`).
   - Mirror all `roles.ts`/`shown.ts` changes in `snapshot-attributes.ts`.

### P1 — Fix SPA settle, view pushing, custom dropdowns, and pagination

5. **`apps/extension/src/content/environment-view/address.ts`**
   - Preserve full URL query/hash for pagination and search links (raise `LINK_DISPLAY_SPAN` or only drop clearly oversized tracking tokens rather than blanking all query params past 120 chars).
6. **`apps/extension/src/content/environment-view/identity-readers.ts`**
   - Cache duplicate-`id` counts once per capture in a `Map<string, number>` instead of calling `doc.querySelectorAll('[id="..."]')` on every ancestor inside `xpathForElement` (`:436-438`). Eliminates quadratic DOM scans on huge wiki pages (OSRS Wiki, Wikipedia) that threaten `FRAME_SNAPSHOT_WAIT_MS = 10_000`.
7. **`apps/extension/src/content/extraction/detect-pagination.ts` & `apps/extension/src/content/actions/extract/inferred-list.ts`**
   - Read `title` alongside `aria-label` and visible text (`:329, 341, 490`).
   - Recognize general `"page <N>"` forward-link labels (when `N === currentPage + 1` or when no lower-numbered link precedes it, e.g. `"Page 2 >>"` / `"Page 2 »"`).
   - Raise or remove the rigid 6-level cap (`MAX_ANCESTOR_LEVELS = 6`, bounded instead by semantic boundary `<main>`/`<body>`/`<aside>`/`<article>`).
   - Call `pageDrawnControls` in `analyzeListPagination` (`:242-279`) so `environment-view` matches `detectPagination`.
   - Extend `paginationWayForControl` (`inferred-list.ts:207-213`) to recognize `"show more"`, `"more results"`, `"see more"`, `"load older"`.
8. **`apps/extension/src/background/connection/active-page.ts`**
   - Do **not** permanently clear `settledViewWatches` at line 471 when `tabComplete` arrives with an unsettled view (`!view.settled && !isQuietPaintedViewCandidate(view)`); schedule a bounded follow-up poll using a retry budget rather than a single `followUpUsed` boolean.
   - Tighten `isQuietPaintedViewCandidate` (`:560-570`) so views with only header/nav chrome or active network work reported by `page-world/page-work` are not promoted prematurely.
   - Add lightweight MutationObserver/URL-independent change signal (or periodic digest check on active automation tab when `onUnsettledView` isn't armed) so async same-URL SPA updates push fresh `web-automation.view`.
9. **`apps/extension/src/content/actions/execute.ts` & `transition-settle.ts` & `runtime/navigation/settle-view.ts`**
   - Include `"select"`, `"check"`, `"scroll"`, and `"next_page"` in `tracksNavigationTransition` (`execute.ts:213-220`).
   - In `transition-settle.ts:68-73`, wait for one additional settle window when a click/type/select triggers async mutations inside the first quiet check (instead of returning `settled: true` immediately when `isPageWorkBusy` is false at frame 2).
   - In `settle-view.ts:56-62`, measure content nodes *inside `<main>` / `[role="main"]` / non-nav regions* (when present) rather than counting global header/nav links toward the 3-node / 80-char hydration threshold.
10. **`apps/extension/src/content/actions/type.ts` & `action-runtime/keyboard/implicit-submission.ts` & `keyboard/press-key.ts`**
    - Replace the hardcoded 50 ms wait in `type.ts:113` with a short mutation/frame-aware settle before value read-back.
    - Fix `press-key.ts:95`: when `Enter` was requested specifically to submit (`type` with `submit: true`) and `implicit-submission.ts` returns `"no-default-button"` or `"not-a-form-field"` with no keydown cancellation and no DOM/navigation/network response, report `held: false` / honest failure so Core knows to click the search button or diagnose.
11. **`apps/extension/src/content/actions/select.ts` & `domain/src/environment/check/select.ts`**
    - Support custom ARIA combobox/listbox selection (open `role="combobox"`/`aria-haspopup="listbox"` trigger -> wait for `[role="listbox"] [role="option"]` -> click matching option), or explicitly expose `role="combobox"` as `"combobox"` with a documented click-open + click-option path and populate `options` when the associated `aria-controls` listbox is present in the DOM.
12. **`apps/extension/src/content/actions/scroll.ts`**
    - After `scrollByDirection` (`:171-196`), wait briefly for `MutationObserver` growth / busy-region settle when scrolling down on infinite/lazy-load pages (or expose `until_stable` in `webEnvironmentActions.scroll` parameters).

### P2 — Expand `env-web.fxkm` for general web navigation, sorting, extraction, and metadata

13. **`domain/src/connections/web/lexicon.ts`**
    - Expand `next_page_control` with `"more"`, `"page 2"`, `"next results"`, `"older posts"`, `"show more results"`, `"see more results"`, `"view more"`, `"load older"`.
    - Add general metadata/column concepts: `score_metric` (`points`, `votes`, `upvotes`, `score`, `stars`, `karma`), `comment_count` (`comments`, `replies`, `answers`), `view_count` (`views`, `downloads`, `installs`), `author_meta` (`by`, `author`, `posted by`, `submitted by`, `owner`), `date_meta` (`submitted`, `published`, `released`, `updated`, `created`, `ago`), `version_meta` (`version`, `release`, `edition`), `tag_meta` (`tags`, `language`, `category`, `difficulty`, `license`, `status`), `duration_meta` (`duration`, `length`, `time`), `sort_option` (`newest`, `oldest`, `latest`, `top`, `most stars`, `most votes`, `best match`, `relevance`, `recently updated`, `downloads`, `submitted date`).
    - Add general navigation/listing concepts: `nav_category` (`show`, `new`, `newest`, `top`, `best`, `ask`, `active`, `popular`, `trending`, `list`, `index`, `docs`, `reference`), `result_card_meta`.
14. **`domain/src/connections/web/facts.ts`**
    - Add taxonomy facts for `combobox`, `navigation`, `main`, `table`, `row`, `columnheader`, `rowheader`, `time`, `status`, `alert`, `progressbar` aligned with the `roles.ts` fixes above.
    - Add general `metric_unit_multiplier` facts (`k` -> `1000`, `m` -> `1000000`, `b` -> `1000000000`) and `table_structure` / `card_metadata` facts so Core can reason about abbreviated numbers and structured tables without site hacks.
15. **`domain/src/connections/web/rules/fact-rules.ts` & `transition-rules.ts` & `method-rules.ts`**
    - Remove the `active_goal_kind("achieve_facts")` restriction on `web.trans.open-matching-target` (or add a read-only sibling for `extract_data` navigation/drill-down).
    - Add `TransitionRule`s for: (a) clicking sort links/tabs (`sort_option`) and opening ARIA `combobox` sort menus, (b) `scroll` down on lazy-loaded lists, (c) clicking search submit button fallback when `type` with `submit` sees no navigation/change, (d) clicking `nav_category` links when matched by an input binding.
    - Add `MethodRule`s for: `navigate -> search -> sort -> extract`, `extract_page -> next_page -> repeat`, and `open_item -> read -> back` drill-down.
16. **`domain/src/connections/mind2web-miner.ts` & `train-web-l2-cli.ts`**
    - Remove general aggregation/extraction words (`"scores"`, `"stats"`, `"new"`, `"community"`) from `NOISE_UI_TOKENS` (`:103`) when paired with structured navigation contexts, and add a warning/coverage check noting Mind2Web only covers 3 consumer domains and 0 scroll/extract/hover actions so future permissive datasets (e.g. wiki/dev/doc traces) can augment L2 without overwriting static rules.
17. **Note on `domain/src/environment/actions.ts` / `check/next-page.ts`**
    - Keep `next_page` `"ended"` semantics aligned between extension (`actions/next-page.ts:66-76, 154-156` returning failed `REFUSED_BY_PAGE`) and Core so reaching the last page on HN/arXiv/PyPI/Lobsters ends pagination cleanly rather than reading as a refusal error.

---

## Commands Run and Observed Results

- `Get-ChildItem` listing across `apps/extension/src/content/environment-view`, `domain/src/environment`, `domain/src/connections` -> enumerated all target source and test files (exit 0).
- `Select-String` across `apps/extension/src` for `web-automation.view`, `captureEnvironmentView`, `noteUnsettledView`, `sendBrowserState`, `FRAME_SNAPSHOT_WAIT_MS`, `PAGE_QUIET_WINDOW_MS`, `ADDRESS_SETTLE_DEADLINE_MS` -> confirmed all IPC, polling, and timeout sites (exit 0).
- `Get-ChildItem` on `.fluxiq/models` -> confirmed `env-web.fxkm` (508,384 bytes) and `env-web.report.json` (8,845 bytes) built 2026-12-24.
- Full `read_file` inspection of all 16 source files in `environment-view/`, `rendered-elements.ts`, `sensitive-text.ts`, `domain/src/environment/{web-environment,actions,identity,attributes/*,check/{next-page,select}}.ts`, `domain/src/connections/{core-bridge,mind2web-miner,mind2web-trainer,observability-gate,train-web-l2-cli,web/{facts,lexicon,pack,rules/*}}.ts`, `env-web.report.json`, `background/connection/{active-page,environment-view/*,server-command-channel}.ts`, `runtime/{action-runner,navigation/settle-view}.ts`, `content/actions/{execute,click,type,select,next-page,scroll,keypress,wait-for-text,transition-settle,extract/{list,scalar,inferred-list}}.ts`, `content/action-runtime/{execute-action,set-element-value,extract,click-gesture,in-place-effect,wait-conditions,waits,keyboard/{press-key,implicit-submission}}.ts`, and `content/extraction/{table-stride/stride,detect-pagination,infer-list,infer-fields,field/reader,field-budget/kept-sources,cell-run/grid-cells,list-reader}.ts`.

## Not Verified

- No live Chrome run was executed against the 12 benchmark websites in this read-only audit; latency numbers on Wikipedia/OSRS Wiki (for `xpathForElement` and `analyzeLists`) and actual DOM markup quirks on current live pages are inferred from code inspection, not measured at runtime.
- Core-side `packages/fluxiq` runtime handling of `web-automation.view`, `EnvironmentNode`, `select`, `next_page`, `table_cell`, and `read_list` outputs was intentionally not read (out of scope per brief).
- `WEB_AUTOMATION_EXTRACT_MAX_PAGES` numeric constant value (imported from `@fluxiq-web-extension/domain/client`) was not read.
- `content/extraction/page-advance/` internals (how `next_page` clicks and verifies movement across cross-document navigations) and `page-world/page-work/` tracker internals were not read in full.
- `content/environment-view/tests/` and `domain/src/connections/tests/` were not executed (read-only audit, no edits).

## Open Questions / Contradictions Found

1. **Table header/span & multi-row stride contract with Core:** Adding `rowIndex`, `colIndex`, `rowspan`, `colspan`, `datetime`, or a logical stride wrapper node changes `webEnvironmentAttributes` (`domain/src/environment/attributes/shown.ts`) and requires confirming how Core's `EnvironmentView` formatter and symbolic rule engine consume those attributes.
2. **`next_page` `"ended"` status mismatch:** `actions/next-page.ts:66-76, 154-156` intentionally converts `ended` into `failed` with `REFUSED_BY_PAGE` for `web-automation.next_page` (comment says "so Core reports cleanly immediately instead of waiting on `environmentActEffect` and retrying `no_effect`"), whereas `web.dom.next_page` returns `status: "succeeded"` with `route: "ended"`. Confirm with Core whether `REFUSED_BY_PAGE` vs a dedicated `"ended"` outcome is intended for `extract_data` pagination loops.
3. **`combobox` kind vs `showToModel`:** `WEB_MATCHED_ATTRIBUTES` keeps `role` hidden (`showToModel: false`), so `roles.ts:27` mapping `role="combobox"` to `kind: "field"` hides from both the model and L2 rules that the control is a dropdown/combobox rather than a text input.
4. **Mind2Web vs `env-web.fxkm`:** `env-web.report.json` shows Mind2Web accepted 58 ILP rules (all `FactRule`s over `kind` + `phrase_concept`), leaving all 35 `TransitionRule`s and 4 `MethodRule`s purely hand-authored static rules with strong e-commerce bias.
5. **No `parentId` on `EnvironmentNode`:** The extension uses nested `children` trees rather than `parentId` strings; Core must derive `child_of` from that tree, which breaks for stripped landmarks (`<table>`, `<nav>`, `<main>`, `<form>`) and HN sibling `<tr>` pairs unless `capture.ts` and `lists.ts` keep/group them.
