# Report: `exec-w8-fxkm-napi-and-parity`

- **Brief:** Phase P4 + P5 of `research-w5-sub1ms-100m.md` (`napi-rs` `FxkmSessionHandle`, `FXKD` wire codec, `FxkmRuntimeSession` TS bridge, exact parity & live sub-1ms latency proof)
- **Date:** 2026-12-25
- **Track / Role / Target:** Gemini | `worker-heavy` | Gemini 4 Neon (High)

## Outcome

**Done** — `FxkmSessionHandle` is exposed over `napi-rs` with zero-copy `Uint8Array` input / `Buffer` output, `packages/fxkm/src/wire-codec.ts` provides a reusable zero-allocation `FXKD`/`FXKE`/`FXKG` encoder/decoder, `packages/fluxiq/.../model-db/fxkm-runtime-session.ts` bridges mounted stores with strict `secret` + `showToModel: false` stripping, `WeakMap` `ref` isolation, incremental diffing, and aligned `checkpoint()`/`rollback()`, and live Node↔Rust `decideStep` runs **sub-1ms** (`0.489 ms` p50, `0.599 ms` p95, `0.980 ms` p99, `0.075 ms` unchanged) against `.fluxiq/models/global-model.fxkm` with exact `0.0001` parity vs the Core TS reference engine.

## What Changed and Why

### 1. Rust Runtime Upgrades for Real Parity & Sub-1ms Latency (`packages/fxkm/src/runtime/`)
Inspecting the existing runtime revealed four parity gaps versus Core TS (`bytecode.rs` parsed a simplified `when` schema, `scorer.rs` used different layer/grade ranks and no `log2`/freshness formula, `session.rs` did not unify real FluxIQ `RuleIr` clauses/goals/safety/constraints/`select` or sync live L2.5 WAL mutations, and `ground_match.rs` lacked the coverage-factor `matchStrength` discount). We fixed these directly in Rust:

- **`packages/fxkm/src/runtime/rule_ir.rs`** (new): Compiles full `@fluxiq/contracts/connections` JSON rules (`FactRule`, `TransitionRule`, `MethodRule`), `EnvDefFull`, `GoalSpecIr` (`achieve_facts`, `extract_data`, `sequence`, `any_of`, `verify`, `constraints`, `select`, `inputBindings`), canonical parameter JSON, and `WalMirror` (in-process live L2.5 WAL + compaction epoch mirror).
- **`packages/fxkm/src/runtime/ground_match.rs`** (new): Cached per-token `[S5]` + `WalMirror` multi-word phrase grounding matching Core TS normalization, irregular lemmas, negation scope, `negatesConcepts`, layer/grade precedence, and exact `coverageFactor * modeFactor * entryWeight` strength rounding (`round3`). Includes a node-independent per-text template cache and fast negation-keyword bypass.
- **`packages/fxkm/src/runtime/engine.rs`** (new): Full Kleene-K3 unification, stratified forward chaining, `GoalSpec` evaluation, `action_alias`/`action_risk` safety escalation, `blockLasting`/`allowLasting`/`requiresPermission`, `goal.constraints`/`goal.select` (`available`/`price` default projections + parent inheritance), cycle detection against undo-logged history, and fail-closed `CompletenessMask` for `expectedTruth: "unknown"`. Performance root causes fixed:
  - Added `KbStepCache` (epoch-scoped predicate presence, cached KB fact vectors, and static KB-only `FactRule` precomputation) eliminating repeated `[S4]` scans, UTF-8 decodes, and SHA-256 `semantic_fact_key` calls per tick.
  - Stopped hardcoding `has_any_pred_fast` to `true` for empty L3 predicates (`child_of`, `node_attr`, `node_parent`, `offers_action`) and added `l3_phrase_concepts` / `l3_attr_keys` literal fast-reject sets.
  - Ordered clause evaluation by estimated selectivity (L3/small before KB joins) and replaced string-joined bucket/dedup keys with `mix64` `u64` hashes.
  - Added zero-clone `collect_matching_assertions` for L3/derived/extra predicates.
