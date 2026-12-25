# Iteration 2: Core Rust / FXKM P0 Performance, Duplicate `idFrom`, and `getStats()` Fixes

## Outcome

All three assigned P0 Core Rust/FXKM bugs (plus one bonus `wire.rs` `u16` `runner_ups` overflow bug exposed by the 5,500-node real-pack test) are fixed at the root cause, rebuilt cleanly into `packages/fxkm/native/fxkm.win32-x64.node`, and verified with Rust unit tests, `@fluxiq/fxkm` Node tests, and `model-db/tests/` Vitest suites.

- **Rust `decide_full_ir` scaling (5,500 nodes, real `global-model.fxkm` + `env-web.fxkm`):**
  - Baseline (Iter 1): `N=400` took `6,255.6 ms`; `osrs-wiki-quests` (`2,301` nodes) took `151,748.3 ms`; `mdn-array-drilldown` (`5,426` nodes) hung past `300,000 ms`.
  - After (Iter 2, `FXKM_PROFILE=1` release runs):
    - `N=400` warm (label / price edit): **`0.403 ms` / `0.356 ms`** (`cold = 18.2 ms`).
    - `N=1,000` warm (label / price edit): **`0.929 ms` / `0.621 ms`** (`cold = 40.3 ms`).
    - `N=2,301` warm (label / price edit): **`1.891 ms` / `1.205 ms`** (`cold = 81.2 ms`).
    - `N=5,500` dense commerce stress warm (label / price edit): **`4.836 ms` / `3.375 ms`** (`cold = 202.4 ms`).
    - `N=5,500` doc-style warm (label / price edit): **`3.548 ms` / `4.475 ms`** (`cold = 111.8 ms`).
    - `fxkm-iter2-regressions.test.ts` (5,500 nodes against real L1 + `env-web.fxkm` v2): **`warmRustDecisionUs = 5,302` (`5.302 ms`)**, `coldRustDecisionUs = 280,466` (`280.5 ms`), winner `"web.trans.read-list-extract"`.
- **Duplicate `idFrom` node ID divergence:** Fixed in `fxkm-runtime-session.ts`. Duplicate nodes now share the view's real `baseCounts` and `usedIds` maps with a collision-free length-prefixed cache key, matching `mintDeterministicNodeId` exactly for 2, 3+, secret, and delimiter-containing duplicate nodes.
- **`modelDb.getStats()` reporting zeros for L2 / L2.5 packs:** Fixed in `layered.rs`, `lib.rs`, `packages/fxkm/src/types.ts`, and `model-db/codec.ts`. Live `env-web.fxkm` now reports `factCount: 826, lexiconCount: 106, ruleCount: 184, symbolCount: 482, fileSizeBytes: 586208, formatVersion: 2`.
- **Bonus P0 caught by 5,500-node real-pack test (`runner_ups` wire overflow):** On 5,500 nodes, `plan_step` emitted >65,535 duplicate `Outranked` `RunnerInfo` entries; `wire.rs` truncated the header count to `u16` while writing all records and aux strings, causing a **25.6 MB** corrupted frame and garbage `winnerRuleId`. Fixed by deduplicating `(rule_idx, reason, failed_clause, detail)` in `pack_runners` and synchronizing header/record/aux counts with `rc = frame.runner_ups.len().min(u16::MAX as usize)` in `wire.rs`.

## What Changed and Why

### 1. `packages/fxkm/src/runtime/engine.rs` & `packages/fxkm/src/runtime/ground_match.rs` & `packages/fxkm/src/runtime/session.rs`
- **Root causes of the `~O(N^2.15)` blow-up:**
  1. `StepWorld::collect_matching_assertions` performed unindexed linear scans over `l3_by_pred`, `derived_by_pred`, and `extra_by_pred` on every binding row (`O(N^2)` per join, `O(N^3)` on 3-clause rules).
  2. `eval_clauses` deduplicated matched assertion buckets using linear `buckets.iter_mut().find(...)` (`O(M^2)`).
  3. `l1.full.rule.container-unit-dimension` and `l1.full.rule.convertible-unit-pair` joined `unit_of` / `unit_conversion` against `parsed_count(node, count, unit)` with only `arg2` (`unit`) bound — creating a 34x latency cliff between `N=1,000` and `N=2,301` without a `by_arg2` index.
  4. `unify_args` cloned `BTreeMap<String, TermVal>` on every failed row, and `eval_clauses` cloned `Assertion.args` solely to hash bucket keys.
  5. `ground_attribute_rich` expanded and emitted every L1 WordNet synset (`141,397` entries) and `text_tokens` / `node_parent` rows even though zero active rules reference `text_tokens` or `node_parent`, and zero active rules use a variable in `phrase_concept`'s concept position (64 literal concepts across all 269 mounted rules).
  6. `StepWorld::build_l3_index_into` and `run_fact_rules` rebuilt and re-evaluated all 5,500 nodes and all 218 `FactRule`s on every single 1-node warm edit.
