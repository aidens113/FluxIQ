# Iteration 2 — Core Wave 2 WS-2: Fail-Closed Multi-Clause Goal Compiler & Upgraded Goal Translator Prompt

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Owned paths edited:**
  - `packages/fluxiq/src/runtime/connections/goal-compiler/*` (`types.ts`, `intent-frames.ts`, `intent-patterns.ts`, `grammar.ts`, `compiler.ts`, `constraint-parser.ts`, `parse-english-goal.ts`, new `clause-splitter.ts`, `extraction-parser.ts`, `filter-parser.ts`, `multi-clause-compiler.ts`, updated `tests/goal-compiler.test.ts`, new `tests/multi-clause-goal-compiler.test.ts`)
  - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/goal-translator-adapter.ts`

## Outcome

Done. Core now has one unified deterministic plain-English goal compiler (`compileGoalWithGrammar` delegates directly to `compilePlainEnglishGoal`), eliminating the `\border\b` `purchase_item` miscompilation on `"in page order"` and compiling multi-clause real-world navigation, search, sort, batch traversal, row limits, deduplication, compound `GoalFilterExpr` (`and`/`or`/`not`/multi-field text/generic metric/duration), explicit columns, and `for_each` drill-downs into lossless schema-valid `GoalSpec`s guarded by a fail-closed residual coverage gate. `goal-translator-adapter.ts` now documents the full upgraded `GoalSpec` schema (`GoalFilterExpr`, `ExtractionPolicy`, `for_each`, latched `sequence`).

## What Changed and Why

1. **Unified `grammar.ts` + `parse-english-goal.ts`:**
   - Replaced the duplicate regex grammar in `grammar.ts` with a thin wrapper calling `compilePlainEnglishGoal` so `createCachedGoalCompiler` and `default-host.ts` share a single compiler and ambiguous phrasing reaches the external translator instead of miscompiling.
   - Updated `compiler.ts` docstring to match.
   - Added `hasPurchaseVerb` in `intent-patterns.ts` stripping non-purchase `"order"` uses (`in page order`, `in order`, `order by`, `ordered by`, `sort order`, `order history`, `order id/number/status`, `in order to`, `my orders`) and gated the lexicon `purchase_item` fallback away from `\border\b`.
   - Updated `tests/goal-compiler.test.ts` expectations for the unified compiler's canonical constraint order (`[price, available, item]`) and `inputBindings` (`currency: "USD"`, `lastingIntent: true`).

2. **New `clause-splitter.ts` (quote/paren-preserving clause splitter + exact span mask + residual coverage gate):**
   - Tracks exact `[start, end]` consumed character spans via `createSpanMask` / `markRangeConsumed` / `markRangesConsumed`.
   - Extracts case-insensitive leading site framing (`On Hacker News,`, `On arXiv,`, `On crates.io,`, etc.) into `inputBindings.siteHint`.
   - Splits top-level clauses on `,`, `;`, `.` (preserving decimals/domain names like `eldorado.gg`, `crates.io`, `12.4`), `then`, `and then`, and `and <clauseVerb>` while keeping quoted strings and parenthetical modifiers intact.
   - `computeResidualCoverage` inspects every unconsumed non-glue token/phrase and fails closed when any meaningful clause/verb/predicate/number remains unhandled.

3. **New `extraction-parser.ts` (lossless `ExtractionPolicy` + sort + columns):**
   - Separates `batchLimit` (`first 2 pages`, `next 3 batches`, `clicking More once` -> 2 batches; contradictory combinations trigger `contradictory_constraints`) from `rowLimit` (`top 200 results`, `first 10 questions`, guarded against page/batch/metric/time units).
   - Parses `dedupeBy` (`"all"` or explicit key list) and `preserveOrder` (`deduplicated in page order`, `without duplicates`, `in page order`).
   - Parses multi-word sort fields and parenthetical/inline directions (`sort by Submission date (newest first)` -> `{ field: "submission_date", direction: "desc", applyInEnvironment: true }`).
   - Parses explicit column lists (`with columns ...`, `as a table with columns ...`, `provide/give/return columns ...`, `columns of data on ...: ...`, `(optional)` markers -> `optionalFields`), stopping before trailing clauses; flags unenumerated `"provide columns of data on every account owner"` as vague so the compiler fails closed instead of substituting `DEFAULT_EXTRACTION_FIELDS`.
   - Extracts `sourceHint` from `find the table of <topic>` phrasing.
   - Avoids magic word-count numeric bounds (uses structural invalid-word set, keeping `bounds-register` clean).

4. **New `filter-parser.ts` (compound `GoalFilterExpr` + generic metrics):**
   - Reuses `parseFormattedNumber` and `extractDurations` from `../grounding/index.ts`.
   - Parses multi-field/multi-value text predicates (`whose title or abstract mentions 'web' or 'browser'` -> `or` with `targetFields: ["title", "abstract"]`), field equality (`where language is TypeScript`), tagged/language filters, standalone `mentioning`/`containing`, and row exclusions (`excluding archived` -> `not`).
   - Parses generic metric bounds in suffix (`at least 20 points`, `at least 5 comments`, `over 10k downloads`), `<num>+`/`<num> or more`, high-count `stars` (`>= 1000 stars`, `> 10k stars` -> metric `stars`, never 5-star rating), and prefix (`where mining lvl is > 30` -> `mining_lvl > 30`, with `is`/`are`/`of` excluded from field capture).
   - Parses duration bounds into canonical seconds (`valueKind: "duration"`).
   - Runs contradiction detection across all generic metric fields (not only `price`/`rating`).
   - Keeps `UNQUOTED_TERM_INVALID_WORDS` structural (no arbitrary word-count cap).

5. **Updated `constraint-parser.ts` & `intent-patterns.ts` & `intent-frames.ts` & `types.ts`:**
   - Guarded `PRICE_*_RE` so numeric bounds followed by non-currency metric nouns are never hijacked to `price`.
   - Guarded `RATING_*_RE` so high/comma/abbreviated star counts stay `stars` metrics.
   - Broadened extract verbs (`return`, `give`, `provide`, `output`, `report`, `capture`, `compile`) and domain-neutral record nouns (`stories`, `papers`, `missions`, `repos`, `repositories`, `packages`, `crates`, `questions`, `books`, `methods`, `quests`, `threads`, `topics`, `submissions`, `links`, `projects`, `releases`, `issues`, `comments`, `reviews`, `offers`, `deals`, `guides`, `libraries`).
   - Extended `extractSectionTargetDetails` to return `{ section, siteHint?, sectionLabel?, matchStart, matchEnd }` supporting quoted section labels with parenthetical aliases (`'Show' (Show HN) section`), site-prefixed paths (`go to eldorado.gg OSRS accounts section`), and `open the article`.
   - Added `for_each_extract` to `CanonicalGoalIntent` and extended `ParsedGoalConstraints` with `filterExpr`, `extractionPolicy`, `sortSpec`, `batchLimit`, `rowLimit`, `dedupeBy`, `preserveOrder`, `optionalFields`, `sourceHint`, `siteHint`, and `consumedRanges`.
   - Left `price`/`rating`/`date` legacy `GoalConstraint` entries without extra `valueKind` keys while attaching full typed `valueKind` and `unit` metadata on `GoalFilterExpr` predicates (preserving existing test contracts).

6. **New `multi-clause-compiler.ts` & `parse-english-goal.ts` integration:**
   - Compiles drill-downs (`open the top N <items> and extract <fields>`, `for each ...`, `extract top N ... then open each and extract ...`) into `for_each` (wrapped in latched `sequence` when preceded by nav/search steps).
   - Compiles multi-stage `nav -> search -> table hint -> extract (+ triage)` into `sequence` with `latchCompleted: true` (keeping single-stage extractions flat `extract_data`).
   - Fails closed (`code: "ambiguous"` with `unresolvedPhrases`) whenever residual unconsumed meaningful tokens remain or vague column phrasing is present.
   - Guards single-clause `navigate_section` and `search_catalog` against silently dropping trailing action/clause text.

7. **Upgraded `goal-translator-adapter.ts` prompt:**
   - Updated `GOAL_COMPILER_SYSTEM_PROMPT` to specify all 5 `GoalSpec` kinds (`achieve_facts`, `extract_data`, `sequence` with `latchCompleted: true`, `any_of`, `for_each`), recursive `GoalFilterExpr` (`and`/`or`/`not`/`predicate` with `targetFields`, `unit`, `valueKind`), full `ExtractionPolicy` (`batchLimit` vs `rowLimit`, `dedupeBy`, `preserveOrder`, `optionalFields`, `minFieldCoverage`, `sourceHint`, `sort.applyInEnvironment`), `FactAtom`/`FactTerm`/`ConditionClause`, and domain-neutral conventions.

8. **New `tests/multi-clause-goal-compiler.test.ts` (17 tests):**
   - Covers all 4 audit prompts (HN Show HN, arXiv, Wikipedia Apollo structured + semantic fail-closed, eldorado.gg explicit + vague fail-closed), 8 additional real-site benchmark prompts (OSRS Wiki quests, GitHub Playwright, PyPI 2-pages, Crates.io, MDN `for_each` drill-down, StackOverflow TypeScript, OpenLibrary, Lobste.rs), fail-closed negative tests (dropped secondary actions, aggregations, comparisons, unparsed predicates), grammar unification / `"in page order"` translator fallback test, and contradictory batch/metric bound tests.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/goal-compiler/tests/` (initial)
   - `parse-english-goal.test.ts`: 5 passed; `goal-compiler.test.ts`: 2 failed (old `grammar.ts` ordering/bindings expectations).
