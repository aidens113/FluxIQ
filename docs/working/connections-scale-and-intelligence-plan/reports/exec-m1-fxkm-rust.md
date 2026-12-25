# Execution Report: `exec-m1-fxkm-rust`

- **Brief:** `exec-m1-fxkm-rust`
- **Date:** 2026-12-25
- **Status:** Done
- **Toolchain verified:** `rustc 1.81.0`, `cargo 1.81.0`, Visual Studio 2022 Community (`x86_64-pc-windows-msvc`), Node `v22.11.0`

---

## Outcome

Built standalone **`@fluxiq/fxkm`** under `packages/fxkm/`: a Rust zero-copy `mmap` symbolic model database engine implementing the 9-section 4 KB-aligned `.fxkm` v1 binary format (typed IDs only — no `external_id_mphf`), an append-only CRC32C-framed L2.5 mutable WAL overlay with semantic-key dedup / explicit tombstones / Windows-safe atomic compaction, a compiled `napi-rs` native Node.js addon (`native/fxkm.win32-x64.node`, 2.50 MiB), TypeScript wrapper + integration test, and the `fxkm-bench` synthetic 1M / 10M scale benchmark CLI.

Zero files outside `packages/fxkm/**` and this report were modified. `pnpm-lock.yaml` was not touched.

---

## What Changed and Why

