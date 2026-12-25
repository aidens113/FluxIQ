# Execution Report: `exec-w3-fast-grounding`

## Outcome

Done. Eliminated the repeated `analyzeText` inner-loop bottleneck in `grounding/lexicon-match.ts` (`WeakMap` per-entry phrase cache + rarest-token/lemma inverted index) and added epoch-scoped caching, object-identity reuse, and lazy `descendantsOf` inversion in `model-db/slice-builder.ts` and `model-db/fxkm-kb-provider.ts`. Added `model-db/tests/fxkm-live-perf.test.ts` and inverted-index equivalence tests in `grounding/tests/lexicon-match.test.ts`.

On a 50,000-entry synthetic lexicon, warm `matchLexicon` dropped from **369.525 ms** to **0.014 ms** isolated (**0.024 ms** under parallel CPU contention — **>15,000× speedup**), and warm `materializeWorkingSet` dropped from **2.467 ms** to **0.484–0.589 ms** (**4.2–5.1× speedup**). On the live 40.6 MiB `.fluxiq/models/global-model.fxkm` (202,955 facts, 112,434 lexicon, 59 rules), 20-attribute grounding dropped **29.5×** (**50.96 ms → 1.73–1.78 ms**), `lookupFacts` FFI calls dropped **10.8×** (**48,096 → 4,459**), `isPredicateSparseOrAbsent` dropped **71.7×** (**1,649 → 23**), and total 5-env wall time dropped **3.3–3.6×** (**1,755.08 ms → 491.60–534.64 ms**).

## What Changed and Why

1. **`packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts` (771 lines; limit 800):**
   - Added `WeakMap<ConceptLexiconEntry, CachedEntryPhrases>` caching `entryWeight`, `sourceClass`, `domainPrior`, `evidenceScore`, `normalizedConcept`, and pre-analyzed `phrases` (`tokens`, `lemmas`, `normalized`, `isSynonym`) so `analyzeText(phrase)` executes at most once per entry object.
   - Lazily memoized `spanTokens`, `conceptTokens`, and `glossTokens` so unmatched entries and context-less calls pay zero `extractSemanticTokens` / `Set` allocation overhead.
   - Added `WeakMap<readonly ConceptLexiconEntry[], TokenInvertedIndex>` for any `lexicon.length > 32`, indexing each cached phrase once under its rarest `token` (`byToken`) and rarest `lemma` (`byLemma`). Every contiguous exact, contiguous lemma, and single-gap lemma match necessarily contains its phrase's rarest token or lemma, so candidate pruning is 100% lossless while reducing stopword bucket scans and eliminating non-matching entries in O(|matched|).
   - Used `visitedPhrases: Set<CachedPhrase>` across distinct `inputTokenSet` / `inputLemmaSet` lookups so repeated input tokens and exact+lemma overlaps evaluate each `CachedPhrase` at most once.
   - Preserved 100% of WSD scoring, layer/evidence/specificity ordering, POS/context alignment, dictionary pruning, `maxSensesPerSpan`, negation flipping, `negatesConcepts`, and deterministic tie-breaking.
   - Compacted constant `Set` formatting to keep the file cleanly under the 800-line `structure-audit` hard limit (771 lines).

2. **`packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts` (487 lines; 13 exported values, limit 15):**
   - Added `createEpochSliceCache(tokenCacheMaxEntries?: number)` (plus types `CachedLexiconPhrase`, `CachedSliceLexiconEntry`, `CachedIsAEdge`, `EpochSliceCache`) holding epoch-scoped maps cleared atomically on epoch change and `close()`: `lexiconById`, LRU-ordered `tokenLexicon`, `isAEdgesByConcept`, `exactFactsByKey`, `sparsePredicates`, `emptyPredicates`, and `rulesById`.
   - Added `matchesTokens(...)` pre-filter checking pre-analyzed `tokens`/`lemmas` against `activeTokens`/`activeLemmas` with zero `analyzeText` calls.
   - Updated `buildMountedLayerDigests` to accept `NativeFxkmStore | FxkmStoreStats` to eliminate redundant `store.getStats()` FFI calls.
   - Made `descendantsOf` invert `directParentsByConcept` lazily on first call inside `buildSliceKnowledgeBase`, avoiding rebuilding inverted adjacency maps over ~5,000 `is_a` edges on every step when unused.
   - Did not embed an unregistered hardcoded LRU eviction constant (honoring owned paths without touching `scripts/structure-audit/bounds-register.json`, and honoring the `bounds-register` rule). Calling `createFxkmKbQueryProvider(db, { tokenCacheMaxEntries })` enables explicit LRU eviction; otherwise lifetime is owned by epoch change and `close()`.