- **Structural fixes applied (zero nodes dropped, zero data capped, zero `unsafe`):**
  - Added `IdentityU64Hasher` / `U64HashMap` / `U64HashSet` and zero-per-key-allocation intrusive CSR `FlatIdx` + `PredTable` with lazy `(arg0)`, `(arg1)`, `(arg2)`, `(arg0, arg1)`, and `(arg1, arg2)` indexes.
  - Added dynamic cardinality-based clause ordering in `eval_clauses`, `O(1)` `U64HashMap` bucket dedup for `len > 16`, two-pass zero-clone `unify_args_with_kb`, inline `bucket_key_for_args`, and indexed `resolve_node_field`.
  - Added exact compiler-style `RuleDemand::from_rules_and_goal` (cached per `(synced_wal_epoch, goal_handle)` in `session.rs`, bumping `lex_epoch` when demand changes). Automatically disables filtering if any rule or goal uses a variable in `phrase_concept` arg1 or references `text_tokens` / `node_parent` / `parsed_*`. Keeps `negates_concepts` intersecting demand and always keeps `"available"`.
  - Added fast case-insensitive negation trigger pre-check, `HashSet` token/lemma dedup, and first-token membership filtering in `ground_match.rs`.
  - Added `alive: bool` tombstones to `Assertion`, incremental `StepWorld::sync_l3_index` (re-indexing only `dirty_nodes` + `removed_slots` with exact `(pred_hash, attr_key, concept)` row-signature diffing), per-rule `derived_rows_by_rule`, per-rule `seen_rule` dedup (preventing cross-rule retraction loss), and exact per-node seeding (`derived_rows_by_rule_seed`) for positive `nodeId`-rooted `FactRule`s. Rollback invalidates `step_scratch.index_valid = false`.
  - Added `session_full_ir_5500_nodes_scales_linearly_and_incremental_matches_full_reset` test in `session.rs` asserting semantic transitions (`Act -> KnowledgeGap -> Act`) and `<15 ms` warm latency on 5,500 nodes.

### 2. `packages/fxkm/src/runtime/wire.rs` & `engine.rs` (`pack_runners`)
- Collapsed duplicate `(rule_idx, reason, failed_clause, detail)` entries in `pack_runners` (preserving the highest-scored entry per unique rule/reason/clause/detail).
- Clamped `rc = frame.runner_ups.len().min(u16::MAX as usize)` consistently across header, record loop, and aux loop in `encode_step_decision_with_aux` (and clamped `derivations.len()` header similarly).

### 3. `packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts`
- Replaced the broken `fallbackCounts = new Map()` and `new Map()` calls in `mintCachedNodeId` with a shared `baseCounts` / `usedIds` flow backed by `{ baseDigest, nodeId }` cache entries and a collision-free length-prefixed `buildIdCacheKey`.
- On any duplicate `idFrom`, prefix collision, or secret attribute node, delegates directly to `mintDeterministicNodeId(environment, node, baseCounts, usedIds)` with the view's real shared maps.
- **Note on `isAttrAllowedOnWire` (`fxkm-runtime-session.ts:146-148`):** Left `isAttributeExposedToReasoner(decl) && decl.showToModel !== false` unchanged because `fxkm-runtime-parity.test.ts` explicitly asserts that `{ weight: 1, showToModel: false }` is NOT encoded onto Rust wire bytes, even though `declaration.ts` JSDoc says `exposeToReasoner` defaults to `true` when `showToModel` is `false`. Flagged below as an explicit contradiction for lead decision.

### 4. `packages/fxkm/src/layered.rs`, `lib.rs`, `types.ts`, and `model-db/codec.ts`
- Added `LayerFileStats` (`sym_count`, `fact_count`, `lex_count`, `rule_count`, `file_bytes`, `digest_hex`, `format_version`) and `l2_layer_stats`, `l1_file_bytes`, `l1_format_version`, and `l2_5_base_*` fields to `StoreStats` / `FxkmStoreStatsJs` / `FxkmStoreStats`.
- Updated `buildMetaFromFxkmStats` and `buildLayeredStatsFromFxkm` in `codec.ts` to populate exact per-layer counts/sizes (including immutable L2.5 `.fxkm` files appended to `l2Paths` by `layered-db.ts`) and include L2 + L2.5 base in `totalFacts`, `totalLexicon`, `totalRules`, and `totalSymbols`.

### 5. `packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-iter2-regressions.test.ts`
- Added tests covering: (a) duplicate `idFrom` collision resolution + `resolveClientRef` parity with `ingestEnvironmentView` (including 4-way duplicates, secret node, and `\u0001` delimiter strings across cold and cached steps), (b) layered L1 + L2 + L2.5 `getStats()` exact counts and file byte sizes, and (c) 5,500-node tree latency (`<15 ms` Rust decision, verified winner rule and bounded `runnerUps` against real `global-model.fxkm` + `env-web.fxkm`).