2. `node scripts/structure-audit.mjs` (initial)
   - Exit 1: 3 `bounds-register` violations for `words.length > 4`/`3` checks; 0 `web-vocabulary`, 0 `connections-zero-llm`, 0 other rule violations. Replaced all 3 checks with structural word sets.
3. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/goal-compiler/tests/` (after adding `multi-clause-goal-compiler.test.ts`)
   - Caught case-sensitive `SITE_FRAMING_PREFIX_RE`, lazy `navTailMatch`, and greedy `mining_lvl_is` capture; fixed all 3 cleanly.
4. `node scripts/structure-audit.mjs` (final)
   - Exit 0: `structure-audit: passed (622 warning(s), 1113 baselined).` (0 violations across all rules including `web-vocabulary`, `bounds-register`, `connections-zero-llm`).
5. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/runtime/connections/goal-compiler/tests/` (final)
   - Exit 0: `Test Files  3 passed (3)`, `Tests  32 passed (32)`, `Duration  15.18s`.
     - `parse-english-goal.test.ts` (5 tests) 633ms (includes live `.fluxiq/models/global-model.fxkm` DB & <0.5ms median latency check)
     - `multi-clause-goal-compiler.test.ts` (17 tests) 37ms
     - `goal-compiler.test.ts` (10 tests) 15ms