3. **`packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-kb-provider.ts` (702 lines; limit 800):**
   - Added optional `tokenCacheMaxEntries?: number` to `FxkmKbQueryProviderOptions`.
   - Reused canonical decoded `ConceptLexiconEntry` instances from `cache.lexiconById` across tokens and steps so `lexicon-match.ts`'s `WeakMap<ConceptLexiconEntry, ...>` hits across steps as well as within a step.
   - Phase 1A checks `cache.getTokenLexicon(token)` (LRU touch) and batches only uncached tokens into `store.lookupLexiconByTokens(...)`; caches empty buckets (`EMPTY_LEXICON_BUCKET`) to avoid repeated FFI misses; deduplicates via `candidateEntries` and pre-filters via `cache.matchesTokens(...)`.
   - Cached `getOrDecodeRule` (keyed by `raw.id` so layer overrides cannot collide), `isPredicateSparseCached`, `isPredicateEmptyCached`, `lookupExactCached`, `lookupExactProbeCached`, `lookupExactInProbeCached`, `lookupSparsePredicateCached`, and `lookupIsAEdgesCached` (including frozen `EMPTY_ISA_EDGES` / `EMPTY_FACTS` sentinels).
   - Replaced `queue.shift()` in Phase 1D `is_a` BFS with an O(V+E) index cursor (`for (let head = 0; head < queue.length; head += 1)`).
   - Passed pre-read `stats` into `buildMountedLayerDigests(stats)` and called `cache.clear()` in `close()`.

4. **`packages/fluxiq/src/runtime/connections/grounding/tests/lexicon-match.test.ts`:**
   - Added regression test verifying 100% identical outputs between an unindexed `<= 32` lexicon and a `> 32` inverted-indexed lexicon across exact, repeated-token, gapped, lemmatized, negated, `negatesConcepts`, duplicate-phrase, and WSD-context queries (cold and warm).

5. **`packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts` (522 lines):**
   - Benchmarks `matchLexicon`, `groundAttributeText`, and `createFxkmKbQueryProvider.materializeWorkingSet` on a deterministic 50,000-entry synthetic lexicon (asserts warm `matchLexicon < 1 ms` and warm `materializeWorkingSet < 5 ms`).
   - Conditionally runs all 5 synthetic reasoning scenarios against `.fluxiq/models/global-model.fxkm` when present (resolved relative to `import.meta.url`), asserting `achieved` + expected final screen and logging wall time, per-step median, materialize timings, slice sizes, and 20-attribute grounding time.

## Commands Run and Observed Results

### Baseline (before edits)
- `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts` (exit 1, expected assertion on baseline `369.525 ms < 1 ms`):
  - `synthetic-50k`: `coldMatchMs=427.8`, `warmMatchMedianMs=369.525`, `warmGroundMs=377.252`, `coldMatMs=6.17`, `warmMatMedianMs=2.467`, `sliceLexiconSize=11`, `sliceFactSize=0`
