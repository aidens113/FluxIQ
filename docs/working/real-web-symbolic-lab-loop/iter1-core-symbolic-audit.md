# Iteration 1 — Core Symbolic Connections Engine Architectural Audit

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Scope:** Read-only architectural audit of Core's symbolic Connections Engine for messy real-world navigation, filtering, sorting, multi-column extraction, pagination, and drill-down. Zero source edits performed.
- **Primary paths inspected:**
  - `packages/contracts/src/connections/` (`goals/`, `observations/`, `rules/`)
  - `packages/fluxiq/src/runtime/connections/` (`goal-compiler/`, `planner/`, `working-memory/`, `grounding/`, `global-model/`, `adapter/`, `inference/`, `knowledge-gap/`, `chunking/`, `flow-compiler/`, `benchmarks/`)
  - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/` (`symbolic-run.ts`, `default-host.ts`, `goal-translator-adapter.ts`)
  - `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts`
  - `packages/fluxiq/src/programs/_shared/symbolic-host-bridge.ts`
  - `packages/fluxiq/src/runtime/environment-nodes/view/runs/` (`runs-of.ts`, `record-width.ts`, `sibling-likeness.ts`)
  - `packages/fluxiq/src/framework/environments/data/` (`answer.ts`, `read-answer.ts`, `read/data.ts`, `read/columns.ts`)
  - `scripts/structure-audit/config.mjs` (mechanical boundary constraints)

---

## Executive Summary

Core's symbolic Connections Engine already has a strong deterministic foundation (K3 truth, stratified forward chaining, declarative `field_projection`, secret/ref isolation, `repeatGuard`, offline verification, Rust FXKM session bridge, and a domain-neutral sibling repeat-width detector in `runtime/environment-nodes/view/runs/`). However, it was built and validated primarily against **single-screen/two-slice shopping, form, and triage benchmarks** (`shared-l2-pack.ts`, `paginated-directory.ts`).

When tested against real multi-clause navigation + structured extraction tasks, **four systemic architectural defects** cause immediate failure:

1. **Silent false-positive goal miscompilation bypasses the LLM translator.** On 3 of 4 audited real-world prompts (HN, arXiv, Wikipedia), `compilePlainEnglishGoal` returns `ok: true` with corrupted/dropped goals (e.g., turning `"at least 20 points"` into `price >= 20`, `"first 2 pages"` into `limit: 2`, and `"return every paper"` into `search_catalog`), preventing `default-host.ts:554` from ever calling `activeGoalTranslator`. Meanwhile `compileGoalWithGrammar` matches `\border\b` inside `"in page order"` and compiles HN Show HN as `grammar.purchase_item`!
2. **Working memory lacks positional, tabular, and repeating-record structure.** `ingestEnvironmentView` emits `O(k²)` unordered `sibling_of` facts with no `child_index`, `next_sibling`, header-to-column mapping, `colspan`/`rowspan` expansion, or repeating-tuple grouping — even though Core already ships `environmentViewRunsOf` in `runtime/environment-nodes/view/runs/runs-of.ts`.
3. **Value grounding drops almost all real-world social/catalog/temporal metrics.** Live probing `extractTypedValues` returns empty arrays for `12.4k`, `1.2M`, `234 comments`, `56 points`, `lvl 75`, `1,234 stars`, `245 views`, `18 answers`, `42 upvotes`, `3 hours ago`, `127 hours 18 minutes`, and `3d 4h 22m`.
4. **The planner is a greedy 1-step reactive matcher with no subgoal stack, no sequence latching, no batch-aware extraction engine, and no drill-down loop.** `GoalSpec` lacks compound boolean predicates (`OR`/`NOT`), `batchLimit`, `dedupeBy`, optional fields, `sort` vs `extract` separation, and `for_each` record iteration. `extract_data` evaluation ignores `constraints`, `select`, deduplication, and column synonyms, and `shapeSymbolicOutputs` dumps raw `dataReturned` arrays verbatim.

---

## 1. Goal Compiler Audit (`runtime/connections/goal-compiler/` + `default-host.ts`)

### 1.1 Empirical Probe Results (Observed Output via `pnpm exec tsx -`)

We executed `compilePlainEnglishGoal`, `compileGoalWithGrammar`, and `extractTypedValues` directly (read-only) against all four audit prompts:

| Prompt | `compilePlainEnglishGoal` Result | `compileGoalWithGrammar` Result | Reaches `activeGoalTranslator` in `default-host.ts:554`? |
| --- | --- | --- | --- |
| **1. HN Show HN (2 pages, points≥20, comments≥5, columns)** | **`ok: true` (`extract_records`, `compositional`)**<br>• `fields`: `["id","label","status","category"]` (dropped `title, points, comments, url`)<br>• `constraints`: `[{field:"price",op:"gte",val:20}, {field:"price",op:"gte",val:5}]`<br>• `select`: `{targetVar:"item", limit:2}`<br>• `trace` includes `lexicon:available(positive)` (from `"open"`), `lexicon:previous_batch(neutral)` (from `"return"`) | **`grammar.purchase_item`** (`workflow_status("completed")`)<br>• `constraints`: `[{field:"item", op:"matches_concept", value:"on hacker news, open 'show' (show hn) section ..."}]`<br>• `select`: `{targetVar:"item", limit:2}` | **NO** (`ok: true` short-circuits `default-host.ts:552`) |
| **2. arXiv (search, sort newest, 2 pages, OR filter, columns)** | **`ok: true` (`english.search_catalog`, `achieve_facts`)**<br>• `facts`: `[search_results_shown(true)]` (not `extract_data`!)<br>• `inputBindings`: `{targetQuery:"browser automation agent"}`<br>• `select`: `{targetVar:"item", orderBy:"submission", direction:"asc", limit:2}`<br>• `trace` includes `lexicon:submit_form(positive)` (from `submittedDate`), `lexicon:previous_batch(neutral)` (from `"return"`) | `undefined` | **NO** (`ok: true` short-circuits) |
| **3. Wikipedia Apollo (search, open article, table, Moon filter, columns)** | **`ok: true` (`english.search_catalog`, `achieve_facts`)**<br>• `facts`: `[search_results_shown(true)]`<br>• `inputBindings`: `{targetQuery:"Apollo program"}`<br>• Dropped: open article, find table, Moon-landing filter, columns<br>• `trace` includes `lexicon:available(positive)` & `lexicon:previous_batch(neutral)` | `undefined` | **NO** (`ok: true` short-circuits) |
| **4. eldorado.gg OSRS accounts (top 200, columns)** | **`ok: false` (`unsupported_intent`)**<br>• `unresolvedPhrases`: `["go eldorado gg osrs accounts section give results provide columns data every account owner"]` | `undefined` | **YES** (only one of the 4!) |

### 1.2 Exact Root-Cause Defects by File and Line

| Defect | Exact Location | Mechanism & Impact |
| --- | --- | --- |
| **No unconsumed-clause coverage check** | `parse-english-goal.ts:294-520`, `constraint-parser.ts:288,775`, `default-host.ts:552-555` | `parseGoalConstraints` returns `consumedSpans`, yet `compilePlainEnglishGoal` **never inspects residual unconsumed clauses**. Any prompt containing one matching verb+noun returns `ok: true`, and `default-host.ts:552` immediately returns it without calling `activeGoalTranslator`. |
| **Hijacked numeric bounds default to `price`** | `constraint-parser.ts:56-65` (`PRICE_GTE_RE`, `PRICE_GT_RE`, `PRICE_LTE_RE`, `PRICE_LT_RE`) | Lookahead only excludes `stars?\|★\|/\s*(5\|10\|100)\|%\|percent\|units?\|items?\|copies?\|packs?`. `"at least 20 points"` and `"at least 5 comments"` both emit `field: "price"`. There is no generic `<op> <number> <metricNoun>` constraint rule. |
| **Page/batch limits conflated with row limits** | `constraint-parser.ts:96-97` (`LIMIT_RE`), `grammar.ts:25-26` (`LIMIT_COUNT_RE`), `packages/contracts/src/connections/goals/constraint.ts:32-39` | `\b(?:top\|first)\s+(\d+)\b` matches `"first 2 pages"` and emits `select.limit = 2` (2 rows instead of 2 pages/batches). `GoalSelection` has no `batchLimit` field at all. |
| **Missing `with columns` / `as a table with columns` field extraction** | `constraint-parser.ts:132-133` (`EXPLICIT_FIELDS_RE`), `grammar.ts:28` | `EXPLICIT_FIELDS_RE` matches `with fields?\|fields?:\|columns?:\|including\|containing`, **missing** `with\s+columns`, `table\s+with\s+columns`, `columns\s+of\s+data`, and trailing clauses before punctuation. Falls back to `DEFAULT_EXTRACTION_FIELDS = ["id","label","status","category"]` (`intent-patterns.ts:3`). |
| **Sort directive truncates multi-word field names and drops parenthetical direction** | `constraint-parser.ts:91-94` (`SORT_CLAUSE_RE`, `SORT_FIELD_ONLY_RE`) | `SORT_CLAUSE_RE` requires single-token field `([a-z][a-z0-9_]*)` directly followed by direction without parens. `"sort by Submission date (newest first)"` misses `SORT_CLAUSE_RE`, hits `SORT_FIELD_ONLY_RE`, yields `orderBy: "submission"`, and silently defaults to `direction: "asc"`. |
| **Missing extract verbs & domain-neutral record nouns** | `intent-patterns.ts:8-9` (`EXTRACT_VERB_RE`, `RECORD_NOUN_RE`) | `EXTRACT_VERB_RE` lacks `return`, `give`, `provide`, `find`, `output`, `report`. `RECORD_NOUN_RE` lacks `papers?`, `missions?`, `repos?(itories)?`, `packages?`, `crates?`, `questions?`, `books?`, `methods?`, `columns?`. Thus arXiv and Wikipedia miss extract entirely and fall into `search_catalog` (`parse-english-goal.ts:465`). |
| **`grammar.ts` matches `"order"` as purchase verb** | `grammar.ts:13` (`PURCHASE_VERB_RE`), `compiler.ts:58-65` | `\border\b` matches `"in page order"` (and `"order by"`!), emitting `grammar.purchase_item` with the entire prompt stuffed into `matches_concept`. Also `createCachedGoalCompiler` calls `compileGoalWithGrammar`, not `compilePlainEnglishGoal` — two divergent compilers exist. |
| **No multi-stage (`sequence`) clause segmentation** | `parse-english-goal.ts:294-331`, `intent-patterns.ts:31-49` | `parse-english-goal.ts` only ever constructs a `sequence` for `extract_records + triage_item` (line 306). Navigation (`open 'show'`), search (`search for X`), sort (`sort by Y`), open detail (`open the article`), filter table, extract, paginate, and drill-down cannot compose into a `SequenceGoalSpec`. `extractSectionTarget` (`intent-patterns.ts:115-128`) only recognizes a fixed `KNOWN_SECTION_WORDS` set or nouns ending in `page\|screen\|view\|...`, and stops at the first comma. |
| **No compound boolean filter expressions (`OR` / `NOT` / multi-field)** | `packages/contracts/src/connections/goals/constraint.ts:20-26`, `goal-spec.ts:12-19` | `GoalSpec.constraints` is a flat `GoalConstraint[]` (implicit conjunction only). Cannot represent `"title or abstract mentions 'web' or 'browser'"`, `"deduplicated in page order"`, or semantic row predicates like `"landed on the Moon"`. |
| **Lexicon false-positive triggers pollute intent detection** | `global-model/core-lexicon.ts:76,82-97,132,201`, `grounding/normalize.ts:276-280` | Empirical `matchLexicon` check proved three systematic false triggers:<br>1. `"open"` → `available(positive)` (`core-lexicon.ts:132`, synonym `"open"`) + `open_item`<br>2. `"return"` → `previous_batch(neutral)` (`core-lexicon.ts:201`, synonym `"return"`)<br>3. `submittedDate` → camelCase-split `"submitted date"` → lemmatized `"submit"` → `submit_form(positive)` (`core-lexicon.ts:82-97`) |
| **No drill-down / `for_each` construct & thin translator prompt** | `goal-spec.ts:41-45`, `goal-translator-adapter.ts:31-40` | `GoalSpec` only has 4 kinds (`achieve_facts`, `extract_data`, `sequence`, `any_of`). Even when `activeGoalTranslator` runs, its system prompt omits `field_projection`, `constraints` operators, `select`, `inputBindings`, and multi-step `sequence` conventions. |

---

## 2. Multi-Column Structured Extraction & Table/Card Understanding

### 2.1 Table Header-to-Cell Mapping & Span Handling

- **Current state in `runtime/connections/`:** **Completely absent.**
  - `working-memory/ingest.ts:161-340` only emits `node_present`, `child_of`, `node_attr`, `offers_action`, unordered `sibling_of`, and `view_context`.
  - There are **zero** observations or derived predicates for:
    - `child_index(nodeId, idx)` (document order among siblings)
    - `next_sibling(a, b)` / `prev_sibling(a, b)`
    - `header_cell(gridId, colIdx, nodeId)` / `cell_column(cellId, colIdx)` / `cell_header(cellId, headerText)`
    - `row_span` / `col_span` grid normalization (required for Wikipedia Apollo missions table and OSRS wiki quests table)
  - Without positional indices or header alignment, Core cannot determine which cell belongs to `"Duration"` vs `"Launch date"` in a messy table where cells differ by citation markers, merged headers, or missing cells.
- **Note on existing Core infrastructure outside `runtime/connections/`:**
  - `packages/fluxiq/src/framework/environments/data/read/` (`data.ts:10-25`, `columns.ts:19-28`) already defines `EnvironmentReadData` with typed `columns`, `rows`, `coverage`, `list`, `assumptions` (`"spelling" | "nearest"` column matching), and `conditions`. However, `runtime/connections/` does not consume `EnvironmentReadData` at all; it checks raw `Object.hasOwn(record, field)` directly (`planner/goal-check.ts:102-104`).

### 2.2 Paired Multi-Row Layouts (e.g., HN Title + Subtext + Spacer) & Repeating Card Subtrees

- **Current state in `runtime/connections/`:** **Completely absent.**
  - `ingest.ts:310-322` emits **all-pairs `sibling_of(leftId, rightId)`**, which is:
    1. **Orderless:** Cannot tell that a subtext row belongs to the *immediately preceding* title row rather than the next one or row #27.
    2. **Quadratic (`O(k²)`):** For HN's 90 sibling rows (30 stories × 3 rows), `emitSiblings` generates `8,010` `sibling_of` observations per view. For 200 eldorado.gg accounts, it generates `39,800` observations per view — blowing up both TS forward chaining and `fxkm` memory/diffing!
  - `global-model/l1-rules.ts:74-120` only propagates `parsed_currency`, `parsed_rating`, and `available` **one hop up** via `child_of(node, parent)`. Card subtrees on GitHub, arXiv, StackOverflow, PyPI, crates.io, and Open Library are **3–6 levels deep** (`card -> body -> stats -> span -> text`) and never propagate upward to the card container!
- **High-leverage existing asset to reuse:**
  - `packages/fluxiq/src/runtime/environment-nodes/view/runs/runs-of.ts` (`environmentViewRunsOf`), `record-width.ts` (`environmentRecordWidth`, calibrated `EXCEPTIONS = 0.1`), and `sibling-likeness.ts` (`EnvironmentSiblingLikeness`) **already implement** a pure, fast, domain-neutral repeating sibling-tuple detector! It already handles both $W = 1$ (repeating card subtrees) and $W \ge 2$ (paired title+subtext rows, title+meta+spacer triplets). It is currently wired only into LLM view collapsing, not into `working-memory/ingest.ts`!

### 2.3 Real-World Numeric, Metric, Date, & Duration Grounding (`grounding/values.ts`)

Observed output of `extractTypedValues(sample)` (live read-only probe):

| Sample Input | Observed Output | Root Cause (`grounding/values.ts`) |
| --- | --- | --- |
| `"$18.50"` | `currencies: [{amount:18.5, currency:"USD"}]` | Supported (`values.ts:66`) — but `$1.2k`, `$18.50/mo`, `free` are unsupported |
| `"4.5/5"` | `ratings: [{value:4.5, scale:5}]` | Supported (`values.ts:68`) |
| `"98.2%"` | `percents: [{value:98.2}]` | Supported (`values.ts:70`) |
| `"2024-03-15"`, `"March 15, 2026"`, `"15 Mar 2026"`, `"July 16, 1969"` | `dates: [{isoDate:...}]` | Supported (`values.ts:79-85`) |
| `"2024-03-15T14:30:00Z"` | `dateTimes: [{isoDateTime:...}]` | Supported (`values.ts:89`) |
| **`"12.4k"`**, **`"1.2M"`** | **EMPTY** | Zero K/M/B/T magnitude-suffix parser |
| **`"234 comments"`**, **`"56 points"`**, **`"245 views"`**, **`"18 answers"`**, **`"42 upvotes"`** | **EMPTY** | `UNIT_COUNT_PATTERN` (`values.ts:75-76`) only covers shopping/ops nouns (`items`, `units`, `pcs`, `mugs`, `tickets`, `rows`, etc.) |
| **`"1,234 stars"`** | **EMPTY** | `STAR_RATING_PATTERN` (`values.ts:69`) disallows commas AND `extractRatings` (`values.ts:242`) rejects `value > 5` (`STANDARD_STAR_SCALE`), while `UNIT_COUNT_PATTERN` excludes `stars`! |
| **`"lvl 75"`** | **EMPTY** | `LABEL_COUNT_PATTERN` (`values.ts:71-72`) requires `[:=#]` or `qty\|quantity\|count` before space — misses `lvl 75`, `level 75`, `rank #4`, `score 12`, `v1.2.3`, `QP 3` |
| **`"3 hours ago"`** | **EMPTY** | Zero relative-time/age parser (needed for HN, Lobsters, GitHub, SO) |
| **`"127 hours 18 minutes"`**, **`"3d 4h 22m"`** | **EMPTY** | Zero duration parser (needed for Wikipedia Apollo duration, OSRS wiki, etc.) |

Additional grounding gap:
- `groundAttributeText` (`ground-text.ts:62-236`) and `groundAttributeTextWithWsd` (`planner/session.ts:340-416`) duplicate observation emission logic (already drifting — `session.ts` adds WSD context, `adapter/driver.ts:44-52` does NOT call WSD at all!).
- `constraints.ts:294-334` does raw `typeof actual === "number"` for `lt|lte|gt|gte` and raw `===` for `eq`, so numeric/date comparisons fail whenever an attribute holds a formatted string (`"56 points"`, `"12.4k"`, `"March 15, 2026"`) instead of a raw JS number.

### 2.4 Cross-Batch Deduplication, Column Projection & L1/L2 Synonyms

- **Zero deduplication:** Neither `planner/goal-check.ts:13-35` (`collectExtractedRecords`), `adapter/driver.ts:481-492`, nor `symbolic-run.ts:619-623` (`shapeSymbolicOutputs`) deduplicates records across paginated batches.
- **Zero L1/L2 column synonym projection:**
  - `goal-check.ts:102-104`:
    ```ts
    const allFieldsPresent =
      records.length > 0 &&
      records.every((record) => goal.fields.every((field) => Object.hasOwn(record, field)));
    ```
    Exact case-sensitive key check only — `points` will never match `score` or `upvotes`, `author` will never match `owner` or `by`, `url` will never match `href` or `link`, `submittedDate` will never match `submitted_date` or `date`.
  - Worse, **one row with a missing optional field** (e.g., an HN job post with no `points`/`comments`, a GitHub repo with no `language`) makes `allFieldsPresent === false` forever!
- **`DEFAULT_FIELD_PROJECTIONS` is shopping-only:** `planner/constraints.ts:36-41` defines only `available`, `price`, `rating`, `item`. The declarative `field_projection(fieldName, derivedPredicate, argIndex, mode)` mechanism (`constraints.ts:75-118`) is already good infrastructure, but `global-model/l1-rules.ts` ships zero `field_projection` or `field_alias` facts!
- **Output shaping is a stub:** `symbolic-run.ts:619-623` returns `dataReturned[0]` if length 1 or `{ records: dataReturned }` if length > 1 — zero row flattening, zero filtering by `goal.constraints`, zero sorting/limiting by `goal.select`, zero column projection onto `goal.fields`.
- **Two conflicting `dataReturned` ingestion paths:** `goal-check.ts:13-35` reads `payload.rows` or bare arrays, while `framework/environments/data/read/` expects `{ columns, rows, coverage, list }`, and neither runs `verify`/`constraints`/`dedupe` over the merged result table.

---

## 3. Multi-Stage Navigation, Search, Sort, Pagination & Drill-Down Planning

### 3.1 How the Planner Actually Runs Today

The end-to-end execution loop (`adapter/driver.ts:166-496` → `planner/resolve.ts:360-706`) is a **purely greedy, stateless 1-step rule selector**:

```
ingestEnvironmentView → runStratifiedInference → decideNextSymbolicStep
  ├─ evaluateGoalSatisfaction (K3 check over current snapshot + flat dataReturned[])
  ├─ match MethodRule.goal ONLY against top-level activeGoal.facts (never extract_data)
  │    └─ steps loop hits `break;` on first unsatisfied `{ kind: "subgoal" }` (resolve.ts:487-492)
  ├─ match TransitionRule.when against current snapshot only
  │    └─ evaluateRuleGoalAlignment checks 1-hop expect/action_frame_effect (EMPTY on extract_data!)
  ├─ rank winner by layer > evidenceGrade > score > goalAlignment
  ├─ repeatGuard.check (blocks unchanged-state repeat & short cycles)
  └─ dispatch → append raw data to dataReturned[] → next snapshot
```

### 3.2 Failure Trace on Every Multi-Stage Capability

| Stage / Pattern | Exact Failure Mechanism & Citation |
| --- | --- |
| **Navigate → Section** (HN `"show"`, eldorado `"osrs accounts"`) | `resolve.ts:429-433` yields empty `unsatisfiedGoalClauses` for `extract_data`, so `evaluateRuleGoalAlignment` is dead. No rule or subgoal connects `extract_data` to clicking a nav link whose text matches `targetSection`. In `core-lexicon.ts:175-204`, there are no `nav_section` / `sort_control` / `search_input` concepts. |
| **Search input → Submit** (arXiv, Wikipedia, PyPI, crates.io, OpenLibrary) | No general two-step `enter_text(searchInput, query) → activate(submitOrEnter)` operator chain or subgoal regression. `shared-l2-pack.ts:212-239` only has form-filling rules for `role: "text_field"` with `status: "required"\|"optional"` and `value: ""` — real search boxes rarely carry `status: "required"`. And `planner/resolve.ts` cannot push `search_results_shown(true)` as a prerequisite subgoal of `extract_data`. |
| **Sort dropdown / control** (arXiv `"Submission date (newest first)"`, crates.io) | No `sort_control` / `select_option` lexicon or transition operator. `GoalSpec.select` (`constraint.ts:32-39`) mixes client-side output sorting with environment-side sort-control activation — with no way to distinguish "click the site's sort dropdown before paginating" from "sort the final table after extracting". |
| **Pagination loop (read + advance + stop)** (HN 2 pages, arXiv 2 pages, eldorado top 200) | 1. **`core-lexicon.ts:175-190`** (`next_batch`) lacks bare `"more"` (literally HN's pagination link!) and `"older"` / `"page 2"` / `"next page"`.<br>2. **`shared-l2-pack.ts:273-286`** (`l2.trans.advance-next-batch`) has no precondition that the current batch was already read — it relies solely on `supportCount: 10 vs 4` (`:270 vs :283`).<br>3. **`driver.ts:476-480` catch-22:** If `read_list` is `repeatable: true` and leaves `stateSignature` unchanged, it is omitted from `plannerHistory`, so the planner picks `read_list` forever. If not repeatable, `repeatGuard` blocks reading a second table on the same page (`exact_repeat_unchanged_state`, `repeat-guard.ts:42-50`).<br>4. **`goal-check.ts:37-46, 97-125`:** `hasPendingCoverageMore` only checks the last payload's `coverage.more`. On real sites with 100+ pages, it never stops at `batchLimit: 2` or `rowLimit: 200`. When `coverage.more` is absent (bare rows), it terminates prematurely on page 1!<br>5. **No `batchRead` marker** in working memory to prevent reading the wrong table (e.g., Wikipedia navbox) or skipping page 2. |
| **Sequence non-latching regression** | `goal-check.ts:127-166`: `sequence` re-evaluates *every* step from scratch against the *current* view and full `payloads` on every tick. Once step 1 (`view_state("show")` or `search_results_shown(true)`) is left behind by clicking `More` or opening a detail page, step 1 flips back to `"unknown"` and the planner regresses to step 1! |
| **Constraint leakage across `sequence` steps** | `resolve.ts:304-322` (`mergeActiveGoal`) copies outer `parent.constraints` and `parent.select` onto any subgoal that omits its own, so row filters or `limit` bleed into navigation/search subgoals. |
| **Drill-down & return** (MDN Array top-N methods → open → extract → back) | 1. No `for_each` / map-over-records goal kind in `goal-spec.ts:41-45`.<br>2. No `visitedItemIds` / `pendingQueue` cursor in `WorkingMemoryState` or run state.<br>3. Returning to the index view and clicking a sibling or navigating back trips `repeatGuard`'s `short_cycle_detected` (`repeat-guard.ts:53-62`). |
| **Blind safe probing on knowledge gaps** | `knowledge-gap/safe-prober.ts:143-244` selects the lexicographically first hash `nodeId` offering an `explorable` non-lasting action! On a real page with 200 links, it clicks random footer/nav links instead of ranking candidates against goal tokens/concepts. |
| **Existing hierarchical chunking disconnected** | `chunking/subgoal-chunk.ts` already produces `MethodRule`s with `{ kind: "subgoal" }` steps, yet `planner/resolve.ts:487-492` simply `break;`s on the first unsatisfied subgoal instead of pushing it onto a Soar-style subgoal stack. |
| **Rust FXKM parity gap** | `default-host.ts:169-177` (`findRustParityGap`) only falls back to TS for `> 64 actions` or `extract_data.fromPattern`. Any new `GoalSpec` fields (`filter`, `batchLimit`, `dedupeBy`, `for_each`, latched `sequence`), positional/table facts, or subgoal stacking **must** extend `findRustParityGap` until Rust `packages/fxkm/src/runtime/` implements parity. Also `fxkm-runtime-session.ts:154-156` filters out `showToModel === false` attrs while TS `ingest.ts:179` uses `isAttributeExposedToReasoner` — potential TS/Rust divergence. |

---

## 4. Ranked, Non-Cheating, Domain-Neutral Core Upgrade Plan

### 4.1 Hard Boundary Constraints Checked

Every proposed change obeys:
1. **Zero web vocabulary in Core** (`scripts/structure-audit/config.mjs:238-340`): Core contracts/runtime use neutral words — `batch` / `slice` (never `page`), `grid` / `row_group` / `cell` / `header_cell` (never `html`/`table`/`tr`/`td`/`dom`/`css`/`xpath`), `resource_ref` / `target_ref` (never `url`/`href`/`link`), `activate` / `open` (never `click`/`scroll`). Web Extension's L2 pack maps web terms/attributes into Core's neutral concepts.
2. **Zero LLM inside `runtime/connections/` and `contracts/connections/`** (`connections-zero-llm`, `config.mjs:430-442`): All translator upgrades stay in `framework/automation-service/service/fluxnode/symbolic/goal-translator-adapter.ts`.
3. **No backward compatibility** (`AGENTS.md`): Evolve `GoalSpec` / `GoalConstraint` / `WorkingMemoryState` directly and update callers & tests in the same work unit — no shims or legacy aliases.
4. **Root cause over caps** (`AGENTS.md`): Replace `O(k²)` `sibling_of` with `O(k)` `next_sibling`/`child_index`; replace greedy 1-step fallback with explicit subgoal stack + latched sequence; stop pagination by `batchLimit` / `rowLimit` / exhausted control, never by arbitrary step caps.
5. **Register any new numeric bounds** in `scripts/structure-audit/bounds-register.json` (`config.mjs:446-449`).

### 4.2 Stable Shared Interfaces to Freeze First (Contract Phase — Serial Prerequisite)

Before launching parallel workers, freeze these three contract updates in **`WS-0` (Contract Schema)**:
1. **`packages/contracts/src/connections/goals/`** (`constraint.ts`, `goal-spec.ts`):
   - **Typed Filter AST** (`GoalFilterExpr`): recursive `and` | `or` | `not` | `predicate` (`GoalConstraint` extended with `targetFields?: string[]` for multi-field matching like `title OR abstract`, and `unit?: string` / `valueKind?: "number" | "date" | "duration" | "text"`).
   - **Distinct `GoalSelection` vs `ExtractionPolicy`**:
     - `sort`: `{ field, direction: "asc" | "desc", applyInEnvironment?: boolean }`
     - `rowLimit?: number` (distinct from `batchLimit`!)
     - `batchLimit?: number` (max slices/batches to traverse when advancing `next_batch`)
     - `dedupeBy?: string[]` (canonical keys or `"all"`)
     - `preserveOrder?: boolean`
     - `optionalFields?: string[]` / `minFieldCoverage?: number` (never fail extraction because one row lacks an optional badge!)
     - `sourceHint?: string` (e.g. semantic label hint for choosing the right grid/collection when multiple exist)
   - **New `GoalSpec` kinds**:
     - `for_each`: `{ kind: "for_each", source: ExtractDataGoalSpec, limit?: number, itemGoal: GoalSpec, returnToSource?: boolean }` (clean drill-down + cross-item synthesis!).
     - `sequence`: optional `latchCompleted?: boolean` (default `true` — completed steps stay satisfied in run state even after navigating away!).
   - **Explicit `extract_data` fields**: `fields: string[]` with canonical names resolved via L1/L2 `field_alias`.
2. **`packages/contracts/src/connections/observations/`**:
   - No new top-level schema required if positional/grid facts use `SymbolicObservation` predicates: `child_index`, `next_sibling`, `grid_header_cell`, `grid_cell`, `cell_header`, `repeating_group`, `record_member`, `parsed_abbreviated_number`, `parsed_labeled_metric`, `parsed_duration`, `parsed_relative_time`.
3. **Run-scoped `SymbolicExecutionContext`** (internal type in `planner/types.ts`):
   - Tracks `latchedStepIndices`, `batchesRead`, `batchesVisited`, `readCollectionKeys`, `extractedRecords` (deduped normalized table), `visitedItemIds`, `subgoalStack`.

### 4.3 Ranked Parallelizable Workstreams (Disjoint File Ownership)

| Priority | Workstream | Impact | Depends On | Owned Paths (Disjoint) | Key Deliverables |
| --- | --- | --- | --- | --- | --- |
| **P0** | **WS-0: Contracts & FXKM Parity Gate** | Unblocks all others | None | `packages/contracts/src/connections/goals/*`<br>`packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts` (parity check only) | Add `GoalFilterExpr`, `ExtractionPolicy` (`batchLimit`, `rowLimit`, `dedupeBy`, `optionalFields`, `sort`), `for_each`, latched `sequence`. Extend `findRustParityGap` so any new feature cleanly falls back to TS reference until Rust catches up. |
| **P1** | **WS-1: Real-World Value Grounding & Unified WSD** | Unblocks filtering, sorting & table numeric extraction across 10/12 benchmarks | None (can run parallel with WS-0!) | `packages/fluxiq/src/runtime/connections/grounding/*` | • Add abbreviated magnitude parsing (`12.4k`, `1.2M`, `3.5B`) + comma-separated integers<br>• Add general `<number> <unitNoun>` & `<labelPrefix> <number>` metric extraction (`parsed_metric(nodeId, value, unit)` + `parsed_count`) without hardcoding shopping-only nouns (`value` + lemmatized noun, excluding stop words & rating scales!)<br>• Fix `1,234 stars` (counts > 5 belong to `parsed_metric`, not rejected by rating scale)<br>• Add `extractDurations` (`127 hours 18 minutes`, `3d 4h 22m`, `04:22`) → canonical seconds<br>• Add `extractRelativeTimes` (`3 hours ago`, `2d ago`) → canonical delta seconds<br>• Unify `groundAttributeText` with optional `wsdContext` so `driver.ts` and `session.ts` never diverge. |
| **P1** | **WS-2: Fail-Closed Multi-Clause Goal Compiler & Translator** | Fixes silent miscompilation on 3/4 real prompts; stops bypassing LLM fallback | WS-0 | `packages/fluxiq/src/runtime/connections/goal-compiler/*`<br>`packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/goal-translator-adapter.ts` | • **Unify** `grammar.ts` + `parse-english-goal.ts` (eliminate `\border\b` purchase bug)<br>• **Fail-closed coverage check:** compute residual unconsumed non-stopword clauses; if a prompt has unhandled verbs/filters/navigation/OR-logic/columns/multi-stage connectors, return `code: "ambiguous"` (or `"unsupported_intent"`) so `activeGoalTranslator` runs instead of silently dropping clauses!<br>• Fix `EXPLICIT_FIELDS_RE` (`with columns`, `table with columns`, etc.)<br>• Separate `batchLimit` (`first 2 pages`, `next 3 batches`, `clicking More once`) from `rowLimit` (`top 200 results`)<br>• Generic `<comparator> <num> <metric>` constraints (never default unknown metric nouns to `price`!)<br>• Fix multi-word `sort by <phrase> (newest\|oldest\|high\|low first)`<br>• Add `return`, `give`, `provide`, `find` to extract verbs & neutral collection/item nouns<br>• Add multi-stage `sequence` clause splitter (`nav -> search -> sort -> extract -> paginate -> for_each`)<br>• Upgrade `goal-translator-adapter.ts` system prompt with full `GoalSpec` schema (`GoalFilterExpr`, `ExtractionPolicy`, `sequence`, `for_each`). |
| **P1** | **WS-3: Structural Working Memory (Order, Grids & Repeating Groups)** | Unblocks HN paired rows, Wikipedia/OSRS tables, GitHub/arXiv/SO/PyPI/crates cards, & fixes `O(k²)` blow-up | None (can run parallel with WS-0/1/2!) | `packages/fluxiq/src/runtime/connections/working-memory/*` | • Replace `O(k²)` all-pairs `sibling_of` with `O(k)` `child_index(nodeId, i)` and `next_sibling(a, b)` (plus `sibling_of` compatibility helper if any existing L2 rule still checks it — or migrate those rules in WS-4 per no-backcompat)<br>• Reuse `environmentViewRunsOf` / `environmentRecordWidth` from `runtime/environment-nodes/view/runs/` to emit `repeating_group(parentId, groupId, width)` and `record_member(groupId, nodeId, offset)` for both $W = 1$ cards and $W \ge 2$ paired rows (title+meta+spacer)<br>• Emit domain-neutral grid observations when nodes carry tabular roles/attributes: `grid_header_cell(gridId, colIdx, headerNodeId)`, `grid_cell(rowId, colIdx, cellNodeId)` with `row_span`/`col_span` occupancy matrix, `cell_header(cellId, normalizedHeaderText)`<br>• Support optional deep descendant aggregation link (`ancestor_of` bounded or `group_of` index) so card fields 3–6 levels deep map cleanly to their owning record group. |
| **P1** | **WS-4: Domain-Neutral L1 Model Pack (Lexicon, Synonyms & Rules)** | Eliminates false triggers; enables general navigation, search, sort, pagination & metric projection | WS-0, WS-1, WS-3 (rule predicate names) | `packages/fluxiq/src/runtime/connections/global-model/core-lexicon.ts`<br>`packages/fluxiq/src/runtime/connections/global-model/taxonomy-facts.ts`<br>`packages/fluxiq/src/runtime/connections/global-model/l1-rules.ts` | • Fix false-positive synonyms: remove `"open"` from `available`, remove `"return"` from `previous_batch`, gate `submit_form` away from attribute/field labels via WSD role/action context<br>• Add bare `"more"`, `"older"`, `"next page"`, `"show more"` → `next_batch`; add neutral concepts for `sort_control`, `search_input`, `nav_section`, `detail_link`, `grid_container`, `record_row`<br>• Add declarative `field_alias(canonical, alias)` facts (domain-neutral only: `score↔points↔votes↔upvotes↔karma`, `author↔owner↔creator↔by`, `comments↔replies↔responses`, `title↔name↔label↔heading`, `identifier↔id↔code`, `published_at↔submitted_date↔release_date↔date`, `stars↔stargazers`, `downloads↔installs`, `duration↔length`, `summary↔description↔abstract`)<br>• Add L1 rules propagating `parsed_metric`, `parsed_currency`, `parsed_rating`, `parsed_date`, `parsed_duration`, `parsed_relative_time` from any `record_member` / descendant up to its owning `repeating_group` / `record_row` (not just 1-hop `child_of`!)<br>• Add declarative `field_projection` facts for generic metrics/dates/titles alongside `price`/`rating`/`available`. |
| **P2** | **WS-5: Multi-Column Extraction, Filter/Dedupe/Sort/Project Engine** | Fixes `extract_data` evaluation, optional fields, cross-batch dedupe, synonyms & final table output | WS-0, WS-1, WS-4 | `packages/fluxiq/src/runtime/connections/planner/constraints.ts`<br>`packages/fluxiq/src/runtime/connections/planner/goal-check.ts`<br>`packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts` | • Reuse `framework/environments/data/read/` column semantics where applicable<br>• Add generic `extractRecordsFromWorkingMemory` / `mergeExtractedBatches`: flattens rows from `repeating_group` / `grid_header_cell`+`grid_cell` **or** client `read_list` payloads<br>• Resolve column names via L1/L2 `field_alias` + case/snake/camel normalization (`submittedDate` ↔ `submitted_date`)<br>• Evaluate `GoalFilterExpr` (`and`/`or`/`not`, multi-field text match, parsed metric/date/duration comparisons!)<br>• Cross-batch deduplication (`dedupeBy` key or canonical row hash) preserving first-seen batch order<br>• Optional field handling (`optionalFields` / `minFieldCoverage`) so one row missing a badge doesn't stall forever<br>• Stop pagination deterministically when `batchesRead >= batchLimit` OR `dedupedRows >= rowLimit` OR `!coverage.more && noNextBatchControl`<br>• Output shaped, filtered, sorted, sliced, column-projected table from `shapeSymbolicOutputs`. |
| **P2** | **WS-6: Subgoal-Stack Planner, Latching, Drill-Down & Goal-Guided Safe Prober** | Enables arbitrary multi-stage workflows (`nav -> search -> sort -> loop -> drill-down`) without loops or stalls | WS-0, WS-4, WS-5 | `packages/fluxiq/src/runtime/connections/planner/resolve.ts`<br>`packages/fluxiq/src/runtime/connections/planner/candidate-eval.ts`<br>`packages/fluxiq/src/runtime/connections/planner/types.ts`<br>`packages/fluxiq/src/runtime/connections/planner/session.ts`<br>`packages/fluxiq/src/runtime/connections/adapter/driver.ts`<br>`packages/fluxiq/src/runtime/connections/adapter/repeat-guard.ts`<br>`packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts` | • **Soar-style subgoal stack:** expand `MethodRule` `{ kind: "subgoal" }` instead of `break;` (`resolve.ts:487-492`) so `extract_data` regresses through `navigate → search → sort → read_batch → next_batch`<br>• **Latched `sequence`:** store completed step indices in run state so later navigation doesn't un-satisfy earlier steps (`goal-check.ts:127-166`)<br>• **Fix outer constraint leakage:** `mergeActiveGoal` (`resolve.ts:304-322`) stops passing row-level filters/limits to non-extraction subgoals<br>• **Fix `read_list` vs `advance-next-batch` state tracking:** explicit `batch_read(collectionKey, stateSig)` fact + fix `repeatable` / `repeatGuard` interaction (`driver.ts:476-480`, `repeat-guard.ts:34-62`)<br>• **`for_each` drill-down driver:** track `visitedItemIds`, open next item, execute `itemGoal`, allow controlled return-to-index transitions without triggering `short_cycle_detected`<br>• **Goal-guided safe probing:** rank `selectSafeProbeCandidate` (`safe-prober.ts:143-244`) by token/concept/taxonomy similarity to the active goal (instead of lexicographic hash `nodeId`!). |
| **P3** | **WS-7 (Follow-up): Rust `fxkm` Parity & Global Model v1 Rebuild** | Restores sub-1ms Rust acceleration for new operators/goals | WS-0..WS-6 stable & green on real sites | `packages/fxkm/src/runtime/*`<br>`packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts`<br>`packages/fluxiq/src/runtime/connections/global-model/trained-v1.json` (regenerated) | • Mirror `child_index`/`next_sibling`/`repeating_group`/`grid_cell`, `parsed_metric`, `GoalFilterExpr`, `ExtractionPolicy`, and subgoal stack in Rust `fxkm` once TS reference passes the 12-site live benchmark<br>• Align `showToModel` filtering between TS `ingest.ts` and `fxkm-runtime-session.ts:154-156`. |

### 4.4 Parallel Execution Graph

```text
Wave 1 (Parallel immediately):
  ├─ WS-0: Contracts & FXKM Parity Gate
  ├─ WS-1: Grounding (abbreviated numbers, generic metrics, durations, relative times, unified WSD)
  └─ WS-3: Working Memory (child_index, next_sibling, grid headers/spans, repeating_group via runs-of.ts)

Wave 2 (Parallel after WS-0 + WS-1 + WS-3):
  ├─ WS-2: Goal Compiler & Translator Prompt
  └─ WS-4: L1 Lexicon, Field Aliases & Propagation Rules

Wave 3 (Parallel after WS-0 + WS-1 + WS-4):
  ├─ WS-5: Extraction, Filtering, Dedupe, Synonym Projection & Output Shaping
  └─ WS-6: Subgoal-Stack Planner, Sequence Latching, Drill-Down & Guided Safe Prober
     (Note: WS-5 and WS-6 split `goal-check.ts` vs `resolve.ts` cleanly; if both touch `goal-check.ts`, run WS-5 then WS-6 or give `goal-check.ts` solely to WS-5!)

Wave 4 (Post-live validation):
  └─ WS-7: Rust FXKM Parity + trained-v1.json rebuild + Web Extension L2 pack (separate repo: `href`/`url`/`link` -> `resource_ref`)
```

**Important file-lock note for WS-5 vs WS-6:** Keep `planner/goal-check.ts` owned solely by **WS-5** (WS-5 adds latched `sequence` evaluation + `ExtractionPolicy` completion check; WS-6 passes `latchedStepIndices` into `evaluateGoalSatisfaction` via `planner/types.ts`). Similarly, keep `adapter/driver.ts` + `adapter/repeat-guard.ts` owned solely by **WS-6**, and `symbolic-run.ts` (`shapeSymbolicOutputs`) owned solely by **WS-5**.

### 4.5 Recommended Acceptance Checks per Workstream

- **WS-1:** Unit tests covering all 20 probed samples (`12.4k`, `1.2M`, `1,234 stars`, `234 comments`, `56 points`, `lvl 75`, `3 hours ago`, `127 hours 18 minutes`, `3d 4h 22m`, `$18.50`, ISO & natural dates, ratings, percents) + check no regression in `grounding/tests/`.
- **WS-2:** Unit tests asserting all 4 audit prompts either compile to *lossless* `GoalSpec`s (exact columns, `batchLimit: 2` vs `rowLimit: 200`, `points >= 20`, `comments >= 5`, `OR` filter, `sort desc`, `sequence`) OR return `ambiguous`/`unsupported_intent` (never silent `ok: true` with dropped clauses!). Verify `grammar.ts` no longer triggers `purchase_item` on `"in page order"`.
- **WS-3:** Synthetic EnvironmentView tests for: (a) paired 3-row title+meta+spacer grid (HN shape), (b) grid with `colspan`/`rowspan` headers (Wikipedia/OSRS shape), (c) nested 5-level card subtree (GitHub/arXiv/SO shape), (d) 200-item list asserting `O(k)` observation count (no `39,800`-fact blow-up!).
- **WS-4:** Regression test asserting `"open 'show' section, return every post with submittedDate"` triggers zero false `available`, `previous_batch`, or `submit_form` intents; `"More"` triggers `next_batch`; `pnpm check` structure audit confirms zero web vocabulary.
- **WS-5:** Multi-batch extraction test with: duplicate rows across batch 1 & 2, synonym columns (`score`↔`points`, `by`↔`author`), one row missing an optional field, compound `OR` text filter, numeric/date threshold filter, `batchLimit: 2` while `coverage.more: true`, and `rowLimit` cap — verifying exact shaped output table.
- **WS-6:** Closed-loop synthetic benchmark tests (no live sites, no LLM) covering: `nav -> search -> sort -> extract 2 batches -> stop` (even when batch 3 exists), `extract -> for_each top-N -> open detail -> return` without `short_cycle_detected`, and `sequence` step latching after leaving step 1's view.
- **Repo-wide:** `pnpm structure-audit` (verifies `web-vocabulary`, `connections-zero-llm`, `bounds-register`), typecheck, and affected Vitest suites.

---

## 5. Companion Responsibility in the Web Extension Repo (Out of Core Scope)

Core must stay 100% domain-neutral. To achieve end-to-end success on the 12 real-website benchmarks, the downstream Web Extension repo (`D:\FluxIQWebExtension-Connections-Experimental`) owns:
- Mapping web DOM structures into neutral `EnvironmentNode` attributes (`role`, `row_span`, `col_span`, `resource_ref`, `header`, `action` affordances for search inputs, sort selects, pagination links, and nav links — with zero site-specific selectors).
- Shipping the **web L2 KnowledgePack** (`env-web.fxkm`) defining web-specific `field_alias` entries (`href`/`url`/`link` → `resource_ref`, `stargazers` → `stars`, etc.) and web-specific action rules (`type_and_submit` for search controls, `select_option` for sort controls, `navigate_back` for drill-down return).
- Note: Core's `discoverSymbolicModelPaths` (`packages/fluxiq/src/programs/_shared/symbolic-host-bridge.ts:74-103`) already auto-discovers `env-*.fxkm` files!

---

## Commands Run and Observed Results

1. `Get-ChildItem -Recurse -File packages/fluxiq/src/runtime/connections` and `packages/contracts/src/connections` -> Mapped complete file tree (read-only).
2. Read-only `pnpm exec tsx -` probe executing `compilePlainEnglishGoal`, `compileGoalWithGrammar`, and `extractTypedValues` directly on the 4 brief prompts and 20 real-world value samples -> Observed exact JSON outputs reported in Sections 1.1 and 2.3 (exit code 0).
3. Read-only `pnpm exec tsx -` probe executing `matchLexicon(..., CORE_LEXICON_ENTRIES)` on Prompts 1 and 2 -> Confirmed exact false-positive triggers: `open -> available` (`l1.lex.available`), `return -> previous_batch` (`l1.lex.previous_batch`), and `submittedDate -> submit -> submit_form` (`l1.lex.submit_form`) (exit code 0).
4. Note: Initial `node -e` probe failed with `SyntaxError` because Node v22.11.0 required `tsx` for `.ts` imports; re-ran cleanly via `pnpm exec tsx -`.

## Not Verified

- Did not inspect the Rust implementation internals inside `packages/fxkm/src/runtime/*.rs` (only verified file list and TS-side `fxkm-runtime-session.ts` + `default-host.ts` parity check).
- Did not inspect `trained-v1.json` contents (333 KB) — only probed `CORE_LEXICON_ENTRIES` (`global-model-v0`), so additional polysemy noise in `trained-v1.json` (WordNet/Schema.org synsets) may also occur under live `.fxkm` mounting.
- Did not inspect the downstream Web Extension repo (`D:\FluxIQWebExtension-Connections-Experimental`) — out of scope for this Core audit.
- Did not run `pnpm test`, `pnpm typecheck`, or `structure-audit` because zero source files were edited.
- Did not run live Chrome Lab benchmarks (that is the lead's Iteration 0/1 lane).

## Open Questions / Contradictions Found

1. **Duplicate goal compilers (`grammar.ts` vs `parse-english-goal.ts`):** `createCachedGoalCompiler` (`goal-compiler/compiler.ts:58-65`) invokes `compileGoalWithGrammar`, whereas `default-host.ts:540-551` invokes `compilePlainEnglishGoal`/`compilePlainEnglishGoalAsync`. Both should be collapsed into one compiler before adding multi-clause compilation.
2. **Duplicate text grounders (`ground-text.ts` vs `planner/session.ts:340-416`):** `planner/session.ts` runs WSD-contextualized grounding while `adapter/driver.ts:44-52` runs context-free `groundAttributeText`. Production FluxNode runs via `driver.ts` therefore lose WSD disambiguation!
3. **`showToModel` vs `exposeToReasoner` divergence:** `fxkm-runtime-session.ts:154-156` strips `showToModel === false` attributes from Rust wire bytes, while TS `working-memory/ingest.ts:179` checks only `isAttributeExposedToReasoner(declaration)`. Needs alignment so TS fallback and Rust FXKM see identical attributes.
4. **Two diverging row-data contracts:** `planner/goal-check.ts` parses raw `rows`/arrays with exact key matching, while `framework/environments/data/read/` already implements `EnvironmentReadData` with column definitions, spelling/nearest column matching, and coverage tracking. WS-5 should unify them.
5. **Unverified assumption about `sibling_of` consumers:** Need a repo-wide search across `trained-v1.json` and L2 packs before removing `sibling_of` in favor of `child_index`/`next_sibling` (per `no backward compatibility`, migrate any rule referencing `sibling_of` in WS-4).