6. `pnpm --filter fluxiq exec vitest run --pool=forks --poolOptions.forks.singleFork src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-llm-hybrid.test.ts` (final)
   - Exit 0: `Test Files  1 passed (1)`, `Tests  5 passed (5)`, `Duration  24.79s`.
7. `pnpm --filter fluxiq exec tsc --noEmit`
   - Exit 1 (2): zero errors in `goal-compiler/*` or `goal-translator-adapter.ts`. Only pre-existing unowned error: `src/runtime/connections/planner/goal-check.ts(173,27)` (and lines 187/198/201) — `ForEachGoalSpec` exhaustiveness gap queued for WS-5.
8. `pnpm exec tsx -e "..."` probe for `goal-translator-adapter.ts`
   - Failed to resolve `@fluxiq/contracts/connections` from root `tsx` (`ERR_PACKAGE_PATH_NOT_EXPORTED`, environment resolution condition outside Vitest).

## Not Verified

- Did not run a standalone runtime assertion specifically inspecting the emitted `GOAL_COMPILER_SYSTEM_PROMPT` string inside Vitest (because `goal-compiler/tests/` must not import `framework/` and `symbolic/tests/` is outside owned paths; `symbolic-llm-hybrid.test.ts` passed 5/5 exercising the adapter end-to-end).
- Full `packages/fluxiq` `tsc --noEmit` cannot exit 0 until Wave 3 WS-5 handles `for_each` in `planner/goal-check.ts`.
- Did not run `pnpm test` across the entire repo or live browser Lab runs (out of scope for WS-2).

## Open Questions / Contradictions Found

- `src/runtime/connections/planner/goal-check.ts` currently has a `tsc --noEmit` error on `ForEachGoalSpec` (lines 173, 187, 198, 201), expected until WS-5 lands.
- Semantic row predicates (e.g., `"only missions that landed on the Moon"`) and unenumerated column phrases (`"provide columns of data on every account owner"`) intentionally fail closed with `code: "ambiguous"` so `activeGoalTranslator` runs instead of silently dropping intent.
- `extraction.sort.field` preserves the normalized user phrasing (e.g., `submission_date` for `"Submission date"` while requested column `"submitted date"` normalizes to `submitted_date`); WS-4/WS-5 `field_alias` resolution maps synonyms cleanly at runtime.