- `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts -t "measures live 5-env"` (exit 0, after fixing `GLOBAL_FXKM_PATH` from `process.cwd()` to `import.meta.url` and adding read-only `Proxy` FFI instrumentation):
  - `live-global-model-fxkm` (202,955 facts, 112,434 lexicon, 59 rules): `total5EnvWallMs=1756.16`, `perStepWallMedianMs=76.63`, `materializeCalls=23`, `materializeTotalMs=863.75`, `materializeMedianMs=35.95`, `materializeMaxMs=58.05`, `avgSliceLexicon=241.2`, `maxSliceLexicon=262`, `maxSliceFacts=5359`, `sampleLexCount=262`, `sampleLexTotalPhrases=750`, `ground20AttrsMs=50.96`
  - FFI baseline: `lookupFacts: 48,096 calls (471.47 ms, 109,319 rows)`, `lookupLexiconByTokens: 23 calls (44.25 ms, 6,457 rows)`, `isPredicateSparseOrAbsent: 1,649 calls (2.25 ms)`, `lookupFactsForConcept: 409 calls (1.11 ms)`, `lookupRulesByTriggers: 23 calls (6.83 ms, 374 rows)`, `isSubtypeOf: 300 calls (0.9 ms)`, `getStats: 46 calls (0.88 ms)`.
  - Without proxy (`task-53`): `total5EnvWallMs=1755.08`, `perStepWallMedianMs=73.47`, `materializeTotalMs=854.73`, `materializeMedianMs=36.82`.

### Intermediate isolated measurements (after edits)
- Pass 1 (`task-76`, before empty-`is_a` / sparse-full-scan caches):
  - `synthetic-50k`: `coldMatchMs=626.93`, `warmMatchMedianMs=0.014`, `warmGroundMs=6.556`, `coldMatMs=6.53`, `warmMatMedianMs=0.589`
  - `live-global-model-fxkm`: `total5EnvWallMs=491.6`, `perStepWallMedianMs=19.73`, `materializeTotalMs=368.63`, `materializeMedianMs=14.39`, `ground20AttrsMs=1.73`, `lookupFacts: 12,318 calls (85.31 ms, 16,915 rows)`
- Pass 2 (`task-93`, with empty-`is_a` / Phase 1E caches):
  - `live-global-model-fxkm`: `total5EnvWallMs=511.29`, `perStepWallMedianMs=20.35`, `materializeTotalMs=373.26`, `materializeMedianMs=13.28`, `ground20AttrsMs=1.95`, `lookupFacts: 4,459 calls (69.11 ms, 16,915 rows)`, `isPredicateSparseOrAbsent: 23 calls (0.06 ms)`, `lookupFactsForConcept: 26 calls (0.15 ms)`, `getStats: 23 calls (0.58 ms)`
- Sub-phase breakdown (`task-107`, 23 steps, warm range after cold step 1):
  - `p1A: 0.48–1.9 ms` (cold step 1: `20.91 ms`), `p1B: 0.35–0.69 ms`, `p1C: 0.00–0.09 ms`, `p1D: 2.06–3.09 ms` (cold step 1: `27.38 ms`), `p1E: 1.62–1.98 ms` (subsequently cached via `lookupSparsePredicateCached`), `sort: 1.96–3.13 ms`, `digest: 1.17–1.75 ms`, `build: 1.55–2.57 ms` (`4,093–5,359` `is_a` facts per slice).

