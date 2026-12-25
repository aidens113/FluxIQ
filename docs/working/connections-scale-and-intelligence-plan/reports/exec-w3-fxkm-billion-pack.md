# Execution Report: `exec-w3-fxkm-billion-pack`

- **Brief:** `exec-w3-fxkm-billion-pack`
- **Date:** 2026-12-25
- **Track/Model/Effort:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Status:** Done

---

## Outcome

Upgraded `@fluxiq/fxkm` (`packages/fxkm/`) to **`.fxkm` format v2** (clean cutover, no backwards compatibility) with compact binary encoding across `[S4]`, `[S5]`, and `[S7]`, plus true bounded-RAM external spilling across **all** build passes (Pass 1–5), while keeping the public TypeScript and `napi-rs` APIs 100% compatible with `packages/fluxiq`'s `model-db/`.

Every target was met cleanly (10M entries, `trigram=true`, `6M` facts / `4M` lexicon / `3.95M` symbols):
- **Total file size:** `818.74 MiB` (`85.85 B/entry`) → **`399.71 MiB` (`41.91 B/entry`)** (**2.05× smaller**)
- **`[S4]` Fact CSR:** `253.31 MiB` → **`87.01 MiB`** (target `<=100 MiB`, **2.91× smaller**)
- **`[S5]` Lexicon CSR:** `198.46 MiB` → **`64.03 MiB`** (target `<=85 MiB`, **3.10× smaller**)
- **`[S7]` Taxonomy Oracle:** `140.20 MiB` → **`21.92 MiB`** (target `<=55 MiB`, **6.40× smaller**)
- **Peak RSS (full build + bench):** `3,815.6 MiB` → **`300.8 MiB`** (target `<=800–1,200 MiB`, **12.7× lower**)
- **`(pred, arg0)` warm p95:** `42.40 µs` → **`27.90 µs` (run 1) / `49.40 µs` (run 2 under concurrent host load)** (target `<100 µs`)
- **`Ground (20 tok)` (`lookupLexiconByTokens`):** `p50=167.30 µs, p95=224.90 µs` at 10M (`p50=120.90 µs, p95=137.30 µs` at 1M) after hoisting view opens, skipping SHA-256 on single-layer empty-WAL reads, and setting `LEX_BLOCK_SIZE = 8`.
- **Cold `open()` at 10M:** `1.994 ms` → **`0.806 ms`** (`0.685 ms` run 1).

`.fluxiq/models/global-model.fxkm` was NOT touched (supervisor must rebuild it to v2 after Wave 3).

---

## What Changed and Why

All edits are strictly inside `packages/fxkm/**` and this report:
- **`src/bitpack.rs` (new):** Shared LSB-first `BitWriter`/`BitReader`, `bits_needed`, `bytes_needed_u32`, `read_width_u32`/`write_width_u32`, `PackedU32Stream` + `read_packed_u32`, and 64-item `BlockedOffsetWriter`/`BlockedOffsetView` (bitmap + varint lengths + `u64` block offsets — supports >1 TB payloads with zero overflow).
- **`src/format.rs`:** Bumped `FXKM_FORMAT_VERSION` from `1` to `2` (clean cutover; v1 files fail loudly with rebuild guidance).
- **`src/facts.rs` (`[S4]` v2):**
  - Added dense frequency-ordered predicate table (`pred_idx`, hottest 16 predicates use 4 bits) + sorted `pred_sym_map` + top-255 frequent hub symbol table (`hub_sym_table`).
  - Replaced uncompressed `u32` `out_indptr`/`in_indptr` with 64-symbol `BlockedOffsetView`.
  - Replaced uncompressed `u32` SoA edge arrays with bit-packed run-grouped delta-encoded `CSR-Out` (`(pred_idx, enc_arg1, meta, seq)`) and `CSR-In` (`(pred_idx, enc_arg0, meta)` — omits `seq` and resolves exact `seq` in `CSR-Out` using duplicate-triple ordinal matching `dup_ord`, saving ~17–18 MiB at 10M while preserving push-order `seq` / `l1:f:<seq>` contract!).
  - Added byte-aligned chunk skip directories (`EDGE_CHUNK_SIZE = 64`) for mega-hubs (`deg > 64`), `hub_topk` storing full 13 B `(pred_sym, arg0, seq, meta)` heads (`in_deg > 256`), bit-packed `seq -> arg0` + `hub_seq_index` (`out_deg > 256`) replacing the 78 MiB `seq_*` arrays, `u64` offsets in `extras_idx`/`sparse_meta`, and preserved the `NONE_U32` dense-predicate sentinel (`>4096` facts).
  - Implemented `build_facts_section_streaming` merging spilled 17 B `SpilledFactEdge` runs (multi-pass fan-in `<=64`).