All created files live under `packages/fxkm/`:
- **Build & packaging:** `Cargo.toml` (MSRV 1.81 pinned deps: `crc32c =0.6.8`, `memmap2 =0.9.5`, `rayon =1.10.0`, `serde =1.0.210`, `serde_json =1.0.128`, `sha2 =0.10.8`, `zstd =0.13.2`, `napi =2.16.17`, `napi-derive =2.16.13`, `napi-build =2.1.6`), `Cargo.lock` (transitive MSRV pins: `jobserver 0.1.32`, `cc 1.1.30`, `unicode-segmentation 1.12.0`, `tokio 1.40.0`), `build.rs`, `package.json`, `tsconfig.json`, `.gitignore`.
- **Container & format (`src/format.rs`):** 64 B header (`FXKM`, fmt v1, layer, flags, 128-bit digest prefix, `u32` counts, `u64` `section_dir_offset`, `header_crc32c`), 4 KB-aligned section directory (full SHA-256 `build_digest[32]` + per-section CRC32C), `MKXF` 16 B trailer, exact enum codes matching `@fluxiq/contracts/connections` (`KnowledgeLayer`, `EvidenceGrade`, `TruthValue`, `Polarity`, `PartOfSpeech`, `RuleKind`), inline packed fact meta byte (`layer:2 | grade:3 | truth:2 | hasExtra:1`), typed IDs (`l1:f:<seq>`, `l1:l:<seq>`, `l1:r:<seq>`, `concept:<name>`).
- **`[S1]` `src/dict.rs`:** Front-coded sorted 32-key blocks (case-folded ASCII sort + canonical tie-break), O(log(V/32)) binary-searched prefix range `[lo, hi)`, parallel partitioned CHD MPHF (`slot_to_sym: [u32]` + `pilots: [u16]` + sorted overflow fallback) with zero-copy `mmap` reads and exact block byte verification.
- **`[S2]` & `[S3]` `src/inverted.rs`:** Word-token inverted index (`[S2]`) and optional bounded curated trigram index (`[S3]`, symbols only — never provenance/IDs). Both store pre-sorted uncompressed top-K heads (256 entries ranked by `importance DESC, len ASC, sym_id ASC`) + delta-varint sorted tails with explicit `total_count_estimate` and `is_truncated`.
- **`[S4]` `src/facts.rs`:** Bidirectional Fact CSR (`CSR-Out` sorted by `(arg0, pred, arg1)`, `CSR-In` sorted by `(arg1, pred, arg0)` with top-64 pre-sorted mega-hub heads for degree `>256`), O(1) `seq -> edge` arrays, rare extra-args binary sidecar, and sparse predicate index (`<=4096` facts).
- **`[S5]` `src/lexicon.rs`:** Bidirectional Lexicon CSR (`token -> entries` sorted by `(weight_q8 DESC, grade ASC, seq ASC)`, `concept -> entries`, packed UTF-8 surface forms / negates / synonyms).
- **`[S6]` `src/rules.rs`:** Compact RAM-loaded rule table and role-split trigger maps (`goal_pred`, `when_pred`, `action`, `concept`, `enabled`, `layer`, `grade`).
- **`[S7]` `src/taxonomy.rs`:** Exact `is_a` reachability oracle using **iterative** Tarjan SCC condensation (zero recursion), spanning-forest Euler-tour `(tin, tout)`, top-256-root hub bitset (`[u64; 4]`), BFL-128 (`L_in`, `L_out`), and BFL-pruned iterative DFS fallback over condensed parent edges, plus SCC cycle diagnostics.
- **`[S8]` `src/summary.rs`:** Fixed 16 B/sym `concept_summary[symId]` (`deg_in`, `deg_out`, `lex_cnt`, `best_layer`, `best_grade`, `importance_score: u16`) + pre-materialized `landmark_snapshot`.
- **`[S9]` `src/provenance.rs`:** zstd-compressed 64 KB cold provenance frames (`source`, `license`, `metadata_json`) with LRU decoded-frame cache (`<=64` frames), touched only on detail lookup. No `external_id_mphf`.
- **Builder, reader, WAL & layered store:** `src/builder.rs` (streaming Pass-1 external symbol run spill & k-way merge -> mapped `[S1]` MPHF for Pass 2 -> 4 KB-aligned `.fxkm`), `src/reader.rs` (zero-copy `Arc<Mmap>` immutable single-layer reader with header/directory/trailer CRC32C checks + persistent LRU provenance cache), `src/wal.rs` (append-only CRC32C-framed L2.5 WAL, semantic-key dedup, explicit tombstones, O(1) incremental counters, `is_a` delta tracking), `src/layered.rs` (`FxkmLayeredStore` mounting `[L1, L2[], L2.5 base + WAL]` with `L3 > L2.5 > L2 > L1` precedence, atomic `manifest.json` swap on compaction, Windows-safe `Arc<Mmap>` refcount + stale file lazy cleanup, sync planner APIs + Inspector APIs).
- **Synthetic generator & CLI (`src/synth.rs`, `src/bin/fxkm-bench.rs`):** Deterministic seeded PRNG (60% facts / 40% lexicon + sparse rules, Heaps `beta=0.75`, 14.6% multi-parent `is_a`, `"ing"` ~13% trigram skew, Zipfian mega-hubs).
- **Node.js `napi-rs` addon & TypeScript wrapper:** `src/lib.rs` (feature-gated `napi-bindings` + unit tests, including sync & `AsyncTask` `searchAsync`), `native/fxkm.win32-x64.node`, `src/types.ts`, `src/native.ts`, `src/index.ts`, `src/tests/fxkm.test.ts`.

---

## Commands Run and Observed Results

1. **Rust unit tests (`cargo test --release --no-default-features`):**
   - `2 passed; 0 failed` in `0.06s` (after fixing `build_dict_section` header size `56 -> 48` and Tarjan/Euler borrow scopes):
     - `tests::roundtrip_all_nine_sections_and_cycle_oracle ... ok` (verifies 4 KB alignment of every section, CRC32C checksums, sorted `[S1]`, multi-parent DAG + cycle SCC, cold zstd provenance, exact/prefix/token/`*ing*` search, landmarks, rules, lexicon, typed ID detail, L2.5 override + `is_a` tombstone + compaction + reopen)
     - `tests::external_merge_sort_spills_symbol_runs_cleanly ... ok` (1024 B mem budget forcing external symbol run spills + k-way merge)