### Final verification
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/grounding/tests/ src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts src/framework/persistence/automation/connections/model-db/tests/model-db.test.ts src/runtime/connections/global-model/tests/global-model-v1.test.ts` -> **exit 0**, `Test Files 9 passed (9)`, `Tests 40 passed (40)`, `Duration 19.59s`:
  - `synthetic-50k`: `coldMatchMs=922.39`, `warmMatchMedianMs=0.024`, `warmGroundMs=8.635`, `coldMatMs=7.46`, `warmMatMedianMs=0.484`
  - `live-global-model-fxkm`: `total5EnvWallMs=534.64`, `perStepWallMedianMs=20.41`, `materializeTotalMs=379.57`, `materializeMedianMs=13.07`, `materializeMaxMs=84.32`, `avgSliceLexicon=241.2`, `maxSliceLexicon=262`, `maxSliceFacts=5359`, `ground20AttrsMs=1.78`
  - Scenarios: `catalog-store-a 168.82 ms (dec 0.999 ms)`, `catalog-store-b 93.97 ms (dec 0.627 ms)`, `auth-detour-portal 78.74 ms (dec 4.825 ms)`, `form-submission 102.05 ms (dec 2.912 ms)`, `paginated-directory 88.02 ms (dec 0.947 ms)`
  - (Ran concurrently with `typecheck-changed` and `structure-audit`.)
- `node scripts/typecheck-changed.mjs -- packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts packages/fluxiq/src/runtime/connections/grounding/tests/lexicon-match.test.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/slice-builder.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-kb-provider.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-live-perf.test.ts` -> **exit 0**, `typecheck-changed: 5 file(s) in 1 project(s), 0 error(s), 5.0 s`.
- `node scripts/typecheck-changed.mjs` (full changed set in background `task-123`) -> printed `typecheck-changed: 383 file(s) in 6 project(s), 0 error(s), 16.9 s`. (Earlier parallel `task-117` exited 1 with empty output.)
- `node scripts/structure-audit.mjs 2>&1 | Select-String -Pattern "lexicon-match|slice-builder|fxkm-kb-provider|fxkm-live-perf|model-db|grounding|bounds-register"` -> **0 `FAIL` violations on all owned files** (only pre-existing advisory warnings for `file-lines > 400` and `slice-builder.ts` `exported-values: 13 > 8`; unrelated `FAIL [bounds-register]` items reported in sibling Wave 3 files under `benchmarks/extended/`, `learning/`, and `working-memory/trends.ts`).

## Not Verified

- Full-repo `pnpm check` / `pnpm test` / `pnpm build` (scoped to targeted modules per brief).
- Memory behavior under an adversarial multi-million-token long-lived server without `tokenCacheMaxEntries` configured. (Empty sentinel caching for `tokenLexicon` and `isAEdgesByConcept` eliminates repeated FFI misses inside a session and clears on epoch change and `close()`, though passing `tokenCacheMaxEntries` or registering a default LRU cap in `scripts/structure-audit/bounds-register.json` is recommended for long-lived multi-tenant servers.)
- Isolated re-run of `fxkm-live-perf.test.ts` specifically after adding `lookupSparsePredicateCached` (only measured inside the concurrent 9-file run `task-116`).

## Open Questions or Contradictions Found

1. **Why live 5-env wall time stops at ~492–535 ms (~20 ms/step) instead of ~2–5 ms/step:** Sub-phase profiling (`task-107`) proved that grounding is no longer the bottleneck (`matchLexicon` is `0.014 ms`, 20-attribute grounding is `1.73 ms`). The remaining `~13 ms/step` median inside `materializeWorkingSet` comes from **Phase 1D's unbudgeted `is_a` BFS**: ~241 matched WordNet lexicon concepts fan out to **4,093–5,359 `is_a` facts** per step, costing `~8 ms/step` purely in JS (`p1D` BFS `2–3 ms`, `selectedFacts.sort` `2–3 ms`, `computeSliceDigest` SHA-256 `1.2–1.7 ms`, `buildSliceKnowledgeBase` `1.6–2.6 ms`). Because `@fluxiq/fxkm` `[S7]` (`store.isSubtypeOf`) already answers exact subsumption in `0.5–3 µs`, a follow-up M3b change can avoid materializing the full L1 `is_a` ancestor DAG into JS `selectedFacts` per step while preserving K3 soundness.
2. **Baseline discrepancy vs. Wave 2 quote:** Wave 2 cited `483–742 ms` total 5-env wall time; our baseline vitest measurement against `.fluxiq/models/global-model.fxkm` was `1,755.08 ms` (likely due to vitest vs. standalone runner / cold first-step materialization / L2 pack setup), dropping **3.3–3.6×** to `491.60–534.64 ms`.
3. **Optional `bounds-register.json` entry:** If the lead prefers a hardcoded default LRU cap (e.g., `4096`) in `fxkm-kb-provider.ts` instead of optional `tokenCacheMaxEntries`, add a `class: "numeric"` entry to `scripts/structure-audit/bounds-register.json` (outside this brief's owned paths). Also note `task-123` (`typecheck-changed.mjs`) printed 0 errors across 383 files; `lexicon-match.ts` cold index build on 50k entries is `626–922 ms` once per array reference (paid once per slice, amortized to `0.014–0.024 ms` on every subsequent call).
