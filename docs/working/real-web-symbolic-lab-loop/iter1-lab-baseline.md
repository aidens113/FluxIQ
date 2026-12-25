# Iteration 1 Live Baseline: Real-Website Symbolic Chrome Lab

Date: 2026-12-25
Repos:
- Web Extension: `D:\FluxIQWebExtension-Connections-Experimental`
- Core: `D:\FluxIQ_Connections_Experimental`

Harnesses created:
- `D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\real-web-tasks.mjs` (12 read-only plain-English tasks, zero `GoalSpec` cheats)
- `D:\FluxIQWebExtension-Connections-Experimental\scripts\connections\real-web-lab.mjs` (real Chrome extension via `chrome.tabs.sendMessage` + live `createFluxNodeService` + live `createFluxNodeSymbolicHost` + persistent L3 `compiled-flows.json`)

## Executive Summary

- **Achieved (Attempt 1):** **0 / 12** (0% live pass rate)
- **Offline verification:** **0 / 12** (never reached; all tasks halted before goal completion)
- **Attempt 2 saved Flow replay:** **0 / 12** (skipped; `compiled-flows.json` has `0` entries)
- **Extracted rows:** **0** across all 12 sites
- **LLM calls:** **0** (hard-enforced via throwing `llmProviderResolver` and `teacherOnGap: "off"`)
- **CAPTCHA / anti-bot blocked:** **1 / 12** (`so-typescript-votes`, HTTP 403 `cf_challenge_platform(status=403)` — skipped cleanly with zero bypass attempts)
- **Goal compilation:** **10 / 11 non-blocked** returned `ok: true`, **1 / 11** failed (`lobsters-newest-2pages`, `ambiguous`), **but 0 / 10 compiled accurately** (misclassified intents, hardcoded columns, `points`/`comments`/`questPoints` parsed as `price`, `first 2 pages` parsed as `limit: 2`, stop-words dumped into `label contains ...`).
- **Symbolic step latency (standard 10-site run, 9 sites entering `decideStep`):** `p50 = 2,648.02 ms`, `p95 = 12,948.66 ms`. On dense real pages: `osrs-wiki-quests` (`2,301` nodes) took **`151,748.29 ms` (2m 32s)** for a single `decide#1` call; `mdn-array-drilldown` (`5,426` nodes) hung inside synchronous `decide#1` past **300,000 ms** and was cancelled.

## Environment & Runtime Configuration

- **Extension loaded:** `FluxIQ v0.1.0` (`ecidpefcjpcmphmlpmbaiigpnmjafhcd`) from `apps/extension/dist/chrome` (no `--host-resolver-rules`, no synthetic HTML fixtures)
- **FXKM layers mounted:**
  - L1 `global-model.fxkm`: `36,234,176` bytes, `229,102` facts, `141,397` lexicon, `85` rules, `181,004` symbols (`digest=0972d0b21ca0...`)
  - L2 `env-web.fxkm`: `508,384` bytes on disk, `digest=b05d0c07b0cf...` (note: `modelDb.getStats()` erroneously reports `0` for `factCount`/`lexiconCount`/`ruleCount`/`symbolCount`/`fileSizeBytes` — see Bucket 8)
- **L3 flow store:** `.fluxiq/real-web-lab/compiled-flows.json` (persistent JSON store; `0` entries after baseline)
- **FluxNode config:** `reasoner: "symbolic"`, `offlineEngine: true`, `recordings: true`, `teacherOnGap: "off"`, `scope: { acts: ["read"] }` (normalized by `fluxNodeScopeSchema` to `acts: []`), `taskTimeoutMs: 45000`
- **Artifacts:** `.fluxiq/real-web-lab/iter1-part1.json` (10 sites), `.fluxiq/real-web-lab/iter1-osrs.json` (`osrs-wiki-quests`), standalone MDN probe (`5,426` nodes, `1,918.6 ms` capture)

> Note on `EnvironmentView` attributes in sample output: `captureEnvironmentView` populates matching-only attributes (`selector`, `xpath`, `href`, etc.) marked `showToModel: false` in `webEnvironment`; `fxkm-runtime-session.ts` strips them via `isAttrAllowedOnWire` before encoding bytes to Rust.

## Per-Task Results (All 12 Real Public Websites)