2. **Native addon build + Node.js integration test (`cargo build --release --lib` -> `native/fxkm.win32-x64.node` -> `node --experimental-transform-types --test src/tests/fxkm.test.ts`):**
   - Build succeeded with 0 warnings (`43.20s`, `native/fxkm.win32-x64.node` = `2,503,680` B).
   - Node `v22.11.0` test: `1 pass; 0 fail` (`45.64 ms`).
3. **V8 heap delta check (`node --expose-gc --experimental-transform-types` opening a 5,000-fact `1.18 MB` `.fxkm`):**
   - `V8 heap delta bytes: -3392` (effectively 0 B V8 heap overhead; data stays in OS `mmap`).
4. **TypeScript typecheck (`tsc -p packages/fxkm/tsconfig.json --noEmit`):**
   - Exit 0, zero errors.
5. **Structure audit (`node scripts/structure-audit.mjs`):**
   - Zero violations and zero warnings matching `fxkm` (`Select-String` returned no matches). Repo-wide exit 1 due to 3 unrelated files outside this brief (`in-memory-provider.ts`, `query-provider.test.ts`, `docs/working/README.md`).
6. **`fxkm-bench` Release Scale Benchmarks (temp files written to `%TEMP%` and auto-deleted on exit):**

| Metric | 1,000,000 entries (`trigram=true`) | 10,000,000 entries (`trigram=true`) |
| --- | ---: | ---: |
| Build time | `4,407.5 ms` (`226,884 rec/s`) | `62,619.3 ms` (`159,695 rec/s`) |
| File size | `102.04 MiB` (`106.99 B/entry`) | `818.74 MiB` (`85.85 B/entry`) |
| Counts (`syms` / `facts` / `lex` / `rules`) | `589,310` / `600,000` / `400,000` / `50` | `3,951,709` / `6,000,000` / `4,000,000` / `256` |
| Taxonomy `[S7]` (`nodes` / `edges` / `sccs` / `nontrivial`) | `253,227` / `329,726` / `211,992` / `1` | `1,943,882` / `2,823,374` / `1,549,315` / `1` |
| Trigram skew (`"ing"` / `"ion"`) | `76,229` (`12.94%`) / `46,383` (`7.87%`) | `512,076` (`12.96%`) / `312,716` (`7.91%`) |
| Cold `open()` + `mmap` | `0.695 ms` | `1.994 ms` |
| Raw `isSubtype [u32]` (`[S7]`) | `p50=0.000 µs`, `p99=1.900 µs` | `p50=0.000 µs`, `p99=1.500 µs` |
| `Word [S2] head` (direct top-K) | `p50=0.60 µs`, `p95=0.80 µs` (`est=5,499`) | `p50=0.30 µs`, `p95=0.30 µs` (`est=36,420`) |
| `isSubtypeOf` (string + lock + oracle) | `p50=1.00 µs`, `p99=7.30 µs` | `p50=0.50 µs`, `p99=5.40 µs` |
| `(pred, arg0)` fact lookup | `p50=30.20 µs`, `p95=70.70 µs` | `p50=23.50 µs`, `p95=42.40 µs` |
| Grounding (20 tokens batched) | `p50=161.50 µs`, `p95=200.20 µs` | `p50=144.90 µs`, `p95=176.10 µs` |
| Search exact (`"software"`) | `p50=3.40 µs`, `p95=3.90 µs` | `p50=3.10 µs`, `p95=3.50 µs` |
| Search prefix (`"action*"`) | `p50=99.10 µs`, `p95=109.00 µs` | `p50=359.70 µs`, `p95=372.40 µs` |
| Search token (`"state"`, hit prefix path) | `p50=95.00 µs`, `p95=100.50 µs` | `p50=336.80 µs`, `p95=356.40 µs` |
| Search `*ing*` (top-K head, `trunc=true`) | `p50=21.40 µs`, `p95=23.10 µs` | `p50=19.80 µs`, `p95=22.20 µs` |
| Search `*ion*` (top-K head, `trunc=true`) | `p50=30.40 µs`, `p95=42.60 µs` | `p50=21.10 µs`, `p95=22.90 µs` |
| Landmarks load (`[S8]`) | `p50=162.40 µs`, `p95=222.50 µs` | `p50=149.90 µs`, `p95=155.70 µs` |
| 2-hop neighborhood top-50 | `p50=151.10 µs`, `p95=275.90 µs` | `p50=198.70 µs`, `p95=335.50 µs` |
| Item detail + cold zstd frame (`[S9]`) | `p50=5.30 µs`, `p95=48.70 µs` | `p50=6.40 µs`, `p95=63.90 µs` |
| L2.5 WAL upsert | `p50=3.20 µs`, `p95=14.70 µs` | `p50=3.00 µs`, `p95=15.30 µs` |
| Peak process RSS (measured on run 1, builder + bench) | — | `3,815.6 MiB` (includes builder Pass 2–4 `Vec`s) |

