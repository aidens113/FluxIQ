# Execution Report: `exec-w2-fxkm-cutover`

- **Brief:** `exec-w2-fxkm-cutover`
- **Date:** 2026-12-25
- **Status:** Done

---

## Outcome

Completed the clean, zero-backwards-compat cutover from SQLite `model-db` to Rust **`@fluxiq/fxkm`** (`global-model.fxkm`), packaged `@fluxiq/fxkm` with `dist/` exports matching `@fluxiq/contracts` and linked it into `packages/fluxiq`, implemented **`createFxkmKbQueryProvider`** directly over `@fluxiq/fxkm`, updated `inspector-api/model-db-source.ts` and `tools/knowledge-trainer/build-global-db-cli.ts` to default to `.fluxiq/models/global-model.fxkm`, and built + benchmarked the live **40.6 MiB** permissive-only `.fluxiq/models/global-model.fxkm` (`0` ConceptNet `CC BY-SA 4.0`, `0` remaining `is_a` cycles, **5/5** live synthetic benchmarks passing).

No commits or pushes performed. Only owned paths were touched.

---

## What Changed and Why

### 1. `@fluxiq/fxkm` Rust Engine & Packaging (`packages/fxkm/`, `tsconfig.base.json`, `packages/fluxiq/package.json`, `pnpm-lock.yaml`)
- **`packages/fxkm/src/layered.rs`:**
  - Fixed the `mode` / `totalCountEstimate` search cosmetic: tracks active stages (`exact`, `prefix`, `word_token`, `trigram`, `wal`) and only appends fallback modes/estimates when a fallback stage contributes new unique hits (or caller explicitly requests `*foo*` / `foo*`).
  - Added uncompacted L2.5 WAL concept scanning in `search`, `lookup_lexicon_by_concept`, `get_all_rules`, and `is_predicate_sparse_or_absent`.
  - Exposed `extras_json` on `FactResult`, `extras` on `upsert_fact`/`tombstone_fact`, `negates`/`synonyms`/`metadata_json` on `upsert_lexicon`, and real SHA-256 build digests (`l1_digest_hex`, `l2_digest_hexes`, `l2_5_base_digest_hex`) on `StoreStats`.
  - Added `#[serde(rename_all = "camelCase")]` on `LexiconResult` after the live `global-model.fxkm` probe caught `lookup_lexicon_by_tokens` emitting snake_case while `#[napi(object)]` `lookup_lexicon_by_concept` emitted camelCase.
  - Updated `get_item_detail` for facts/lexicon to include `extrasJson`, `partOfSpeech`, `matchWeight`, `negatesConcepts`, and `synonyms`.
- **`packages/fxkm/src/facts.rs`:**
  - Added dense-predicate sentinel (`len = NONE_U32`) in `[S4]` `sparse_pred_meta` and `sparse_pred_count(pred)` returning `Some(0)` for absent predicates, `Some(len)` for sparse predicates (`<=4096`), and `None` for dense predicates (`>4096`). Root cause caught by `model-db.test.ts`: rule-trigger predicate symbols (e.g., `control_unavailable`) exist in `[S1]` without facts in `[S4]`, so previously `is_predicate_sparse_or_absent` falsely returned `false` and K3 failed closed to `knowledge_gap`.
- **`packages/fxkm/src/lexicon.rs`:** Indexed `synonyms` alongside `surface_forms` tokens in `[S5]`.
- **`packages/fxkm/src/reader.rs`:** Added `FxkmFile::digest_hex()`.
- **`packages/fxkm/src/lib.rs` & `packages/fxkm/src/types.ts`:** Exposed `extrasJson`, `l1DigestHex`, `l2DigestHexes`, `l25BaseDigestHex`, `lookupLexiconByConcept`, `getAllRules`, `isPredicateSparseOrAbsent`, optional `extrasJson` on `tombstoneFact`, and unified `FxkmLexiconEntry` to canonical camelCase.
- **`packages/fxkm/src/bin/fxkm-bench.rs`:** Updated `upsert_fact` call for the new `extras` parameter.
- **`packages/fxkm/src/tests/fxkm.test.ts`:** Added assertions verifying `exact.mode === "exact"` and `exact.totalCountEstimate === 1`.
- **`packages/fxkm/tsconfig.build.json`, `packages/fxkm/package.json`, `packages/fxkm/.gitignore`:** Configured `tsc -p tsconfig.build.json` + `rewrite-declaration-imports.mjs dist` emitting `./dist/index.js` + `./dist/index.d.ts`, updated `exports["."]`, and ignored `/dist` + `*.tsbuildinfo`.
- **`tsconfig.base.json`, `packages/fluxiq/package.json`, `pnpm-lock.yaml`:** Added `"@fluxiq/fxkm": ["packages/fxkm/src/index.ts"]` and `"@fluxiq/fxkm": "workspace:*"`; ran `pnpm install --offline` (Junction verified at `packages/fluxiq/node_modules/@fluxiq/fxkm`).