| # | Task ID | HTTP | Status / Stage | Nodes (Act / Lists / Next) | Cap ms | `goalCompile` (ms) | Actions Dispatched | Rows / Cols | `decideStep` p50 / p95 ms | Offline / Replay | Exact Failure / Root Cause |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `hn-show-2pages` | 200 | `failed` / `symbolic_run_failed` | 441 (199 / 2 / 2) | 115.0 | `ok` `extract_data` `english.extract_records` (73.6) | 0 | 0 / `[]` | 4,374.6 / 4,374.6 | not run / skipped | `rust_fxkm` chose `read_list` (`web.trans.read-list-extract`), crashed with `target_ref_unresolved: Target node "nf6qvdbqw" has no resolvable environment ref.` Also compiled `points>=20`, `comments>=5` as `price>=20`, `price>=5`; `first 2 pages` as `limit: 2`; ignored columns. |
| 2 | `hn-top-stories` | 200 | `failed` / `symbolic_run_failed` | 441 (199 / 2 / 2) | 106.0 | `ok` `extract_data` `english.extract_records` (35.5) | 0 | 0 / `[]` | 4,384.5 / 4,384.5 | not run / skipped | `rust_fxkm` chose `read_list` (`web.trans.read-list-extract`), crashed with `target_ref_unresolved: Target node "nf6qvdbqw" has no resolvable environment ref.` Hardcoded fields `["id","label","status","category"]`. |
| 3 | `wiki-apollo-missions` | 200 | `failed` / `action_dispatch` | 513 (304 / 7 / 0) | 214.6 | `ok` `achieve_facts` `english.purchase_item` (29.7) | 1 (`read`, no ref, `ok=false`, 4084.5ms) | 0 / `[]` | 12,948.7 / 12,948.7 | not run / skipped | `goalCompile` misclassified as `purchase_item` (`lastingIntent: true`) + dumped 19 words (`wikipedia`, `as`, `columns`, `excluding`, ...) into `label contains`. `rust_fxkm` hit `knowledge_gap`; fallback `safe_probe` emitted `read` with `{}` -> extension failed `the command carried no node ref` after 5 retries (3750ms). |
| 4 | `osrs-wiki-quests` | 200 | `failed` / `symbolic_run_failed` (event loop stalled past 45s) | 2,301 (946 / 4 / 0) | 654.1 | `ok` `extract_data` `english.extract_records` (75.0) | 0 | 0 / `[]` | 151,748.3 / 151,748.3 | not run / skipped | Single `decide#1` blocked Node synchronously for `151.75s` and returned `knowledge_gap` (exceeded 45s timeout; `abortController` fired at 55s before terminal result persisted -> `attempt1.status="unknown"`). Also parsed `worth at least 1 quest point` as `price >= 1`. |
| 5 | `arxiv-agents-2pages` | 200 | `failed` / `action_dispatch` | 324 (261 / 1 / 0) | 104.2 | `ok` `achieve_facts` `english.purchase_item` (48.3) | 2 (`click` `"Dismiss announcement"` `ok=true` 219.8ms; `click` `"Skip to main content"` `ok=false` 12079.4ms) | 0 / `[]` | 4,876.7 / 6,724.9 | not run / skipped | Misclassified as `purchase_item` + 24 garbage `label contains` constraints. False-positive `covering` (`2 layers covering 2 controls: layer "Condensed Matter" (1), layer "Physics" (1)`) triggered `web.trans.dismiss-modal-close`, which clicked off-screen `Skip to main content` (`ds-skip-link`) -> `web.target.not_shown` after **109 retry attempts** in 12s. |
| 6 | `github-search-playwright` | 200 | `failed` / `action_dispatch` | 387 (159 / 24 / 3) | 368.5 | `ok` `extract_data` `english.extract_records` (37.3) | 1 (`read`, no ref, `ok=false`, 4160.6ms) | 0 / `[]` | 2,648.0 / 2,648.0 | not run / skipped | False-positive `covering: "1 layer covering 1 control: layer (1)"` blocked `web.trans.read-list-extract` via `NOT_BLOCKED_BY_OVERLAY` despite 24 detected lists. `rust_fxkm` returned `knowledge_gap`; fallback `safe_probe` emitted `read` with `{}` -> `the command carried no node ref` after 5 retries. |
| 7 | `pypi-search-2pages` | 200 | `failed` / `action_dispatch` | 126 (61 / 1 / 0) | 78.7 | `ok` `achieve_facts` `english.publish_content` (46.7) | 2 (`click` `"Dismiss for 7 days"` `ok=true` 174.2ms; `read`, no ref, `ok=false`, 3844.0ms) | 0 / `[]` | 195.9 / 536.3 | not run / skipped | WordNet synset `extract__02243880_v->purchase_item` + `"release"` -> `frame:publish_content(content)` (`lastingIntent: true`). Clicked `"Dismiss for 7 days"` cleanly, then hit `knowledge_gap` -> fallback `safe_probe` emitted `read` with `{}` -> `the command carried no node ref`. |
| 8 | `crates-io-async` | 200 | `failed` / `symbolic_run_failed` | 385 (100 / 7 / 0) | 115.7 | `ok` `extract_data` `english.extract_records` (26.5) | 0 | 0 / `[]` | 1,658.5 / 1,658.5 | not run / skipped | Clean initial view context; `rust_fxkm` chose `read_list` (`web.trans.read-list-extract`), crashed immediately on `target_ref_unresolved: Target node "n3ilbqoac" has no resolvable environment ref.` |
| 9 | `mdn-array-drilldown` | 200 | `killed (>300s)` / `decide_step_timeout` | 5,426 (1,294 / 8 / 0) | 1,918.6 | `ok` `extract_data` `english.extract_records` (62.3) | 0 | 0 / `[]` | `>300,000` (killed) | not run / skipped | Standalone probe measured `5,426` nodes (`1,918.6 ms` capture), `challenge: null`. Synchronous `decide#1` hung past 300s (consistent with ~O(N^2.15) scaling from OSRS). `goalCompile` emitted `fields: ["id","label","status","category"]` and `select.limit: 5`. (Earlier concurrent launch also hit Chromium `Page crashed`.) |
| 10 | `so-typescript-votes` | 403 | `captcha_blocked` / `captcha_blocked` | — | — | `not_started` | 0 | 0 / `[]` | — | not run / skipped | `lab.antiBotProbe` detected `cf_challenge_platform(status=403)` (`extension.pageChallenge` returned `null`). Skipped cleanly with zero bypass attempts. |
| 11 | `openlibrary-search` | 200 | `failed` / `action_dispatch` | 182 (81 / 4 / 0) | 104.3 | `ok` `extract_data` `english.extract_records` (33.4) | 1 (`click` `"Skip to main content"` `ok=false`, 12094.5ms) | 0 / `[]` | 781.1 / 781.1 | not run / skipped | `settled=false` due to 13 false-positive spinners (`spinner "Trending"`, `spinner "See all"`, ...), plus false-positive `covering: "1 layer covering 1 control: layer \"Browse the stacks\" (1)"`. `dismiss-modal-close` clicked off-screen `Skip to main content` (`skip-link`) -> `web.target.not_shown` after **109 retry attempts** in 12s. |
| 12 | `lobsters-newest-2pages` | 200 | `failed` / `goal_compile` | 372 (221 / 1 / 2) | 127.0 | `failed` (`ambiguous`) (48.6) | 0 | 0 / `[]` | — | not run / skipped | `symbolic_goal_compile_failed (ambiguous): Recognized intent(s) [navigate_section] but instruction lacked sufficient target or constraint specificity.` |