## Commands Run and Observed Results

1. `pnpm --filter @fluxiq/fxkm build:native` (final clean build, zero warnings)
   - `Finished release profile [optimized] target(s) in 44.18s`
   - `Copied target\release\fxkm.dll -> native\fxkm.win32-x64.node`
2. `pnpm --filter @fluxiq/fxkm build` (after `types.ts` update)
   - Exited `0` (TS declaration build + import rewrite clean).
3. `cargo test --release --manifest-path "D:\FluxIQ_Connections_Experimental\packages\fxkm\Cargo.toml" --no-default-features --lib`
   - `test result: ok. 22 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.20s`
   - (Earlier `pnpm --filter @fluxiq/fxkm test:rust` hit a transient `rustc` 1.81 `0xc0000005` during parallel `lib` + `lib test` compilation; `--lib` succeeded cleanly in 51.70s / 47.55s.)
4. `pnpm --filter @fluxiq/fxkm test`
   - `pass 1, fail 0, duration_ms 219.2607`
5. `pnpm --filter fluxiq exec vitest run src/framework/persistence/automation/connections/model-db/tests/ --pool=forks --poolOptions.forks.singleFork`
   - `Test Files  4 passed (4)`, `Tests  12 passed (12)`, `Duration  23.01s`
   - `fxkm-runtime-parity.test.ts` (3/3): `coldInitialMs: 2.314`, `incrementalP50Ms: 0.103`, `incrementalP95Ms: 0.155`, `incrementalP99Ms: 0.299`, `unchangedP50Ms: 0.029`, `unchangedP95Ms: 0.033`.
   - `model-db.test.ts` (4/4): passed in `545ms`.
   - `fxkm-live-perf.test.ts` (2/2): passed in `2001ms` (`total5EnvWallMs: 300.54`).
   - `fxkm-iter2-regressions.test.ts` (3/3): passed in `1443ms` (`coldWallMs: 815.67`, `coldRustDecisionUs: 280466`, `warmIncWallMs: 450.93`, `warmRustDecisionUs: 5302`, `rule: "web.trans.read-list-extract"`, `env-web`: `factCount: 826, lexiconCount: 106, ruleCount: 184, symbolCount: 482, fileSizeBytes: 586208`).
6. `node scripts/structure-audit.mjs`
   - `0` violations in any `fxkm` or `model-db` file (only `FAIL [working-docs] docs/working/README.md is out of date`, outside owned paths).

## Not Verified

- Live 12-website Chrome Lab re-run (outside this Core lane; owned by downstream integration once parallel Core lanes land).
- `pnpm --filter fluxiq build` / full-repo `tsc --noEmit` (not run because parallel Core lanes are actively editing `packages/contracts/*` and `packages/fluxiq/src/runtime/connections/*`).
- `cargo test --release --no-default-features` without `--lib` was not re-run after the transient `rustc` 1.81 `0xc0000005` (the `--lib` target ran all 22 unit tests cleanly).

## Open Questions / Contradictions Found

1. **`isAttrAllowedOnWire` vs `declaration.ts` JSDoc:** `packages/contracts/src/environment-nodes/attributes/declaration.ts` states `exposeToReasoner` defaults to `true` even when `showToModel` is `false`, while `fxkm-runtime-session.ts:146-148` checks `isAttributeExposedToReasoner(decl) && decl.showToModel !== false` and `fxkm-runtime-parity.test.ts` explicitly asserts that `{ weight: 1, showToModel: false }` is stripped from Rust wire bytes. Kept the stricter filter unchanged so no hidden/DOM-internal attributes leak onto Rust wire bytes and parity tests remain green; the lead should reconcile `declaration.ts` vs `fxkm-runtime-session.ts` + `fxkm-runtime-parity.test.ts` explicitly.
2. **JS-side `decideStep` wall overhead on 5,500-node views:** In `fxkm-iter2-regressions.test.ts`, Rust itself completed the warm 5,500-node decision in `5.302 ms`, while the full JS+Rust `decideStep` call took `450.93 ms` because walking/diffing/encoding all 5,500 nodes in `fxkm-runtime-session.ts` runs unconditionally on every view snapshot. If Iteration 2's live Chrome Lab shows JS diff latency matters on MDN (`5,426` nodes), optimizing JS-side `walk()` / unchanged-node skipping in `fxkm-runtime-session.ts` is the next bottleneck (note: `env-web.fxkm` also updated from `508,384` to `586,208` bytes externally during this run).
3. **`structure-audit` baseline:** `docs/working/README.md` needs regenerating via `pnpm structure:baseline` by the lead (untouched here per file ownership rules).