### 2. Clean Cutover of `packages/fluxiq/src/framework/persistence/automation/connections/model-db/`
- **Deleted obsolete SQLite files:** `schema.ts`, `search.ts`, `subgraphs.ts`, `incremental-writer.ts`.
- **Rewrote / added:**
  - `types.ts`: Preserved `LayeredModelDatabase`, `ModelDbMeta`, `ModelDbSearchQuery`, `ModelDbSearchResult` (added optional `totalCountEstimate`, `isTruncated`, `mode`, `elapsedUs`), `ModelDbWriter` (added `compact()`), `ModelDbReader`, plus `getNativeStore()`.
  - `indexing.ts`: Removed `schema.ts` import, added `RULE_TRIGGER_KIND` and `extractRoleSplitRuleTriggers` for `[S6]`.
  - `codec.ts`: Lossless contract <-> FXKM encoders/decoders (multi-arg/non-string facts preserved via `extrasJson`), graph node/edge mappers, `findRuleRecordById` fallback over RAM-cached `[S6]` rules, `buildMetaFromFxkmStats`, `buildLayeredStatsFromFxkm`, and `resolveWorkspaceDirPath`.
  - `writer.ts`: `writeKnowledgePackToModelDb` via streaming Rust builder + `openModelDbWriter` backed by L2.5 WAL (`upsert*`, `tombstone*`, `compact()`).
  - `reader.ts` & `layered-db.ts`: Zero-copy `mmap` single-layer and multi-layer (`L1 + L2[] + L2.5`) wrappers with zero SQLite dependency and no silent hardcoded `limit` defaults (`bounds-register` clean).
  - `slice-builder.ts` & `fxkm-kb-provider.ts`: Split pure slice/goal helpers from `createFxkmKbQueryProvider(db)` (keeping both files well under the 800-line limit). Implements `KBQueryProvider` directly over `@fluxiq/fxkm`: epoch-cached ISO 4217 currency symbols & RAM-resident `[S6]` `FactRule`s, single batched `lookupLexiconByTokens`, role-split `lookupRulesByTriggers`, unbudgeted `action_alias` / `action_risk` & `is_a` closures, exact bound rule-body lookups, K3 fail-closed `SliceManifest`, and O(1) `checkIsA` via `[S7]`.
  - `index.ts`: Clean FXKM barrel exporting `createFxkmKbQueryProvider` and all contracts.
  - `tests/model-db.test.ts`: Removed `// @fluxiq-test-group real-sql` and `sqlite3`; covers 3-layer `.fxkm` precedence + semantic-key dedup + 4-arg extras + rule override + `[S9]` provenance + exact/prefix/trigram search + landmarks/neighborhoods + L2.5 WAL upsert/tombstone/compact/reopen + 10k-fact `<1 ms` median lookup + all 5 synthetic benchmarks live via `createFxkmKbQueryProvider` + `runSymbolicSliceLoop`.

### 3. Inspector & Global Model Builder CLI
- **`packages/fluxiq/src/runtime/connections/inspector-api/model-db-source.ts`:** Default path updated to `.fluxiq/models/global-model.fxkm`.
- **`tools/knowledge-trainer/build-global-db-cli.ts`:** Default path updated to `.fluxiq/models/global-model.fxkm` (strictly permissive-only default, `cyclesQuarantined: true`), staging `.fxkm`, and added `isSubtypeOracle`, `searchExact`, `searchPrefix`, `searchTrigram`, and `landmarks` latency probes.

---

## Commands Run and Observed Results

1. **Rust tests, native `.node` build, TS `dist/` build, Node integration test (`packages/fxkm/`):**
   - `cargo test --release --no-default-features` -> `2 passed; 0 failed` (`0.04s`).
   - `npm run build:native` -> exit 0, `Copied target\release\fxkm.dll -> native\fxkm.win32-x64.node`.
   - `tsc -p tsconfig.build.json` + `rewrite-declaration-imports.mjs dist` -> exit 0.
   - `node --experimental-transform-types --test src/tests/fxkm.test.ts` -> `1 pass; 0 fail` (`exact.mode === "exact"`, `exact.totalCountEstimate === 1`).
2. **Workspace link:**
   - `pnpm install --offline` -> exit 0 (`Done in 40.6s`); `packages/fluxiq/node_modules/@fluxiq/fxkm` -> `Junction` to `packages/fxkm`.