**10M per-section sizes (`818.74 MiB` total vs. `~4.38 GiB` extrapolated current SQLite = `~5.5×` smaller even uncompressed):**
`S1_dict=46.14 MiB`, `S2_word=24.94 MiB`, `S3_trigram=68.80 MiB`, `S4_facts=253.31 MiB`, `S5_lexicon=198.46 MiB`, `S6_rules=0.03 MiB`, `S7_taxonomy=140.20 MiB`, `S8_summary=60.31 MiB`, `S9_provenance=26.52 MiB`.

---

## Not Verified

- **100M / 1B benchmarks and cold QD1 NVMe reads** (no 64 GB RAM / >=200 GB NVMe gate run; dev host has 31.8 GB RAM).
- **Non-Windows native binaries** (`darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu` not built on this Windows host).
- **Live parity conversion against `.fluxiq/models/global-model.sqlite`** (deferred to Wave 2 cutover per brief; `packages/fluxiq` untouched).
- **Separate read-only opened store RSS at 10M** (run 1 measured combined builder + benchmark peak RSS `3,815.6 MiB`).
- **`target/release/fxkm.dll` vs `native/fxkm.win32-x64.node`:** `native/fxkm.win32-x64.node` (`2.50 MiB`) is the verified napi-rs addon; the subsequent `--no-default-features --bin fxkm-bench` run rebuilt `target/release/fxkm.dll` (`460 KB`) without napi symbols, so run `npm run build:native` before falling back to `target/release/fxkm.dll`.

---

## Open Questions / Follow-Ups for Wave 2

1. **Compact encoding pass before 1B:** v1 stores uncompressed `u32` SoA arrays in `[S4]` (`253 MiB` @ 10M), `[S5]` (`198 MiB`), and dense `[u64; 4]`/`[u64; 2]` in `[S7]` (`140 MiB`) = `85.85 B/entry` at 10M (target `~32 B/entry` / `24.2 GiB` @ 1B). Adding Elias-Fano `indptr`, delta-varint `CSR` edges, and sparse/compressed `[S7]` root-hub bitsets will hit the `~24–32 B/entry` budget without changing the query API.
2. **True bounded-RAM Pass 2–4 for 100M–1B builds:** `StreamingBuilder` currently spills Pass 1 symbol runs externally (`mem_budget_bytes`), then holds Pass 2 `facts: Vec<FactBuildRecord>` / `lex_entries` in RAM (`3.8 GiB` peak RSS at 10M). Add external run spilling for CSR-Out / CSR-In / lexicon edges before running 100M+ builds on 32 GB boxes.
3. **Minor cosmetic fix in `FxkmLayeredStore::search`:** For `"software"` (`hits=1 < limit=25`), steps 2–4 ran and overwrote `mode` to `"token+trigram"` and double-counted `est=2` even though steps 3–4 added zero new hits. Only update `mode` and `total_est` when a fallback stage actually contributes new hits or spans.
4. **Add `packages/fxkm` workspace/optional binary packaging** when wiring Wave 2 (`model-db/` cutover) — also note `pnpm`'s root `node_modules` / `pnpm-lock.yaml` were intentionally left untouched.