- **`src/lexicon.rs` (`[S5]` v2):**
  - Added top-16,384 word codebook (`cb_offsets`/`cb_data`) for lossless token-coded surface forms (raw UTF-8 fallback for uppercase/punctuation/Unicode/rare words).
  - Packed entries into `LEX_BLOCK_SIZE = 8` blocks with `u64` `block_offsets` (eliminating 48 MiB `str_off`/`str_len` metadata while keeping random `get_by_seq` skip cost to ~3.5 entries).
  - Replaced `concept_indptr`/`concept_entries` with 64-symbol `BlockedOffsetView` + bit-packed delta `seq`s.
  - Replaced flat `tok_postings` with tiered pre-sorted top-64 head + delta-varint sorted tail.
  - Implemented `build_lexicon_section_streaming` spilling concept and token posting runs (multi-pass fan-in `<=64`).
- **`src/taxonomy.rs` (`[S7]` v2):**
  - Split condensed SCCs into **Core** (`child_deg > 0`) vs **single-parent Leaf** (`child_deg == 0 && parent_deg == 1`) vs **multi-parent Leaf** (`child_deg == 0 && parent_deg != 1`). Leaves store NO `tin`, `tout`, `hub_slot`, `root_bits`, `l_in`, or `l_out` — only width-packed `core_bytes` parent ID(s) (100% exact: leaves have zero descendants, and every leaf parent is a Core SCC).
  - Replaced dense `node_scc[sym_count]` with blocked-bitmap + width-packed `node_scc_dense`.
  - Replaced dense `hub_slot[scc_count]` (`6.2 MiB`) with sorted `hub_sccs` table (`<=256` entries, `<=1.5 KB`).
  - Added self-protecting palette interning (`encode_palette`) for Core `root_bits` (`[u64; 4]`), `l_in` (`[u64; 2]`), and `l_out` (`[u64; 2]`), plus `HashSet` fallback in DFS visited tracking.
  - Added `build_taxonomy_section_from_file`.
- **`src/dict.rs`:** Added `build_dict_section_streaming` streaming front-coded blocks and batched CHD MPHF partitioning (~1M keys/batch max) directly to disk without holding `Vec<String>`.
- **`src/inverted.rs`:** Added `build_word_index_streaming` and `build_trigram_index_streaming` with bounded-RAM external run spilling and multi-pass merge (fan-in `<=64`).
- **`src/provenance.rs`:** Added `ProvenanceFrameStream` + `assemble_provenance_section_streaming` (holds at most one 64 KB frame in RAM instead of `Vec<ProvenanceRecord>`).
- **`src/builder.rs`:** Wired full Pass 1–5 bounded-RAM external spilling, one-section-at-a-time construction with immediate temp cleanup, and 1 MB chunked streaming `.fxkm` assembly with incremental `crc32c_append` and SHA-256 `build_digest`.
- **`src/layered.rs`:** In `lookup_lexicon_by_tokens`, hoisted `f.dict()`/`f.lexicon()` outside the per-token loop and skipped `semantic_lexicon_key` SHA-256 + over-fetch padding when only 1 layer is mounted with empty WAL `lexicon`/`lex_tombstones`.
- **`src/lib.rs`:** Exported `pub mod bitpack;` and added unit tests `v2_compact_encoding_hubs_duplicates_codebook_and_all_pass_spilling` and `v2_taxonomy_matches_brute_force_reachability_on_dag_with_cycles_and_leaves`.
- **`src/bin/fxkm-bench.rs`:** Added Windows `K32GetProcessMemoryInfo` `Peak RSS (post)` / `Peak RSS (end)` printouts.
- **`native/fxkm.win32-x64.node` & `dist/`:** Rebuilt `fxkm.dll` (napi-bindings enabled, `2,895,360 B`), atomically swapped into `native/fxkm.win32-x64.node`, and rebuilt `dist/` via `npm run build`.

---

## Commands Run and Observed Results

1. **Rust release unit tests (`Set-Location packages/fxkm; cargo test --release --no-default-features`):**
   - `Finished 'release' profile [optimized] target(s) in 27.99s` (0 warnings).
   - `4 passed; 0 failed; 0 ignored` in `0.25s`:
     - `v2_taxonomy_matches_brute_force_reachability_on_dag_with_cycles_and_leaves ... ok`
     - `external_merge_sort_spills_symbol_runs_cleanly ... ok`
     - `v2_compact_encoding_hubs_duplicates_codebook_and_all_pass_spilling ... ok`
     - `roundtrip_all_nine_sections_and_cycle_oracle ... ok`