### Note on `env-web` List Labels & Off-Screen Skip Links Observed in `sampleNodes`

- **Synthetic xpath-derived list labels:** `hn-show-2pages` emitted `"hnmaintbody1tr1td1table1tbody1 table1tbody1 table1 tbody1"`, `osrs-wiki-quests` emitted `"mwcontenttextdiv1table4tbody1 table4tbody1 table4 tbody1"`, `github-search-playwright` emitted `"div1div2reactpartial3div1 reactpartial3div1 reactpartial3 div1"`.
- **Duplicate/wrong list labels:** `wiki-apollo-missions` labeled multiple unrelated lists `"Welcome to Wikipedia"`; `github-search-playwright` detected `24` lists on one search results page.
- **Off-screen skip links emitted as visible clickable controls:** `arxiv-agents-2pages` (`0:1`, `ds-skip-link`), `openlibrary-search` (`0:1`, `skip-link`), and `pypi-search-2pages` (`0:1`, `skip-to-content`) were emitted with `actions: ["click"]` and no `hidden: true`, then rejected by `click`'s actionability gate as `hidden: no part of the element is inside the viewport, even after scrolling`.

## Ranked Root-Cause Failure Buckets (Core vs Web Extension)

### 1. [CORE — P0] Plain-English Goal Compiler (`goal-compiler/`) Misclassifies Intents, Drops Columns, Corrupts Constraints & Leaks WordNet Noise
- **Impact:** **11 / 11 non-blocked tasks (100%)** produced broken or rejected `GoalSpec`s (`1` hard fail, `10` silently wrong goals that drove the planner down the wrong path or into `lastingIntent: true`).
- **Exact root causes observed:**
  - `packages/fluxiq/src/runtime/connections/goal-compiler/constraint-parser.ts`:
    - `PRICE_GTE_RE` matches bare `"at least <N>"` regardless of unit (`"at least 20 points"`, `"at least 5 comments"`, `"worth at least 1 quest point"`) and emits `{ field: "price", operator: "gte", value: N }`.
    - `LIMIT_RE` matches `"first 2 pages"` as `select.limit: 2` (2 records, not 2 pages!).
    - `EXPLICIT_FIELDS_RE` misses `"with columns title, points, comments, and url"`, falling back to hardcoded `DEFAULT_EXTRACTION_FIELDS = ["id", "label", "status", "category"]`.
  - `packages/fluxiq/src/runtime/connections/goal-compiler/intent-patterns.ts` & L1 WordNet grounding:
    - `"order"` in `"chronological order"` triggered `purchase_item` (`wiki-apollo-missions`, `lastingIntent: true`).
    - `"release"` in `"release date"` + WordNet synset `extract__02243880_v -> purchase_item` triggered `publish_content` (`pypi-search-2pages`, `lastingIntent: true`).
    - Stop-words/metadata in `global-model.fxkm` (`country_ad`, `country_to`, `AUD`, `drumhead__01637923_s`, `hatchway`, `roll_up__02309962_v`) pollute grounding traces on every instruction.
  - `packages/fluxiq/src/runtime/connections/goal-compiler/parse-english-goal.ts`:
    - `extractDescriptorConstraints` dumps unparsed English prose words (`wikipedia`, `as`, `columns`, `excluding`, `case-insensitive`, `deduplicated`, `whose`, `go`, `through`) into `label contains ...` constraints (19 constraints on Wikipedia, 24 on arXiv).
  - `lobsters-newest-2pages`: rejected as `ambiguous` (`[navigate_section]`) even though the instruction clearly asks to open `Newest`, paginate 2 pages, filter `score >= 5`, and extract 6 named columns.