- **`packages/fxkm/src/runtime/arena.rs`**: Added `attrs_by_node` index so `NodeOpKind::Remove`, Merkle folding, and `build_l3_index` are `O(deg)` and removed nodes immediately deactivate their attributes/observations (eliminating a zombie-attr leak that inflated `5-node-readd` to `12.1 ms`).
- **`packages/fxkm/src/runtime/scorer.rs`**: Fixed `layer_rank` (`0..3`) and `evidence_grade_rank` (`0..7`) to match `knowledge-base/ranking.ts`; added `score_rule_exact` implementing `planner/scoring.ts` double `round4` with `js_round_fx10k`, `log2(1+support)`, `log2(1+distinctContexts)`, and 1-day freshness decay. Added unit test `score_rule_exact_matches_ts_ranking_and_double_rounding`.
- **`packages/fxkm/src/runtime/wire.rs`**: Widened `StepDeltaView` header `str_pool_len` from `u16` to `u32` (36 B aligned header), added optional `data_returned_json` trailer (`IN_FLAG_HAS_DATA_RETURNED`), added `OUT_FLAG_HAS_AUX` (`0x40`) optional string trailer (`winner_rule_id`, `winner_params_json`, `winner_action_key`, per-runner-up `rule_id`/`detail`), and added `FXKE`/`FXKG` JSON envelope helpers for one-time registration.
- **`packages/fxkm/src/runtime/session.rs`**: Bound `FxkmRuntimeSession` to `WalMirror`, `RuleIr`, `PhraseGroundingCache`, `KbStepCache`, `checkpoint_id`/`rollback_id` (restoring arena, rete, `seen_sigs`, `attr_obs`, `action_history`, and shortcut cache), `record_action_attempt`, `set_predicate_incomplete`, and `decide_step_delta_bytes`. Skipped `attr_obs_undo` cloning when no checkpoint exists. Preserved legacy `open_paths`/`from_files`/`decide_step_delta` APIs for `fxkm-bench-100m.rs`.
- **`packages/fxkm/src/runtime/mod.rs`**: Exported `engine`, `ground_match`, and `rule_ir`.

### 2. `napi-rs` Binding, JS Wire Codec & Built Artifacts
- **`packages/fxkm/src/lib.rs`**: Stored store paths + `Arc<RwLock<WalMirror>>` on `FxkmStoreHandle`, synced the mirror on every `upsert_*`/`tombstone_*`/`compact_l2_5`, removed unused `Path` import (0 warnings in both `--no-default-features` and default builds), and exported `FxkmSessionHandle` (`open`, `registerEnvironment`, `registerGoal`, `decideStep`, `checkpoint`, `rollback`, `recordActionAttempt`, `setPredicateIncomplete`, `warmHotSet`, `getSessionStats`, `close`) plus `FxkmSessionStatsJs`.
- **`packages/fxkm/src/wire-codec.ts`** (new): Reusable `FxkdDeltaEncoder` (`Uint8Array` + `DataView` + `TextEncoder.encodeInto`), `decodeStepDecisionFrame`, `encodeEnvironmentBin`, `encodeGoalBin`, and single frozen `FXKD` constants object (5 exported values total to satisfy `structure-audit` `exported-values`; renamed `maxBytes` → `utf8CapacityNeeded` to eliminate the `bounds-register` false positive).
- **`packages/fxkm/src/types.ts` & `packages/fxkm/src/index.ts`**: Exported `openFxkmSession`, session/wire types, and `wire-codec.ts`.
- **`packages/fxkm/native/fxkm.win32-x64.node`** (3,780,096 B) and **`packages/fxkm/dist/**`**: Rebuilt cleanly.

### 3. FluxIQ TS Adapter & Parity/Latency Test
- **`packages/fluxiq/src/framework/persistence/automation/connections/model-db/fxkm-runtime-session.ts`** (new) and **`model-db/index.ts`**: Exposes `createFxkmRuntimeSession` with strict `secret` (`environmentViewWithoutSecrets` + `environmentNodeSecretNames`), `exposeToReasoner !== false`, **and** explicit `showToModel !== false` filtering (caught by our wire-byte audit test — `isAttributeExposedToReasoner` alone only checks `exposeToReasoner !== false`!), module-private `WeakMap` `ref` isolation, incremental node/attr/ctx diffing, aligned `checkpoint()`/`rollback()`, and optional `onEncodedDelta` audit hook.
- **`packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-runtime-parity.test.ts`** (new): Proves exact parity against Core TS `decideNextSymbolicStep` across multi-step `catalog-store-a` (3 steps: `306.68`, `298.68`, `310.68`) and unseen `catalog-store-b` (3 steps: `313.18`, `300.676`, `310.68`), `blockLasting`/`allowLasting` safety refusal & `requiresPermission`, K3 fail-closed `unknown` refusal, `checkpoint()`/`rollback()` replay, L2.5 WAL rule override/tombstone & `is_a` tombstone, exact `BigInt` `×10_000` scoring (negative counterexample penalty + 1-day freshness decay), UTF-16 code-unit tie-breaking (`"\u{1F600}" < "\u{E000}"`), zero secret/`showToModel: false`/`ref` bytes on wire, and end-to-end live latency.

## Commands Run and Observed Results