3. **Global Model `.fxkm` build (cached permissive inputs, $0.00, 0 LLM calls):**
   - `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> exit 0 (`27s`):
     - Output: `.fluxiq/models/global-model.fxkm` (`42,590,648` B = **`40.6 MB`**, down from `253.3 MB` SQLite = **`6.24x` smaller**).
     - License profile: `permissive-only (Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x)`; ConceptNet skipped.
     - Totals: `202,955` facts, `112,434` lexicon entries, `59` rules (`1,892` dup facts, `13` dup lex, `15` dup rules merged).
     - `is_a` cycle filter: `121,329` `is_a` facts, `0` self-loops, `2,922` cycle edges quarantined (`8` SCCs before, largest `3,251`), **`0` remaining cycles**.
     - Static Verifier: `ok (0 errors)`.
     - Timings: `downloadSourceInputs=165 ms`, `parse=8,013 ms`, `mergeCycleFilterAndDigest=9,462 ms`, `writeStagedFxkm=2,176 ms`, `coldOpenMmap=1 ms`, `lookupProbes=285 ms`, `promoteVerifiedFxkm=3 ms`.
     - 200-run JS->Rust median latencies: `isSubtypeOracle=0.001 ms`, `isAByArg0=0.011 ms`, `lexiconByTokens=0.060 ms`, `searchTrigram=0.060 ms`, `factsForConcept=0.064 ms`, `searchPrefix=0.070 ms`, `searchExact=0.071 ms`, `rulesByTriggers=0.249 ms`, `landmarks=0.709 ms`.
     - Reasoning-core 5-env benchmark: `5/5 PASS`, median decision `1.432 ms`, `0` LLM calls.
4. **Live `createFxkmKbQueryProvider` 5-environment benchmark against `.fluxiq/models/global-model.fxkm` + L2 `.fxkm`:**
   - `LIVE_COLD_OPEN_MS: 2.229` (2 layers, `42,660,720` B combined).
   - `catalog-store-a`: `status=achieved`, `steps=4`, `medianDecisionMs=1.437`, `totalWallMs=523.579`.
   - `catalog-store-b`: `status=achieved`, `steps=4`, `medianDecisionMs=0.864`, `totalWallMs=507.941`.
   - `auth-detour-portal`: `status=achieved`, `steps=4`, `medianDecisionMs=8.626`, `totalWallMs=483.308`.
   - `form-submission`: `status=achieved`, `steps=5`, `medianDecisionMs=3.517`, `totalWallMs=742.115`.
   - `paginated-directory`: `status=achieved`, `steps=6`, `medianDecisionMs=1.400`, `totalWallMs=678.863`.
   - `SEARCH_EXACT_MUG`: `38.0 us` (`mode="exact+prefix"`, `totalCountEstimate=11`, `isTruncated=false`).
   - `SEARCH_TRIGRAM_ING` (`*ing*`): `38.5 us` (`mode="trigram"`, `totalCountEstimate=5071`, `isTruncated=true`).
   - `LANDMARKS_US`: `428.8 us` (`64` nodes, `256` edges).
   - `IS_SUBTYPE_MUG_ENTITY=true`, `IS_SUBTYPE_MUG_VESSEL=true`.
   - Verified both `lookupLexiconByTokens(["mug"], 1)` and `lookupLexiconByConcept("USD", 1)` return identical camelCase shapes (`surfaceForms`, `partOfSpeech`, `evidenceGrade`, `matchWeight`, `negatesConcepts`).
5. **Targeted vitest suite:**
   - `pnpm exec vitest run packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/model-db.test.ts packages/fluxiq/src/runtime/connections/inspector-api/tests/service.test.ts tools/knowledge-trainer/full-global/tests/` -> **`9 passed (9)` test files, `32 passed (32)` tests** (`18.98s`, `model-db.test.ts` 4/4 in `528ms`).
6. **Typecheck & structure audit:**
   - `node scripts/typecheck-changed.mjs` -> **0 errors** in any owned file (`model-db/**`, `fxkm/**`, `inspector-api/**`, `build-global-db-cli.ts`). Unrelated errors printed only in `src/framework/automation-service/service/fluxnode/symbolic/` (parallel worker `exec-w2-fluxnode-symbolic-wire`).
   - `node scripts/structure-audit.mjs` -> **0 violations** in any owned file (only pre-existing `FAIL [working-docs]` for `docs/working/README.md`).

---

## Not Verified

- Full `pnpm build` / `pnpm check` / `pnpm test` across the monorepo (parallel Wave 2 workers have in-flight edits outside our owned paths).
- Live panel HTTP/browser UI hitting `inspector-api/model-db-source.ts` against `.fluxiq/models/global-model.fxkm`.
- 100M / 1B scale runs or non-Windows native addon builds (`darwin-*`, `linux-*`).
- Legacy `.fluxiq/models/global-model.sqlite` was left untouched (gitignored).

---

## Open Questions / Follow-Ups

1. **JS-side `analyzeText` overhead in `fxkm-kb-provider.ts`:** With 112k lexicon entries mounted, `totalWallMs` per 4–6 step scenario is `483–742 ms` (~`100–120 ms`/step) largely due to JS re-running `analyzeText` over every candidate lexicon entry returned by `lookupLexiconByTokens`. Pre-storing normalized/lemmatized phrase tokens in `[S5]` or pushing multi-word phrase matching into Rust will cut `materializeWorkingSet` to `<2 ms`/step in M3b.
2. **Pre-existing `docs/working/README.md` drift:** Needs `pnpm structure:baseline` from the lead supervisor once Wave 2 completes.
3. **Optional `global-model.sqlite` cleanup:** `.fluxiq/models/global-model.sqlite` (253 MB, gitignored) can be deleted once the supervisor verifies the cutover.