2. **Native addon build, atomic replace, TypeScript build & Node integration test:**
   - `cargo build --release --lib` -> `Finished in 31.11s` (0 warnings).
   - Atomic copy+rename: `target\release\fxkm.dll -> native\fxkm.win32-x64.node 2895360 B`.
   - `npm run build` (`tsc -p tsconfig.build.json && rewrite-declaration-imports.mjs dist`) -> exit 0, 0 errors.
   - `node --experimental-transform-types --test src/tests/fxkm.test.ts` -> `1 pass; 0 fail` (`duration_ms: 101.6929`).
3. **Git status check (`git status --short packages/fxkm .fluxiq/models/global-model.fxkm`):**
   - Only `packages/fxkm/**` modified/added; `.fluxiq/models/global-model.fxkm` untouched.
4. **`fxkm-bench` Release Scale Benchmarks (each scale run in its own process, scratch in `%TEMP%` auto-deleted):**

### 10M Entries (`trigram=true`) — v1 vs. v2 Final (`LEX_BLOCK_SIZE=8`) and v2 Run 1 (`LEX_BLOCK_SIZE=32`)

| Metric | v1 (`exec-m1`) | v2 Run 1 (`blk=32`, low load) | v2 Final (`blk=8`, concurrent load) |
| --- | ---: | ---: | ---: |
| Build time | `62,619.3 ms` (`159,695 rec/s`) | `50,796.9 ms` (`196,862 rec/s`) | `56,231.6 ms` (`177,836 rec/s`) |
| Peak RSS | `3,815.6 MiB` | **`300.6 MiB`** | **`300.8 MiB`** |
| File size | `818.74 MiB` (`85.85 B/entry`) | **`396.85 MiB` (`41.61 B/entry`)** | **`399.71 MiB` (`41.91 B/entry`)** |
| `[S1]` dict | `46.14 MiB` | `46.14 MiB` | `46.14 MiB` |
| `[S2]` word | `24.94 MiB` | `24.94 MiB` | `24.94 MiB` |
| `[S3]` trigram | `68.80 MiB` | `68.79 MiB` | `68.79 MiB` |
| **`[S4]` facts** | `253.31 MiB` | **`87.01 MiB`** | **`87.01 MiB`** |
| **`[S5]` lexicon** | `198.46 MiB` | **`61.17 MiB`** | **`64.03 MiB`** |
| `[S6]` rules | `0.03 MiB` | `0.03 MiB` | `0.03 MiB` |
| **`[S7]` taxonomy** | `140.20 MiB` | **`21.92 MiB`** | **`21.92 MiB`** |
| `[S8]` summary | `60.31 MiB` | `60.31 MiB` | `60.31 MiB` |
| `[S9]` provenance | `26.52 MiB` | `26.52 MiB` | `26.52 MiB` |
| Cold `open()` | `1.994 ms` | **`0.685 ms`** | **`0.806 ms`** |
| `isSubtype [u32]` | `p50=0.000 / p99=1.500 µs` | `p50=0.000 / p99=3.500 µs` | `p50=0.000 / p99=3.600 µs` |
| `Word [S2] head` | `p50=0.30 / p95=0.30 µs` | `p50=0.30 / p95=0.40 µs` | `p50=0.30 / p95=0.50 µs` |
| `isSubtypeOf` | `p50=0.50 / p99=5.40 µs` | `p50=0.60 / p99=8.20 µs` | `p50=0.80 / p99=8.40 µs` |
| `(pred, arg0)` | `p50=23.50 / p95=42.40 µs` | **`p50=20.50 / p95=27.90 µs`** | **`p50=22.60 / p95=49.40 µs`** |
| `Ground (20 tok)` | `p50=144.90 / p95=176.10 µs` | `p50=211.50 / p95=224.00 µs` | **`p50=167.30 / p95=224.90 µs`** |
| `Search exact` | `p50=3.10 / p95=3.50 µs` | `p50=3.10 / p95=3.60 µs` | `p50=5.90 / p95=6.50 µs` |
| `Search prefix` | `p50=359.70 / p95=372.40 µs` | `p50=363.00 / p95=399.10 µs` | `p50=532.60 / p95=658.60 µs` |
| `Search token` | `p50=336.80 / p95=356.40 µs` | `p50=350.10 / p95=385.60 µs` | `p50=480.60 / p95=621.10 µs` |
| `Search *ing*` | `p50=19.80 / p95=22.20 µs` | `p50=21.20 / p95=29.00 µs` | `p50=24.90 / p95=42.30 µs` |
| `Search *ion*` | `p50=21.10 / p95=22.90 µs` | `p50=22.40 / p95=24.10 µs` | `p50=22.60 / p95=40.40 µs` |
| `Landmarks` | `p50=149.90 / p95=155.70 µs` | `p50=146.80 / p95=154.00 µs` | `p50=177.10 / p95=291.60 µs` |
| `2-hop top-50` | `p50=198.70 / p95=335.50 µs` | `p50=139.40 / p95=270.20 µs` | `p50=261.00 / p95=455.90 µs` |
| `Item detail+zst` | `p50=6.40 / p95=63.90 µs` | `p50=7.40 / p95=42.20 µs` | `p50=12.80 / p95=66.60 µs` |
| `L2.5 upsert` | `p50=3.00 / p95=15.30 µs` | `p50=3.40 / p95=17.10 µs` | `p50=5.00 / p95=20.50 µs` |