### 2. [CORE — P0] Rust `FxkmRuntimeSession` `decide_full_ir` Scales Superlinearly (~O(N^2.15)), Blocking Event Loop for Seconds to Minutes
- **Impact:** **100% of tasks entering `decideStep`** missed sub-1ms target by 200x–150,000x; **2 / 12** (`osrs-wiki-quests`, `mdn-array-drilldown`) stalled past the 45s task timeout (151.7s and >300s).
- **Measured scaling curve (`decide#1` wall time vs `EnvironmentView` node count):**
  - `126` nodes (`pypi`): `536.3 ms` (step 2: `195.9 ms`)
  - `182` nodes (`openlibrary`): `781.1 ms`
  - `324` nodes (`arxiv`): `6,724.9 ms` (step 2: `4,876.7 ms`)
  - `385` nodes (`crates.io`): `1,658.5 ms`
  - `387` nodes (`github`): `2,648.0 ms`
  - `441` nodes (`hn`): `4,374.6 ms` / `4,384.5 ms`
  - `513` nodes (`wiki`): `12,948.7 ms`
  - `2,301` nodes (`osrs`): **`151,748.3 ms`**
  - `5,426` nodes (`mdn`): **`>300,000 ms` (killed)**
- **Exact pointer:** `packages/fxkm/src/runtime/session.rs` line 761 (`decide_full_ir`) combined with L1 WordNet lexicon expansion (`141,397` entries) across hundreds/thousands of visible DOM nodes. Synchronous Rust execution also prevents Node's `setTimeout` abort timer from firing until `decide_full_ir` returns.