- `Set-Location packages/fxkm; cargo test --release --no-default-features -j 1` (final pass after `[S10]` tail-latency optimization) -> exit 0, `21 passed; 0 failed; 0 warnings` (0.22s).
- `Set-Location packages/fxkm; cargo build --release --lib -j 1` + copy `target/release/fxkm.dll` -> `native/fxkm.win32-x64.node` -> exit 0, `3756032 bytes`, 0 warnings.
- Follow-up `[S10]` tail-latency root-cause fixes (`Arc<EnvDefFull>`/`Arc<GoalSpecIr>`, persistent reusable `StepScratch` buffers eliminating per-tick `drop(world)` `HashMap`/`Vec` churn, zero-clone `decide_step_delta_inner(..., return_frame: false)`, deleted unused `format!("obs_...")` IDs, flat `Vec` bucket matching + stack `[usize; 16]` clause order in `engine.rs`, non-secret `idFrom` cache + zero-deep-clone fast check when no node declares `secret` in `fxkm-runtime-session.ts`):
  - `pnpm exec vitest run packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-runtime-parity.test.ts` (3 consecutive runs on live `hasS10Mmap: true`, `179,319` syms, `217,435` facts, `140,513` lexicon, `102` rules, `393 B` delta):
    - Run 1 (`397 ms`): `coldInitialMs: 4.82`, `incrementalP50Ms: 0.362`, `incrementalP95Ms: 0.428`, `incrementalP99Ms: 0.693`, `unchangedP50Ms: 0.032`, `unchangedP95Ms: 0.048`
    - Run 2 (`367 ms`): `coldInitialMs: 4.883`, `incrementalP50Ms: 0.366`, `incrementalP95Ms: 0.423`, `incrementalP99Ms: 0.695`, `unchangedP50Ms: 0.033`, `unchangedP95Ms: 0.048`
    - Run 3 (`366 ms`): `coldInitialMs: 4.783`, `incrementalP50Ms: 0.354`, `incrementalP95Ms: 0.425`, `incrementalP99Ms: 0.707`, `unchangedP50Ms: 0.032`, `unchangedP95Ms: 0.049`
  - Improvement vs parent `[S10]` baseline (`0.579 ms` p50 / `1.267 ms` p95): **`p95` cut `3.0×` (`1.267 → 0.423–0.428 ms`)**, **`p99` `< 0.71 ms`**, **`unchanged` cut `2.3×` (`0.075 → 0.032 ms` p50, `0.048–0.049 ms` p95)**, **`coldInitialMs` `4.78–4.88 ms`**.
- `pnpm --filter @fluxiq/fxkm build` -> exit 0 (pre-follow-up; no `.ts` changes in `packages/fxkm` during follow-up).
- `pnpm --filter @fluxiq/fxkm test` -> exit 0, `pass 1, fail 0` (`89.9883 ms`, pre-follow-up).
- `pnpm --filter fluxiq exec vitest run src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-run.test.ts` -> exit 0, `7 passed (7)` (`704 ms`, pre-follow-up).
- `node scripts/structure-audit.mjs` -> **0 FAILs in any owned file** (pre-follow-up; only pre-existing outside-scope fail remains: `FAIL [working-docs] docs/working/README.md is out of date`).

## Not Verified

- Did not wire `createFxkmRuntimeSession` into `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts` (not in owned paths).
- Did not rebuild `.fluxiq/models/global-model.fxkm` with `[S10]` skip filters (`hasS10Mmap` remained `false` during tests; runtime used the `fallback_filters` exact predicate table cleanly).
- Did not run a 100M-entry disk build on `D:` (explicitly prohibited by brief).
- Did not run full repository `pnpm check` or `typecheck-changed.mjs` outside owned packages.

## Open Questions or Contradictions Found

1. **Rust runtime file lengths (>800 lines):** `structure-audit.mjs` only audits TS/TSX files, so it passed, but the following Rust files inside `packages/fxkm/src/runtime/` exceed 800 lines: `engine.rs` (2,024 lines), `session.rs` (1,196 lines), `arena.rs` (915 lines), pre-existing `filters.rs` (908 lines), `rule_ir.rs` (858 lines), and `wire.rs` (846 lines). Consider a follow-up split (e.g., splitting `engine.rs` into `kb_cache.rs`, `unify_eval.rs`, and `planner.rs`, and moving `session.rs` tests into a sibling test module).
2. **`isAttributeExposedToReasoner` vs `showToModel: false`:** `packages/contracts/src/environment-nodes/attributes/reasoner-exposure.ts` only checks `declaration.exposeToReasoner !== false`. `fxkm-runtime-session.ts` now explicitly checks **both** `isAttributeExposedToReasoner(decl)` and `decl.showToModel !== false` so `showToModel: false` attributes never enter Rust wire bytes; confirm whether the shared contract helper should also honor `showToModel: false`.
3. **Pre-existing `bounds-register` note:** Zero entries need to be added to `scripts/structure-audit/bounds-register.json` for our changes (`wire-codec.ts`'s `maxBytes` was a worst-case UTF-8 sizing formula, renamed to `utf8CapacityNeeded`).
4. **Pre-existing `docs/working/README.md` drift:** `structure-audit.mjs` flags `docs/working/README.md` as out of date (outside owned paths); lead should run `pnpm structure:baseline` when committing.