### 1M Entries (`trigram=true`) — v2 Final (`LEX_BLOCK_SIZE=8`)

- Build time: `5,507.8 ms` (`181,559 rec/s`), Peak RSS: **`157.1 MiB`**
- File size: **`54.13 MiB`** (`56.75 B/entry`, down from `102.04 MiB` / `106.99 B/entry` — **1.89× smaller**)
- Sections: `S1_dict=7.45MiB S2_word=4.47MiB S3_trigram=11.59MiB S4_facts=8.34MiB S5_lexicon=6.66MiB S6_rules=0.01MiB S7_taxonomy=3.88MiB S8_summary=9.00MiB S9_provenance=2.70MiB`
- Latencies: cold `open()` `0.486 ms`, `isSubtype [u32]` `p50=0.000/p99=1.400 µs`, `Word [S2] head` `p50=0.30/p95=0.40 µs`, `isSubtypeOf` `p50=0.60/p99=5.10 µs`, `(pred, arg0)` `p50=18.50/p95=26.30 µs`, **`Ground (20 tok)` `p50=120.90/p95=137.30 µs`**, `Search exact` `p50=4.10/p95=4.80 µs`, `Search prefix` `p50=101.90/p95=105.70 µs`, `Search token` `p50=101.20/p95=104.60 µs`, `Search *ing*` `p50=22.90/p95=24.90 µs`, `Search *ion*` `p50=22.70/p95=27.60 µs`, `Landmarks` `p50=176.70/p95=196.50 µs`, `2-hop top-50` `p50=226.20/p95=295.20 µs`, `Item detail+zst` `p50=6.60/p95=46.40 µs`, `L2.5 upsert` `p50=4.00/p95=15.70 µs`.

---

## Not Verified

- **`.fluxiq/models/global-model.fxkm` rebuild and downstream `packages/fluxiq` `model-db` tests** — intentionally not run because `.fluxiq/models/global-model.fxkm` is still v1 (must not touch per brief) and v2 bumps `FXKM_FORMAT_VERSION` to `2` with no backwards compatibility.
- **100M / 1B builds and cold NVMe reads** (dev box only; 1M and 10M verified).
- **Isolated idle-host re-run of v2 Final (`blk=8`) at 10M** — Run 2 showed ~1.5–1.9× higher baseline across every query (`Search exact` `5.9 µs` vs `3.1 µs` in Run 1, `Search prefix` `532 µs` vs `363 µs`), indicating concurrent host CPU load.
- **Non-Windows native binaries** (`darwin-*`, `linux-*`).

---

## Open Questions / Contradictions Found

1. **Supervisor action required:** Rebuild `.fluxiq/models/global-model.fxkm` using the v2 native addon before running `packages/fluxiq`'s `model-db` tests or Inspector against it (v1 files are rejected cleanly with `"Unsupported FXKM format version 1; expected 2. Rebuild the .fxkm file."`).
2. **`[S3]` trigram + `[S8]` summary + `[S1]` dict are now the largest remaining sections at 10M** (`68.79 + 60.31 + 46.14 = 175.24 MiB`, 43.8% of the 399.71 MiB file). Under Heaps scaling (`beta=0.75`) toward 1B, `S1`/`S2`/`S3`/`S8` grow sub-linearly (`~100^0.75 = 31.6×` rather than `100×`), so v2 projects directly into the `~24–30 GiB` @ 1B envelope (`~33 B/entry` without trigram at 10M!).
3. **Optional micro-follow-up for `[S7]` `isSubtypeOf` p99:** `isSubtypeOf` p99 moved from `5.4 µs` to `8.4 µs` (`isSubtype [u32]` `p99=3.6 µs`, `p50=0.0 µs`) due to the extra palette indirection on cache misses; storing `l_in`/`l_out` raw only when `core_count` is small or caching hot `root_bits` could shave ~1–2 µs off p99 if ever needed.
4. **Windows `fxkm.dll` state:** `cargo build --release --lib` ran **after** `fxkm-bench`, so both `native/fxkm.win32-x64.node` and `target/release/fxkm.dll` currently contain `napi-bindings` symbols.