### 3. [CORE — P0] Duplicate-`idFrom` Off-by-One Node ID Divergence Causes `target_ref_unresolved`
- **Impact:** **3 / 12 tasks immediately killed** (`hn-show-2pages`, `hn-top-stories`, `crates-io-async`) on the **exact moment** `rust_fxkm` picked the right rule (`web.trans.read-list-extract`).
- **Exact root cause:** `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts` lines 266–281 (`mintCachedNodeId`):
  - When `occurrence > 0` (any two nodes share `idFrom` attributes on a real webpage), `mintCachedNodeId` allocates a fresh `const fallbackCounts = new Map<string, number>()` and calls `mintDeterministicNodeId(..., fallbackCounts, usedIds)`.
  - `mintDeterministicNodeId` (`runtime/connections/working-memory/node-id.ts`) therefore sees `occurrence === 0` and hashes with `collision:0` (`nf6qvdbqw`, `n3ilbqoac`), whereas `ingestEnvironmentView` shares one `baseCounts` map across the view and hashes with `collision:1`, `collision:2`, ...
  - Result: `currentMemory.resolveRef(chosen.targetNodeId)` in `adapter/driver.ts` line 418 returns `undefined` and terminates the run.

### 4. [WEB EXTENSION — P0] False-Positive Overlay/Spinner Detection Blocks `read_list` & Triggers Wrong Dismiss Actions
- **Impact:** **4 / 11 non-blocked tasks** (`github-search-playwright`, `arxiv-agents-2pages`, `openlibrary-search`, `pypi-search-2pages`).
- **Exact root causes observed:**
  - `apps/extension/src/content/environment-view/layers.ts` + `scanDocumentLayers`: flags ordinary layout overlaps/sticky headers/dropdown items as blocking `covering` layers (`layer "Condensed Matter" (1)`, `layer "Physics" (1)`, `layer "Browse the stacks" (1)`, `layer (1)`).
  - That sets `view_overlay_active`, which **both** blocks `web.trans.read-list-extract` via `NOT_BLOCKED_BY_OVERLAY` (silencing all **24 lists** on GitHub!) **and** triggers `web.trans.dismiss-modal-close`.
  - `openlibrary-search` also reported `settled: false` with **13 false-positive spinners** (`spinner "Jump to What's new..."`, `spinner "Trending"`, `spinner "See all"`, ...), blocking `NOT_LOADING` rules.

### 5. [WEB EXTENSION + L2 RULES — P1] Off-Screen Skip Links Exposed as Dismiss Targets + 109-Attempt Recovery Storm
- **Impact:** **2 / 12 tasks crashed** (`arxiv-agents-2pages`, `openlibrary-search`), burning 12s each.
- **Exact root causes observed:**
  - `domain/src/connections/web/rules/transition-rules.ts` line 91 (`web.trans.dismiss-modal-close`) checks `view_overlay_active` + `phrase_concept(ctrl, "dismiss_overlay", "neutral")` + `offers_action(ctrl, "click")`, without requiring `ctrl` to belong to an active overlay (`wayOut: true` / inside the blocking layer). `"Skip"` in `"Skip to main content"` matches `dismiss_overlay`.
  - `apps/extension/src/content/environment-view/capture.ts` emits off-screen visually-hidden skip links (`ds-skip-link`, `skip-link`, `skip-to-content`) as normal clickable controls without `hidden: true`.
  - When `click` rejects them with `web.target.not_shown`, `apps/extension/src/content/action-runtime/recovery/` loops **109 attempts** of `obstructed_target` until the 12s command timeout expires (because `recovery/budget.ts` allows retries inside elapsed budget without stopping on deterministic `obstructed_target` of an un-revealable off-screen link).

### 6. [CORE — P1] Knowledge-Gap `safe_probe` Dispatches `read` With No Target Node Ref
- **Impact:** **3 / 12 tasks failed at dispatch** (`wiki-apollo-missions`, `github-search-playwright`, `pypi-search-2pages`), burning ~4s each on 5 `target_absent` retries (`3750ms`).
- **Exact root cause:** `webEnvironment.actions.read` declares `offeredOn: "shown"` with `target` optional in Zod (`fields` alternative), so when `rust_fxkm` emits `knowledge_gap`, Core's `safe_probe` selects `action: "read"` with `targetNodeId: undefined` and `params: {}`. The extension's `resolveTarget` strictly refuses with `the command carried no node ref` after 5 recovery retries.

