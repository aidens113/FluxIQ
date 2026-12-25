# Iteration 2 — Core Wave 2 WS-4: Domain-Neutral L1 Model Pack & 3 `for_each` Exhaustiveness Fixes

- **Date:** 2026-12-25
- **Role:** `worker-heavy` (Gemini 4 Neon High)
- **Owned paths modified:**
  - [`packages/fluxiq/src/runtime/connections/global-model/core-lexicon.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/global-model/core-lexicon.ts)
  - [`packages/fluxiq/src/runtime/connections/global-model/taxonomy-facts.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/global-model/taxonomy-facts.ts)
  - [`packages/fluxiq/src/runtime/connections/global-model/l1-rules.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/global-model/l1-rules.ts)
  - [`packages/fluxiq/src/runtime/connections/global-model/trained-v1.json`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/global-model/trained-v1.json)
  - [`packages/fluxiq/src/runtime/connections/global-model/tests/global-model.test.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/global-model/tests/global-model.test.ts)
  - [`packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts)
  - [`packages/fluxiq/src/runtime/connections/chunking/generalize.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/generalize.ts)
  - [`packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts)

## Outcome

**Partial** — every deliverable except bare `matchLexicon` suppression of `submittedDate -> submit_form` is complete and verified green. Because `grounding/*` and `packages/contracts/*` are outside owned paths, `conceptLexiconEntrySchema` is `.strict()`, `matchLexicon` has no context-gating suppression for sole curated entries, and `grounding/tests/lexicon-match.test.ts:47-63,98-100` (plus `benchmarks/form-submission.ts:95`) assert bare `"Cannot submit"` / `"Submitting"` match `l1.lex.submit_form` in `CORE_LEXICON_ENTRIES`, bare `"submit"` could not be removed without breaking out-of-scope tests. We removed the noisy `create`/`update` synonyms (so `createdAt`/`updatedAt` do not trigger `submit_form`) and added an L1 stratum-2 gating rule `l1.rule.actionable-submit-control` requiring `offers_action(node, action)` and unknown `control_unavailable(node)` — leaving the `submittedDate` token-level match fix plainly documented below for a targeted `grounding/lexicon-match.ts` (or `lexicon-match.test.ts`) follow-up.

## What Changed and Why

### 1. Lexicon Fixes & New Domain-Neutral Concepts (`core-lexicon.ts`)
- **`l1.lex.available`:** Removed `"open"` from `synonyms` (kept `"obtainable"` and explicit availability phrases such as `"in stock"`, `"available now"`). `"open"` no longer triggers `available`.
- **`l1.lex.previous_batch`:** Removed `"return"` from `synonyms` (kept `"previous"`, `"prev"`, `"back"`, `"go back"`, `"prior"`, `"earlier"`). `"return"` no longer triggers `previous_batch`.
- **`l1.lex.next_batch`:** Added bare `"more"` and `"older"` to `surfaceForms` alongside existing `"show more"`, `"load more"`, `"next batch"`, `"next"`, etc.
- **`l1.lex.submit_form`:** Removed `"create"` and `"update"` from `synonyms` (preventing `createdAt`/`updatedAt` false triggers) while retaining `"submit"` to preserve `grounding/tests/lexicon-match.test.ts` and `benchmarks/form-submission.ts`.
- **Added 6 domain-neutral concepts** (zero web vocabulary): `sort_control`, `search_input`, `nav_section`, `detail_target`, `grid_container`, `record_row`.

### 2. Taxonomy, `field_alias`, and `field_projection` Facts (`taxonomy-facts.ts`)
- Added `is_a`, `has_property`, and `indicates` facts for the 6 new concepts and WS-1 observation predicates (`parsed_metric`, `parsed_date`, `parsed_duration`, `parsed_relative_time`).
- Exported `GLOBAL_FIELD_ALIAS_FACTS` (42 facts across all 13 canonical groups: `score`, `author`, `comments`, `title`, `identifier`, `published_at`, `stars`, `downloads`, `duration`, `summary`, `tags`, `level`, `resource_ref`) and included them in `GLOBAL_TAXONOMY_FACTS`. Zero web vocabulary (`url`/`href`/`link`/`html`/`dom`/`table`/`page`/`click`/`scroll`).
- Exported `GLOBAL_FIELD_PROJECTION_FACTS` (11 facts using numeric `argIndex` literals matching `planner/constraints.ts:parseFieldProjectionArgs`): `available`, `price`, `rating`, `item`, `title` (`record_title` & `item_label`), `metric` (`record_metric`), `date`, `published_at`, `duration`, `relative_time`, and included them in `GLOBAL_TAXONOMY_FACTS`. Note: avoided projecting `score`/`comments` blindly onto `record_metric` arg 1 because that would conflate distinct metric units without filtering arg 2 (`unit`).

### 3. Deep `record_owner` Propagation & Actionability Gating (`l1-rules.ts`)
- Added reusable `propagationRuleSet(...)` emitting strictly stratum-0 rules for `parsed_currency` -> `container_price`, `parsed_rating` -> `container_rating`, `parsed_metric` -> `record_metric`, `parsed_date` -> `record_date`, `parsed_duration` -> `record_duration`, and `parsed_relative_time` -> `record_relative_time`:
  - 1-hop `child_of(node, parent)` (all 6 predicates)
  - Deep `record_owner(node, group)` up to the owning `repeating_group`
  - Deep `record_owner(node, group)` + `record_member(group, row, "0")` up to the anchor `record_row` / card node (string literal `"0"`, matching WS-3 `repeating-groups.ts`)
- Added matching deep `record_owner` and anchor `record_member(..., "0")` propagation for `item_available` (`true` and `false`), so stratum-2 `container_purchasable` automatically derives on deep cards.
- Added stratum-2 `l1.rule.actionable-submit-control` gating `phrase_concept(node, "submit_form", "positive")` behind `offers_action(node, action)` (variable action name, passing `verifyKnowledgeBase` on any environment) and unknown `control_unavailable(node)`.
- Total L1 seed rules: 36 (strictly stratified across strata 0–2, zero `node_attr` additions, zero undeclared actions).

### 4. Refreshed V0 Slice in `trained-v1.json`
- `global-model-v1.test.ts:94` failed once `GLOBAL_L1_RULES` grew from 15 to 36 (`expected 25 >= 36`).
- Replaced only the `fluxiq-global-v0` slice inside `trained-v1.json` (`schema.org-curated`/`oewn-curated` facts, `oewn-curated` lexicon, `fluxiq-global-v0` rules), preserving every `schema.org-jsonld`, `oewn-yaml`, and `l1.v1.rule.*` entry intact (note `l1.v1.rule.container-date` uses distinct head `container_date`).
- Updated `metadata` counts (`factCount: 638`, `lexiconCount: 129`, `ruleCount: 46`), recomputed SHA-256 `digest` (`8697dce213676c64e69e86702387c20d3847bf6cd4e97e138d36b2572c3bf6c9`), and validated via `knowledgePackSchema.parse`.

### 5. Fixed 3 `for_each` Exhaustiveness Sites
- [`slice-builder.ts:128-134`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts#L128-L134): Added `else if (current.kind === "for_each")` calling `visit(current.source)` and `visit(current.itemGoal)`.
- [`generalize.ts:64-75,473-495`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/generalize.ts#L473-L495): Added `for_each` branch in `collectGoalInputBindings` (recursing into `source` and `itemGoal`) and in `extractGoalAtomAndVerify` (recording `source` params, delegating `goalAtom`/`verify` to `itemGoal` with outer `goal.verify` override matching `sequence`).
- [`in-memory-provider.ts:237-243`](file:///D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/knowledge-base/in-memory-provider.ts#L237-L243): Added `else if (current.kind === "for_each")` calling `visit(current.source)` and `visit(current.itemGoal)`.

### 6. Unit Tests (`global-model/tests/global-model.test.ts`)
- Extended core concept and taxonomy checks for the 6 new concepts.
- Verified `"open 'show' section, return every post with submittedDate"` triggers zero `available` and zero `previous_batch` (while `"open"` -> `open_item`, `"section"` -> `nav_section`, explicit `"in stock"`/`"available now"` -> `available`, `"previous"`/`"back"`/`"prev"` -> `previous_batch`, `"return"` -> not `previous_batch`, `"createdAt"`/`"updatedAt"` -> not `submit_form`).
- Verified `"More"`, `"older"`, `"show more"`, `"load more"`, `"next batch"` -> `next_batch`, and all 6 new neutral concepts match.
- Verified `l1.rule.actionable-submit-control` does NOT fire on non-actionable `submittedDate` label or disabled `Submit` control, and DOES fire on enabled actionable `Submit` control.
- Verified all 13 canonical `field_alias` groups (42 aliases), zero banned web aliases, and all `field_projection` facts with integer numeric `argIndex`.
- Verified end-to-end `ingestEnvironmentView` + `groundAttributeText` + `runStratifiedInference` deep `record_owner` propagation for: (a) 5-level card subtree (`card -> panel -> region -> group -> leaf`) across all 6 grounded observation types + availability + stratum-2 `container_purchasable`, and (b) paired `W = 2` multi-row grid propagating offset-1 metrics to both `grp_...` and offset-0 anchor row.

## Commands Run and Observed Results

1. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/global-model/tests/ packages/fluxiq/src/runtime/connections/chunking/tests/ packages/fluxiq/src/runtime/connections/knowledge-base/tests/` (initial run)
   - Exit 1: 7/9 files passed (35/38 tests). Failures: `global-model-v1.test.ts:94` (`expected 25 >= 36` — stale `trained-v1.json`) and 2 new tests in `global-model.test.ts` (missing `identity.idFrom` in test env helper).
2. `pnpm --filter fluxiq exec tsx -e ...` (refresh `fluxiq-global-v0` slice in `trained-v1.json`)
   - Exit 0: `updated: { assemblyMode: 'zero-llm-deterministic', sources: [ 'fluxiq-global-v0', 'schema.org-jsonld', 'oewn-yaml' ], factCount: 638, lexiconCount: 129, ruleCount: 46 } digest: 8697dce213676c64e69e86702387c20d3847bf6cd4e97e138d36b2572c3bf6c9`.
3. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/global-model/tests/ packages/fluxiq/src/runtime/connections/chunking/tests/ packages/fluxiq/src/runtime/connections/knowledge-base/tests/ packages/fluxiq/src/runtime/connections/grounding/tests/lexicon-match.test.ts` (after refresh + helper fix)
   - Exit 1: 9/10 files passed (40/42 tests), including `global-model-v1.test.ts` (4/4), `chunking/tests/` (6/6), `knowledge-base/tests/` (25/25), and `lexicon-match.test.ts` (4/4). Only failure: `EnvironmentDefinitionError: environment.invalid_id: id "test.neutral.records"`.
4. `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/global-model/tests/global-model.test.ts` (after changing id to `"test-neutral-records"`)
   - Exit 0: `Test Files 1 passed (1), Tests 7 passed (7), Duration 3.54s`.
5. `node scripts/structure-audit.mjs`
   - Exit 1: `structure-audit: 3 violation(s) across 1 rule(s).` **0 violations in owned paths** (only advisory warnings on `slice-builder.ts` 499 lines / 13 exports, `generalize.ts` 507 lines / 9 exports, `core-lexicon.ts` 451 lines, `global-model.test.ts` 414 lines, `in-memory-provider.ts` 795 lines). All 3 `FAIL [bounds-register]` entries are in parallel WS-2 files: `goal-compiler/extraction-parser.ts:194`, `goal-compiler/filter-parser.ts:179`, `goal-compiler/multi-clause-compiler.ts:132`.
6. `node --max-old-space-size=4096 packages/fluxiq/node_modules/typescript/bin/tsc --noEmit -p packages/fluxiq/tsconfig.build.json`
   - Exit 1: **0 errors in owned paths** (all 3 `for_each` files compile cleanly). Only remaining error: `packages/fluxiq/src/runtime/connections/planner/goal-check.ts:173,187,198,201` (WS-5).
7. `git status --short` (read-only) -> confirmed only owned paths were edited by this worker (other modified/untracked files belong to parallel WS-0/WS-1/WS-2/WS-3 lanes and pre-existing docs).

## Not Verified

- Did not run `pnpm --filter fluxiq build` or full `packages/fluxiq/tsconfig.json` typecheck because `planner/goal-check.ts` (outside owned paths) still fails `for_each` narrowing until WS-5 lands.
- Did not test `goal-compiler/tests/` or `grounding/tests/wsd.test.ts` (outside brief's required test list; `grounding/tests/lexicon-match.test.ts` was verified green).
- Did not verify Rust FXKM execution with the new `record_owner` rules or `trained-v1.json` (that is WS-7).
- Did not run live Chrome Lab benchmarks.

## Open Questions or Contradictions Found

1. **`submittedDate -> submit_form` cannot be suppressed cleanly within `global-model/*` alone:**
   - `normalizeText("submittedDate")` splits camelCase into `"submitted date"` and lemmatizes `"submitted"` -> `"submit"`.
   - `conceptLexiconEntrySchema` (`packages/contracts/src/connections/lexicon/concept-lexicon-entry.ts`) is `.strict()` with no context/role gating field.
   - `matchLexicon` (`packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts`) only applies `-0.05` POS penalty for display roles and never suppresses a sole curated entry (`l1.lex.submit_form`), even when `wsdContext` is provided.
   - Removing bare `"submit"` from `l1.lex.submit_form.surfaceForms` breaks `grounding/tests/lexicon-match.test.ts:47-63,98-100` (`"Cannot submit"`, `"Submitting"`) and `benchmarks/form-submission.ts:95` (`"Submit Dispatch Request"`).
   - **Recommended root-cause follow-up (WS-1 / `grounding/*`):** Gate `partOfSpeech: "verb"` matches in `lexicon-match.ts` away from camelCase/snake_case attribute identifiers and non-actionable display roles (or suppress bare verb matches when followed by a temporal/noun suffix like `date`/`at` in identifier context). Also check `l1.oewn.lex.verb.transmit_action` in `trained-v1.json`, which likewise includes `"submit"`.
2. **Pre-existing `in-memory-provider.ts` length:** `in-memory-provider.ts` is now 795 lines (5 lines below the 800-line hard limit in `structure-audit`). Any future change there should split a helper module first.
3. **WS-7 upstream `trained-v1.json` notes:** `trained-v1.json` also contains `l1.schema.lex.return_action` (`"return"` -> `return_action`), `l1.oewn.lex.verb.transmit_action` (`"submit"` -> `transmit_action`), and `l1.oewn.lex.verb.access_action` (`"open"` -> `access_action`). These do not trigger `available` or `previous_batch`, and were preserved untouched.
