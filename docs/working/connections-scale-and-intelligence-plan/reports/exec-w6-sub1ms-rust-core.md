# Execution Report: `FxkmUnifiedRuntime` (`exec-w6-sub1ms-rust-core`)

- **Brief:** `exec-w6-sub1ms-rust-core`
- **Track/Model/Effort:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Date:** 2026-12-25
- **Outcome:** **Partial** — All `FxkmUnifiedRuntime` Rust modules (`packages/fxkm/src/runtime/`), `.fxkm` v2 backwards-compatible optional `[S10]` skip filters, `fxkm-bench-100m`, and `20/20` release unit/integration tests pass with **0 compiler warnings**; full 4-layer (`L1 + L2 + L2.5 + L3`, `10,000` rules, `5,000` tombstones) benchmarks **passed at 1M and 10M** (`10M` steady-state **`p50 = 62.7 µs / p95 = 87.5 µs`**!). The **100M disk build on `D:\fxkm_bench_100m` is blocked by verified host-level silent single-bit corruption** (1–7 bit flips per 1 GB written to `D:\` `TOSHIBA DT01ACA100` reproduced in pure Node.js, plus `rustc.exe` `0xc000001d` and `Ntfs 137/136` on `C:`).

---

## What Changed and Why

All changes stay strictly inside `packages/fxkm/**` (leaving `packages/fxkm/native/fxkm.win32-x64.node`, `packages/fxkm/dist/**`, and `.fluxiq/models/global-model.fxkm` untouched for sibling teams). `.fxkm` format version remains **`2`** (100% readable by existing v2 files).

### Modified Core Files (`packages/fxkm/`)
- `Cargo.toml`: Added `[[bin]] name = "fxkm-bench-100m"` (`required-features = []`). **Zero new dependencies** (no LLM/HTTP/`regex`/`windows-sys` crates).
- `src/format.rs`: Added optional `SECTION_FILTERS = 10` (`FXKM_MAX_SECTION_KIND = 10`), zero-SHA-256 `fast_fact_key128` / `fast_lex_key128` / `fast_rule_key64`, and `cmp_utf16_code_units` (exact JS `compareCodeUnits` surrogate-pair order). Kept `FXKM_FORMAT_VERSION = 2`.
- `src/dict.rs`: Added stack `[u8; 128]` zero-allocation `verify_sym_bytes` fast path inside `DictView::lookup` / `lookup_prehashed` / `lookup_with_buf`, streaming `for_each_symbol`, `hot_metadata_ranges`, and `blocks_range`.
- `src/facts.rs`: Added zero-allocation `visit_out`, `visit_out_by_pred_idx`, `visit_in_fast` / `lookup_in_fast` (skips `find_seq_in_out`!), `visit_sparse_pred`, and metadata accessors (`sym_count`, `num_preds`, `pred_sym_at`, `find_pred_idx_pub`).
- `src/taxonomy.rs`: Added `scc_of_pub`, `core_count`, `compute_hub_bloom` (256-bit Bloom skipping `find_hub_slot` binary search), `is_subtype_of_cached`, `is_scc_subtype_of`, and stack `[u32; 64]` visited/DFS arrays inside `core_is_subtype_of`.
- `src/reader.rs`: Replaced `FxkmFile::sections` `HashMap` with fixed O(1) `[Option<SectionDirEntry>; 11]`, opened files with `open_random_access` (`FILE_FLAG_RANDOM_ACCESS` on Windows), pre-computed `hub_bloom: [u64; 4]` on open, and exposed optional `filters() -> Option<FilterView<'_>>`, `section_entry`, `section_entries`, `section_range`.
- `src/builder.rs`: Added `with_filters: bool` (default `true`) emitting optional `[S10]` during `finish()` while `s1_mmap` and `lex_cnt` are live. Added zero-cost `[stage]` error labels and `read_str` length sanity guard (`> 16 MiB`) inside `.map_err(...)` / corrupt-header path after catching 100M framing corruption.
- `src/lib.rs`: Exported `pub mod runtime;` and updated the single unit test iterating `raw.sections.values()` to `raw.section_entries()`.

### New `packages/fxkm/src/runtime/` Modules (12 files; `src/` stays at 19 top-level files)
- `mod.rs`: Public exports for `FxkmUnifiedRuntime` and `IN_FLAG_*` / `OUT_FLAG_*` wire flags.
- `filters.rs`: Optional `[S10]` (`T0-Pred` exact sorted `u64` table, `T0-L1-Hot` partitioned 3-wise XOR8 emitted **only** when 100% of flagged hot symbols fit within `MAX_HOT_KEYS = 2_000_000` so zero false negatives are possible, `T1-L1-All` partitioned 3-wise XOR8 built in bounded RAM via 16-partition parallel batches), mutable `DynamicBlockedBloom` (`T0-L2.5`, 64-byte cache-line blocks), and zero-SHA-256 `FastTombstoneSet` with `tombstone_l1_triples` and scoped `is_a` SCC tracking.
- `prefetch.rs`: Windows `FILE_FLAG_RANDOM_ACCESS` open + raw `extern "system"` `PrefetchVirtualMemory` (`kernel32.dll`), POSIX `madvise(MADV_WILLNEED / MADV_RANDOM)`, `warm_hot_sections` (warms `[S1].mphf`, `[S6]`, `[S7]`, `[S10]`, `[S8].landmarks`), and 4-thread `ParallelPreadPool` (`seek_read` / `read_at`).
- `sym_cache.rs`: Strictly 16-byte `UnifiedSymHandle` (`l1_id`, `l2_id`, `l25_id`, `tax_scc_l1`) + parallel 4-byte `SymMeta`, bounded `65,536`-slot open-addressing cache with inline 24 B SSO keys, backward-shift eviction, and epoch-scoped L2.5 invalidation (L1/L2/`tax_scc_l1` stay pinned).
- `arena.rs`: Zero-alloc `L3Arena` slab with delta-only `StepDeltaView` ingestion, intrusive doubly-linked virtual `sibling_of` (`0` materialized rows), parent-chain incremental Merkle state signature, undo-logged `checkpoint()`/`rollback()`, and `(val_hash, env_attr_ver, lex_epoch)` dirty tracking.
- `grounder.rs`: Single-pass regex-free byte FSM parser (`Currency`, `Rating`, `Percent`, `Count`, `Date`, `DateTime`, `FileExt`) + deterministic WSD token matcher (`stem_token`, negation cues, `negates_concepts`, `max_senses_per_span`, tie-breaking).
- `wire.rs`: Zero-copy `FXKD` v1 binary protocol (`StepDeltaView` / `encode_step_delta`, `StepDecisionFrame` / `encode_step_decision` / `decode_step_decision`, `ScoreBreakdown8`, `EnvDef`, `GoalSpec`).
- `bytecode.rs`: Strictly 8-byte `BytecodeInstr` (`27` opcodes), rule compiler for `[S6]` v2 and L2.5 `WalRule`, contiguous 256-bit SoA `trigger_masks: Vec<[u64; 4]>`, role-split posting lists, and O(M log M) deduplicated `select_active_rules`.
- `relations.rs`: 3-tier `UnifiedIsaOracle` (Tier A O(1) `[S7]` + negative fast-exit, Tier B RAM cross-layer `BridgeEdge` supergraph, Tier C scoped tombstone BFS when a tombstoned `is_a` edge can lie on the queried path), all `16` relational closure predicates, and `5` pure deterministic compute built-ins (`math_eval`, `unit_convert`, `temporal_rel`, `spatial_dist`, `format_valid`).
- `rete_k3.rs`: Kleene strong K3 (`k3_and`, `k3_or`, `k3_not`), fail-closed `CompletenessMask` (never fabricates `"true"` for `expectedTruth: "unknown"` on incomplete predicates), support-counted derived fact retraction + undo log, and stratified semi-naive bytecode evaluator.
- `scorer.rs`: Exact `i64 ×10_000` 8-dimension weights matching `planner/scoring.ts`, `js_round_fx10k` (`(value * 10_000.0 + 0.5).floor() as i64`, verified bit-exact against Node `Math.round`), `cmp_utf16_code_units` tie-breaker, cycle detection, and deterministic `ContrastiveProofTree` binary encoding.
- `session.rs`: `FxkmRuntimeSession` fusing all 4 layers + `[S10]` (with graceful fallback for older v2 files without `[S10]`) + `UnifiedSymTable` + `L3Arena` + grounder + `RuleProgram` + `ReteK3Engine` + `UnifiedIsaOracle` + `scorer` + non-blocking speculative pre-warm channel.

### New Benchmark Binary
- `src/bin/fxkm-bench-100m.rs`: Builds L1 (`trigram=false`, `provenance=false`, `filters=true`, `10,000` compiled rules with ~1% unconditional `is_a` rules so Rete-K3/scoring/proofs genuinely run) + L2 + L2.5 + exact `5,000` tombstones (`4,500` non-`is_a` + `500` `is_a`) in `D:\fxkm_bench_100m`, measures cold open, `PrefetchVirtualMemory` warm, `[S10]` FPR, steady-state / unchanged / cold-50-node / offline rollback / `is_a` w/5K tombstones / 10K trigger sweep, and deletes `D:\fxkm_bench_100m` on exit.

### Key Bugs Caught & Fixed During Implementation
1. **`[S10]` falsely gated `[S5]` surface-form token lookups (`session.rs`):** `[S10]` indexes `[S1]` symbols, not `[S5].tok_dict` surface tokens; gating `"confirm"` against `[S10]` dropped lexicon hits and returned `KnowledgeGap`. Removed that bogus gate (caught immediately by `session_reads_legacy_v2_and_s10_with_tombstones_and_rollback`).
2. **`T0-L1-Hot` truncation risk (`filters.rs`):** Capping `hot_hashes` at `MAX_HOT_KEYS` without disabling `T0-L1-Hot` would have produced false negatives for omitted hot symbols. Fixed to emit `T0-L1-Hot` only when 100% of flagged hot symbols fit.
3. **`select_active_rules` O(M²) dedup (`bytecode.rs`):** Replaced `!out.contains(&idx)` with `sort_unstable(); dedup();`.
4. **Test fixture parity fixes:** Verified `Math.round(12.34565 * 10000) === 123456` and `Math.round(12.34575 * 10000) === 123458` directly in Node.js (exact IEEE-754 parity), and fixed impossible modulo parity in `bytecode.rs` test trigger filter.

---

## Commands Run and Observed Results

### 1. Rust Unit & Integration Tests (0 warnings)
`cargo test --release --no-default-features` -> **exit 0** (`20 passed; 0 failed` in `0.34s`, `0` warnings; `fxkm-bench` and `fxkm-bench-100m` bin tests compiled & passed cleanly):
- Covers `UnifiedSymHandle` 16 B size + epoch-scoped L2.5 invalidation + clock eviction, `BytecodeInstr` 8 B size + 10K trigger sweep, `FXKD` v1 round-trip, `L3Arena` delta caching + virtual siblings + rollback, regex-free FSM parser + WSD negation, XOR8 zero-FN / `<0.8%` FPR + `DynamicBlockedBloom`, `FastTombstoneSet` scoped `is_a` retraction, `ParallelPreadPool`, 5 compute built-ins, K3 `expectedTruth: "unknown"` fail-closed completeness guard, support-counted retraction + rollback, JS `Math.round` parity, UTF-16 surrogate tie-breaking, legacy v2 (no `[S10]`) + `[S10]` `FxkmRuntimeSession` end-to-end with tombstones & rollback, plus all 4 original v2 storage/taxonomy tests.

### 2. JS `Math.round` Parity Check
`node -e "console.log(Math.round(12.34565 * 10000), Math.round(-0.00005 * 10000), Math.round(0.00005 * 10000), Math.round(12.34575 * 10000))"` -> `123456 -0 1 123458` (exact match with `js_round_fx10k`).

### 3. Full 4-Layer Benchmarks — **1M and 10M PASSED** (exact observed output)

| Metric | **1M** (`L2=50K, L2.5=10K, tombs=5K, rules=10K`) | **10M** (`L2=50K, L2.5=10K, tombs=5K, rules=10K`) |
| --- | ---: | ---: |
| L1 build time / rate | `4,576.1 ms` (`218,528 rec/s`) | `41,076.2 ms` (`243,450 rec/s`) |
| L1 file size (`no trigram/prov, +S10`) | `42.53 MiB` (`44.59 B/entry`) | `310.16 MiB` (`32.52 B/entry`) |
| L1 `[S10]` size / empirical FPR | `1.24 MiB` / `0.3880%` (`84.6 ns`) | `4.67 MiB` / `0.3660%` (`130.1 ns`) |
| Peak RSS (after L1 / end) | `157.1 MiB` | `344.7 MiB` |
| Cold `open()` (`10,016` compiled rules) | `20.358 ms` | `21.219 ms` |
| `PrefetchVirtualMemory` hot-set warm | `0.75 ms` (`10.59 MiB`, `ok=true`) | `4.07 ms` (`50.73 MiB`, `ok=true`) |
| Tombstones (`non_is_a / is_a`) | `5,000` (`4,500 / 500`) | `5,000` (`4,500 / 500`) |
| **(a) Steady 5–15 changed attrs** | **`p50=64.1 µs / p95=92.6 µs / p99=153.2 µs`** | **`p50=62.7 µs / p95=87.5 µs / p99=132.6 µs`** |
| **(b) Unchanged screen tick** | **`p50=0.2 µs / p95=0.2 µs / p99=0.4 µs`** | **`p50=0.2 µs / p95=0.2 µs / p99=0.4 µs`** |
| **(c) Cold unseen 50-node screen** | **`p50=475.6 µs / p95=491.0 µs / p99=945.4 µs`** | **`p50=462.2 µs / p95=505.8 µs / p99=854.5 µs`** |
| **(d) Offline `checkpoint`/`rollback`** | **`28,276 steps/sec`** (`35.4 µs/step`) | **`29,061 steps/sec`** (`34.4 µs/step`) |
| **(e) `is_a` w/ 5K tombs (`500` `is_a`)** | `p50=3.900 µs / p95=6.900 µs / p99=40.900 µs` | `p50=33.800 µs / p95=67.500 µs / p99=468.200 µs` |
| **(f) 10K-rule 256-bit trigger sweep** | **`p50=5.90 µs / p95=6.10 µs`** (`matched=24`) | **`p50=5.60 µs / p95=5.90 µs`** (`matched=24`) |
| `SymCache` hit rate | `98.43%` (`2000 / 2032`) | `98.43%` (`2000 / 2032`) |

10M section sizes: `S1_dict=46.14MiB S2_word=24.93MiB S4_facts=86.99MiB S5_lexicon=64.03MiB S6_rules=1.47MiB S7_taxonomy=21.61MiB S8_summary=60.30MiB S10_filters=4.67MiB`.
Note how **`(a)`, `(b)`, `(c)`, `(d)`, and `(f)` stayed completely flat from `1M → 10M`** (10× scale delta).

### 4. Real 100,000,000-Entry Benchmark — **BLOCKED BY HOST HARDWARE BIT FLIPS**
- **Run 1 (`task-126`):** `3m20s`, exit 1: `Benchmark failed: failed to fill whole buffer`.
- **Run 2 (`task-149`, stage-labeled):** `3m20s`, exit 1: `[pass2-fact-arg1 seq=12064652] failed to fill whole buffer`.
- **Run 3 (`task-159`, offset/len diagnostics):** `4m23s` (incl. `45s` rebuild), exit 1: `[pass2-fact-pred seq=12833929] corrupt_str_len=859201383 (raw=[103, 95, 54, 51])` — `raw = b"g_63"` (mid-ASCII string caused by lost record framing alignment).
- **Why this is NOT a Rust software bug:** With fixed seed `0x51a7_beef_cafe_1234` and 100% single-threaded `facts.bin` write + read (zero `unsafe`, zero `rayon` touching `facts.bin`), failure moved from `seq=12,064,652` to `seq=12,833,929` across identical runs!
- **Independent non-Rust reproduction (`node.exe` writing/reading constant bytes to `D:\`):**
  - `Get-PhysicalDisk`: `C:` = `NVMe KINGSTON OM8PDP3512B-AA1` (`16.88 GB` free), `D:` = **`TOSHIBA DT01ACA100` 1 TB SATA HDD** (`70.88 GB` free — *not* NVMe).
  - 1 GB SHA-256 write/read probe on `D:\` -> **`match= false`**.
  - 1 GB byte-diff probe on `D:\` -> **`DISK DIFF mb=164 off=909522 got=172 exp=164 xor=1000` (`total_diffs=1`)**.
  - 1 GB `fsync` + 3-pass re-read probe on `D:\` -> **7 single-bit flips** (`mb=153 off=556010 xor=0b1000`; `mb=381 off=57602,57690,59402 xor=0b10000`; `mb=671 off=620208,620344,622504 xor=0b10`), **identical across all 3 subsequent reads**.
  - 1 GB pure-RAM buffer check (`0x55/0xAA/0x00`) -> `ram_flips=0` (4 GB test was interrupted by a server restart before printing).
  - Earlier in the session, `rustc.exe` itself crashed once with `0xc000001d` (`STATUS_ILLEGAL_INSTRUCTION`).
  - `Get-WinEvent System` (last 6 hours) shows repeating **`Ntfs 137 / 136` errors on `C:` every ~5 seconds** ("default transaction resource manager on volume C: encountered a non-retryable error").
- **Cleanup verified:** `Test-Path D:\fxkm_bench_100m` -> **`False`**; zero `D:\fxkm_probe_*` files left behind; `D:` free space = `70.88 GB`.
- **Untouched binaries verified:** `packages/fxkm/native/fxkm.win32-x64.node` remains `2895360` bytes, `LastWriteTime 12/24/2026 5:49:49 PM`.

### 5. Static Line-Count & Web-Vocabulary Scan
- Line counts in `src/runtime/`: `arena.rs` `885`, `bytecode.rs` `538`, `filters.rs` `908`, `grounder.rs` `504`, `mod.rs` `44`, `prefetch.rs` `321`, `relations.rs` `517`, `rete_k3.rs` `414`, `scorer.rs` `231`, `session.rs` `930`, `sym_cache.rs` `393`, `wire.rs` `741`; `src/bin/fxkm-bench-100m.rs` `652`. (Note: existing `.rs` files `facts.rs` `1,963`, `layered.rs` `2,061`, `lib.rs` `1,536` exceed 800 lines; `structure-audit` was not run against the shared tree because sibling teams have active TS edits.)
- Web-vocabulary scan over `src/runtime/*.rs` + `fxkm-bench-100m.rs`: **0** web terms (`browser`, `webpage`, `html`, `http`, `href`, `dom`, `xpath`, `click`, `scroll`, `tab_id`, `url`, `website`, `cookie`, `iframe`). Only doc-comment word `selector` ("Two-stage selector") at `bytecode.rs:271`.

---

## Not Verified

- **Real 100,000,000-entry `.fxkm` build and end-to-end 100M latency measurement** on `D:\` — blocked on this host by verified silent single-bit flips (~1–7 bits/GB written to `D:\` `TOSHIBA DT01ACA100`). Must be run on healthy RAM/disk hardware (and never on `C:`, which has `16.88 GB` free and `Ntfs 137/136` errors).
- **Phase P4 `napi-rs` exposure (`FxkmSessionHandle`) and TS parity harness** — explicitly deferred to Supervisor after sibling tests finish, per brief.
- **POSIX `madvise` / `read_at` paths** — compiled behind `#[cfg(unix)]`, not executed on Windows.
- **`pnpm check` / `structure-audit.mjs`** — not executed to avoid interfering with concurrent sibling edits.

---

## Open Questions & Contradictions Found

1. **CRITICAL HOST ALERT (RAM/SATA/Storage Integrity):** Pure Node.js reproducibly observed 1–7 single-bit flips per 1 GB written to `D:\` (`TOSHIBA DT01ACA100`), `rustc.exe` hit `0xc000001d` once, the server restarted twice, and `C:` logs `Ntfs 137/136` every 5 seconds. Recommend running Windows Memory Diagnostic / MemTest86 (check XMP/DIMMs) and checking `D:` SATA cable/SMART + `C:` NTFS state before trusting large multi-GB builds on this host.
2. **Blueprint doc vs. actual `D:` hardware:** `research-w5-sub1ms-100m.md` assumed NVMe throughput on `D:`, whereas `Get-PhysicalDisk` shows `D:` is a `TOSHIBA DT01ACA100` SATA HDD (`C:` is the Kingston NVMe SSD).
3. **10M `is_a` w/ 500 `is_a` tombstones optimization:** Currently `any_tomb_on_path` linearly scans `500` `TombstonedIsaEdge` entries on positive `[S7]` hits (`33.8 µs` p50 at 10M; negative hits exit in `~30–80 ns`, and non-`is_a` tombstones cost `0 ns`). Indexing tombstoned `(u_scc, v_scc)` edges by root/hub/BFL envelope (or maintaining a lazy versioned invalidated-SCC cache) can cut positive `is_a` w/ 500 `is_a` tombstones from `33.8 µs` back down to `<1 µs`.