### 7. [WEB EXTENSION — P2] List Detection Noise, Missing Pagination Controls, and Synthetic XPath Labels
- **Impact:** Degrades rule selection and multi-page navigation on real pages even after Buckets 1–6 are fixed:
  - `github-search-playwright` detected `24` lists on one page; `wiki-apollo-missions` labeled multiple unrelated lists `"Welcome to Wikipedia"`; `hn-show-2pages`, `osrs-wiki-quests`, and `github-search-playwright` generated synthetic xpath labels (`mwcontenttextdiv1table4tbody1...`).
  - `nextPageControlCount === 0` on `arxiv-agents-2pages` (home), `pypi-search-2pages` (home), `crates-io-async` (home), `openlibrary-search` (home) is expected on search homepages, while `hn` (`2`), `github` (`3`), `lobsters` (`2`) detected pagination controls cleanly.
  - `captureEnvironmentView` took `1,918.6 ms` on `mdn-array-drilldown` (`5,426` nodes) and `654.1 ms` on `osrs-wiki-quests` (`2,301` nodes) — measurable capture cost on large docs.

### 8. [CORE — P2] `modelDb.getStats()` Reports Zeros for Mounted L2 `.fxkm` Pack
- **Impact:** Observability/diagnostics bug (functional impact unknown, needs verification that L2 rules are fully loaded vs partially indexed — note `web.trans.read-list-extract` and `web.trans.dismiss-modal-close` *did* fire, confirming rules were mounted).
- **Evidence:** `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq\models\env-web.fxkm` is **`508,384` bytes**, yet `openLayeredModelDatabase.getStats()` reported `factCount: 0, lexiconCount: 0, ruleCount: 0, symbolCount: 0, fileSizeBytes: 0` for `env-web`.

### 9. [EXTERNAL / ANTI-BOT — Non-defect] Stack Overflow Serves Cloudflare 403
- **Impact:** **1 / 12** (`so-typescript-votes`). HTTP 403 with `cdn-cgi/challenge-platform`. Cleanly caught by `lab.antiBotProbe` (`cf_challenge_platform(status=403)`), never bypassed, exclude from automated retries per plan rules.
- **Secondary note:** `extension.pageChallenge` returned `{ challenge: null }` because the 403 body exceeded `INTERSTITIAL_TEXT_LIMIT` or lacked visible captcha widget selectors; the lab's secondary status+script check caught it honestly.

## Recommended Iteration 2 Fix Priority (Parallelizable by File Ownership)

1. **Core `fxkm-runtime-session.ts` (Quick high-leverage win):** Fix `mintCachedNodeId` to share the real `baseCounts` map (eliminating `collision:0` vs `collision:1` divergence) — immediately unblocks `hn-show-2pages`, `hn-top-stories`, and `crates-io-async` to actually execute `read_list` on live websites!
2. **Core `packages/fxkm/src/runtime/session.rs` (`decide_full_ir`):** Profile and eliminate the ~O(N^2.15) blowup (node-by-node WordNet lookup + rule join explosion) so 500–5,500 node real pages decide in milliseconds instead of 4s–300s+.
3. **Core `runtime/connections/goal-compiler/`:** Fix unit-aware constraint parsing (`points`, `comments`, `questPoints`, `score` vs `price`; `first N pages` vs `limit: N`), `"with columns a, b, c, and d"` field extraction, stop-word/WordNet noise gating (`extract__02243880_v`, `"chronological order"`, `"release date"`), and stop dumping arbitrary prose words into `label contains`.
4. **Core `safe_probe`:** Never dispatch `read` with neither `targetNodeId` nor `fields`.
5. **Core `model-db` `getStats()`:** Fix zeroed L2 pack metadata reporting.
6. **Web Extension `environment-view/layers.ts` + `evidence/` + `capture.ts` + `recovery/`:** Fix false-positive `covering` layers and `spinner` detections, hide/mark off-screen skip links, stop 109-attempt `obstructed_target` recovery storms, and replace xpath-derived list labels with real table/heading/caption semantics.
7. **Web Extension `domain/src/connections/web/rules/transition-rules.ts`:** Constrain `web.trans.dismiss-modal-close` to controls actually belonging to the interrupting layer (`wayOut` / overlay descendant), never arbitrary page skip links.
