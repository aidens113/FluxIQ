# Billion-Scale Symbolic Model Database Redesign (`FXKM` Architecture Report)

- **Brief:** `db-billion-scale-architect`
- **Date:** 2026-12-24
- **Status:** Architecture proposal (planning only; zero code/DB changes made)
- **Host baseline measured:** Node `v22.11.0`, `win32 x64`, `31.8 GB` RAM, `12` logical CPUs, `.fluxiq/models/global-model.sqlite` (`253,292,544` bytes / `241.56 MiB`)

---

## Executive Summary & Verdict

**Outcome:** Complete redesign specification for scaling FluxIQ's Symbolic Connections Model Database to **1,000,000,000 (1B) total logical entries** (`~600M` facts, `~400M` lexicon entries, rules) with **sub-millisecond warm lookup/search latency**, single-file-per-layer distribution, and zero-copy startup.

**Recommended Winner — Option C: Tiered Hybrid `FXKM` Engine**
1. **Immutable, 4 KB-aligned, memory-mapped single-file binary container (`.fxkm`)** for read-only **L1 (Global)** and **L2 (Environment-Class)** layers — powered by a compact **Rust `napi-rs` zero-copy engine** (`memmap2`, prebuilt npm binaries for `win32`/`darwin`/`linux`, browser-safe contract separation).
2. **Small mutable WAL overlay (L2.5 Workspace)** using an embedded Rust WAL/KV delta (`redb` or `rusqlite` WAL) merged natively inside the same FFI call in `L3 > L2.5 > L2 > L1` precedence order, with explicit **tombstones** and background compaction to `.fxkm` once L2.5 exceeds threshold (`~500K–1M` rows).
3. **Cold provenance separation**: Keep `source`, `license`, `metadata`, and legacy string record IDs in a zstd-compressed cold section inside the same `.fxkm` file so hot indexes shrink **10–18×** relative to the current SQLite database (`24.2 GiB` total / `15.6 GiB` hot core at 1B entries under Heaps vocabulary scaling vs. **`438.1 GiB`** extrapolated for the current SQLite format).

**Key Empirical Findings from Probing `.fluxiq/models/global-model.sqlite` (253.3 MB)**
1. **6.17× storage amplification:** Raw encoded payload + symbol UTF-8 bytes total only **`41.05 MB` (16.2%)**; B-tree indexes/autoindexes consume **`115.00 MB` (45.4%)**, data tables **`96.88 MB` (38.2%)**, and FTS5 trigram **`41.41 MB` (16.4%)**.
2. **54.6% symbol-table pollution:** **`563,739` of `1,032,676` symbols** (`73.2%` of symbol UTF-8 bytes: `25.46 MB` → `6.83 MB`!) are **never referenced** by any indexed column — they are opaque record IDs (`l1.conceptnet.<24-hex>`), `source`, `license`, and `metadata` strings interned into the same global table by `record-codec.ts`. That inflates `"con"` trigram hits by **25.2×** (`235,502` → `9,359`).
3. **Hard V8 crash cliff at ~16.78M symbols:** `reader.ts` and `symbol-interner.ts` build `Map<string, number>` in JS. V8 enforces a hard `2^24 = 16,777,216` entry cap on `Map` — Node.js crashes before reaching even 20M unique symbols.
4. **`is_a` is NOT a tree or even a DAG (cross-team data bug):** Real v2 `is_a` has `94,171` nodes, `121,329` edges, `13,756` multi-parent nodes (`14.6%`), `27,190` non-tree edges (`22.4%`), `3,307` back-edges (cycles), and **1 giant strongly connected component (SCC) of `3,251` concepts**. Naive Euler-tour `(tin, tout)` alone is mathematically invalid here; **SCC condensation + spanning-forest Euler-tour + root-bitset + BFL** is required (and ConceptNet cyclic edges should be quarantined at training time).
5. **Honest physics pushback:** Unconstrained middle-substring `*foo*` (e.g., `*ing*` hits **13.6%** of indexed symbols even after cleanup — `~18M–136M` hits at 1B!) with exact `ORDER BY length(text)` and exact `totalCount` is **physically impossible** in `≤1 ms` on 1B entries. Sub-1 ms is achievable for **exact**, **prefix**, **word-token top-K**, **graph-hop top-K**, **`is_a` subsumption**, **precomputed landmark load**, and **bounded/selective trigram** queries.

---

## 1. Audit of Current Bottlenecks

All line references correspond to the current working tree on `exp/connections`.

### 1.1 Empirical Byte Breakdown of `.fluxiq/models/global-model.sqlite`

Measured directly via read-only `dbstat` and table scans (`page_size = 4096`, `page_count = 61,839`, `freelist_count = 0`, exact sum = `253,292,544` bytes; `538,429` logical records = `470.43 B/record`):

| Family | Object | Bytes | % of File | Notes |
| --- | --- | ---: | ---: | --- |
| **Symbols** | `sqlite_autoindex_symbols_1` | 39,301,120 | 15.5% | `UNIQUE` text B-tree (4.46 MB unused slack) |
| | `symbols` | 35,057,664 | 13.8% | `1,032,676` rows, avg `24.65 B` text, max `136 B` |
| | `symbols_fts_data` | 30,924,800 | 12.2% | Trigram postings over polluted symbols |
| | `symbols_fts_docsize` | 10,379,264 | 4.1% | Stored even with `detail = 'none'` |
| | `symbols_fts_idx` + `config` | 110,592 | 0.04% | FTS5 metadata |
| | *Subtotal Symbols* | *115,773,440* | *45.7%* | Raw UTF-8 = `25.46 MB`; indexed-only = **`6.83 MB`** |
| **Facts** | `facts` | 27,140,096 | 10.7% | `323,361` rows; `payload` avg `27.84 B` (max `40 B`); `id` avg `34.42 B` |
| | `sqlite_autoindex_facts_1` | 15,761,408 | 6.2% | Redundant string PK B-tree (`facts.id` = `11.13 MB`) |
| | `idx_facts_pred_arg0` / `arg0_pred` / `arg1_pred` | 14,065,664 | 5.6% | ~4.69 MB each (`arg0` null: `0`; `arg1` null: `165`) |
| | *Subtotal Facts* | *56,967,168* | *22.5%* | Raw `payload` = `9.00 MB` (**6.33× bloat**) |
| **Lexicon** | `lexicon_tokens` | 17,399,808 | 6.9% | `386,769` rows (`231,708` phrases; `305,839` distinct) |
| | `idx_lexicon_tokens_token` | 17,358,848 | 6.9% | Covering index `(token_id, entry_id)` |
| | `lexicon` | 17,240,064 | 6.8% | `215,009` rows; `payload` avg `30.61 B` (max `110 B`); `id` avg `32.71 B` |
| | `idx_lexicon_tokens_entry` | 15,872,000 | 6.3% | String `entry_id` index purely for deletes |
| | `sqlite_autoindex_lexicon_1` | 10,039,296 | 4.0% | Redundant string PK B-tree (`lexicon.id` = `7.03 MB`) |
| | `idx_lexicon_concept` | 2,555,904 | 1.0% | `(concept_id)` |
| | *Subtotal Lexicon* | *80,465,920* | *31.8%* | Raw `payload` = `6.58 MB` (**12.23× bloat**) |
| **Rules & Meta** | `rules`, `rule_triggers`, indexes, `meta`, `schema` | 86,016 | 0.03% | `59` rules (avg `95.49 B`), `220` triggers |
| **TOTAL** | | **253,292,544** | **100.0%** | Raw payloads + all symbol UTF-8 = `41.05 MB` (**6.17×**) |

Top predicates (`facts`): `is_a` `121,329` (37.5%), `used_for` `39,549`, `wikidata_id` `27,434`, `negates` `23,332`, `capable_of` `22,580`, `has_prerequisite` `22,550`, `action_frame` `20,108`, `causes` `16,684`, `part_of` `4,988`. Top degrees: `arg0` `person=1,333`, `people=1,092`, `book=350`; `arg1` `software=7,533`, `physical_object=5,188`, `file_format=4,079`, `region=3,965`, `geographic_region=3,874`.

### 1.2 Code-Level Bottlenecks

| Component | Exact Defect | Impact at 1M (Measured) | Impact at 100M / 1B |
| --- | --- | --- | --- |
| `schema.ts:116–253` | Uses `sqlite3` v6.0.1 async driver: every `run`/`get`/`all`/`each` hops JS ↔ C++ ↔ libuv worker pool (default 4 threads). | ~100–300 µs round-trip overhead per `await`; `db.each` invokes `1,032,676` JS callbacks on load. | Pool starvation under concurrent Planner + Inspector traffic. |
| `reader.ts:84–133` | `loadSymbolTable()` streams entire `symbols` table (`SELECT id, text ... ORDER BY id ASC`) into JS `string[]`; `ensureSymbols()` builds `Map<string, number>`. | **1,011–2,029 ms cold start**; ~200+ MB V8 heap per mounted layer. | **Fatal crash at `16,777,217` symbols** (V8 `Map` hard limit `2^24`); OOMs V8 heap long before 1B strings. |
| `record-codec.ts:122–132, 177–191` & `symbol-interner.ts:18` | Interns `id`, `source`, `license`, and `metadata` strings into the same global `symbols` table (and `symbol-interner.ts` uses JS `Map`). | `563,739` unindexed symbols (`54.6%`), `73.2%` wasted text bytes, polluted FTS5 (`con`: `235,502` vs `9,359`). | Record IDs (`l1.<src>.<hash>`) grow **1:1 with N**, forcing **1B+ symbol rows** even when vocabulary plateaus. |
| `search.ts:81–122, 133, 160–332` | Calls `ensureSymbolTable()`, then runs **5 sequential `await`s** (6 if `isModelIdQuery`): (1) `symbols_fts` `LIKE ?` + `symbols` rowid verification + `lower()`/`length()` sort before `LIMIT`; (2) `lookupConceptSearchRows` 3-way `UNION ALL` + `ROW_NUMBER()` decoding full blobs just to read `evidenceGrade`; (3) `facts` 3-column `OR` + `ORDER BY id`; (4) `lexicon` `UNION` + `lexicon_tokens`; (5) `rules` `LEFT JOIN` with unconditional `OR lower(r.id) LIKE ?`. Queries with `.` / `:` trigger full-table `lower(id) LIKE` scans across `facts` and `lexicon`. | Warm p50/p95: `checkout` `2.74/3.52 ms`, `currency` `6.23/7.11 ms`, `has_prerequisite` `6.88/8.24 ms` (from `connections-search-performance-plan.md`). | Common trigrams + 3-way `OR` + `ROW_NUMBER()` over multi-million-degree hubs take **seconds to minutes**. Queries of 1–2 chars bypass FTS5 trigram entirely (full scan). |
| `search.ts:337` & `layered-db.ts:244` | `totalCount` is set to `sorted.length` / `merged.length` after `fetchBudget = limit + offset`. | Incorrect pagination counts past page 1. | Misleading UI pagination; true exact count is infeasible for broad matches. |
| `reader.ts:200–388` & `search.ts` | Always decodes binary `payload` blobs into full JS objects (`decodeFactBinary`, `decodeLexiconBinary`, `decodeRuleBinary`) even when only `layer`, `evidenceGrade`, or concept label is needed. | High GC/allocation churn per hit; `evidenceGrade` is missing as an indexed column on `facts`/`lexicon`. | Unacceptable overhead for a planner running thousands of lookups/sec. |
| `subgraphs.ts:165–263` | `queryLandmarkSubgraph()` runs `GROUP BY` degree scans across all of `facts` (twice) and `lexicon` on every initial load, plus calls `ensureSymbols()`. | **`1,530 ms`** cold initial graph load. | Full scan of `2B+` index rows — **tens of minutes**. |
| `layered-db.ts:68–246` | Opens independent SQLite handles with separate full JS symbol tables; merges hits/facts in JS by ID; **no tombstone support** to suppress/delete noisy L1/L2 facts from L2.5. | Multiplies RAM & cold-start cost by mounted layer count. | Cannot retract bad L1/L2 knowledge without rebuilding immutable base packs. |
| `writer.ts:113–203` | `pending.push(stmt.run(...))` queues **every** row's Promise (`~1.96M` promises in v2!) simultaneously before `Promise.all(pending)`. | Huge transient RAM spike during v2 bulk build. | **Guaranteed OOM** during 10M+ builds; single-threaded Node/SQLite ingest. |
| `incremental-writer.ts:56–72, 111–118` | Loads entire `symbols` table into in-memory `interner` on open; `refreshCountMeta()` executes **3 full `SELECT COUNT(*)` scans** on every upsert/delete; never GCs orphaned symbols. | Hidden O(N) write penalty. | Every single L2.5 learning write degrades linearly with table size. |
| `compile.ts:31–59, 76–296` | Materializes all facts, lexicon, rules into JS arrays/`Map`s; `createLazyClosure` memoizes transitive `is_a` ancestors/descendants as `Set<string>` per concept. | Works only for tiny compact core (`FLUXIQ_GLOBAL_MODEL_V1`). | **O(N²) RAM** worst case on deep/cyclic taxonomies; cannot host 1M+, let alone 1B entries. |

---

## 2. Physics & Scaling Math (1M / 10M / 100M / 1B Entries)

### 2.1 Workload Model Assumptions

To avoid ambiguous "entry" counts, we define **N total logical entries** using v2's measured record ratio (`60%` facts, `40%` lexicon, sparse rules — e.g., at **1B entries**: `600M` facts, `400M` lexicon entries, up to `1M` rules/templates). Because vocabulary grows sublinearly in real corpora (Heaps' Law $V = K \cdot N^\beta$) while worst-case entity-heavy graphs can approach linear growth, we quantify **both**:

- **Sub-case A (Realistic Heaps vocabulary, $\beta = 0.75$):** Calibrated to v2's `468,937` indexed symbols at `538,429` records → `132.7M` distinct indexed symbols at `1B` entries (`~25M` `is_a` concepts at v2's `20.1%` share; wait — using `25%` conservatively = `33.2M` `is_a` nodes).
- **Sub-case B (Worst-case linear stress, $\beta = 1.0$):** `1.0B` distinct indexed symbols at `1B` entries (`200M` `is_a` concepts) — every new entry introduces a unique symbol.

### 2.2 Storage Footprint Comparison Across Scales

| Total Entries ($N$) | Current SQLite + FTS5 (`470.4 B/rec`, 1:1 ID syms) | Lean SQLite (int PKs, no unindexed syms, no `docsize`) | `FXKM` Hot Core (no trigram, Heaps) | `FXKM` Hot Core (+bounded trigram, Heaps) | `FXKM` Cold Prov. (zstd 64 KB frames) | `FXKM` Total Disk (Heaps, +tg) | `FXKM` Stress Total (`1B` distinct syms, +tg) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1M** | `0.44 GiB` (`0.47 GB`) | `0.16 GiB` | `0.03 GiB` | `0.03 GiB` | `0.01 GiB` | **`0.04 GiB`** | — |
| **10M** | `4.38 GiB` (`4.70 GB`) | `1.32 GiB` | `0.21 GiB` | `0.24 GiB` | `0.07 GiB` | **`0.32 GiB`** | — |
| **100M** | `43.81 GiB` (`47.04 GB`) | `11.61 GiB` | `1.75 GiB` | `1.95 GiB` | `0.75 GiB` | **`2.69 GiB`** | — |
| **1B** | **`438.12 GiB`** (`470.4 GB`) | **`107.18 GiB`** | **`15.60 GiB`** | **`16.71 GiB`** | **`7.45 GiB`** | **`24.16 GiB`** | **`49.10 GiB`** (`30.5 GiB` hot no-tg) |

*Note on byte derivations for `FXKM` (1B entries):*
- **Facts Hot (`600M` × `15.2 B` = `8.49 GiB`):** `CSR-Out` sorted by `(arg0, pred, arg1)` with pred-run headers, delta-encoded `arg1`, inline `layer|grade|hasExtra|arg1Kind` byte, Elias-Fano `indptr` (`~6.5 B/edge`) + `CSR-In` sorted by `(arg1, pred, arg0)` (`~7.5 B/edge`, or `+1.5 B/edge` if storing explicit `out_edge_idx` for direct detail jumps) + rare-fact extra-args sidecar (`~10% × 12 B = 1.2 B/fact`).
- **Lexicon Hot (`400M` × `12.5 B` = `4.66 GiB`):** Concept-grouped CSR (`concept -> entries`, `~6.0 B`) + token-grouped inverted CSR (`token -> (concept, polarity, layer, grade, weight_q8)`, `1.8` tokens × `~3.5 B` compressed = `~6.3 B`).
- **Symbol Dictionary (`9.4 B/sym`):** Front-coded 32-key sorted blocks (`~8.5 B/sym` after prefix sharing on `14.56 B` mean UTF-8, `~0.5 B` block pointer table) + PTHash/CHD MPHF (`~3.0 bits/key ≈ 0.38 B/sym`). `132.7M` syms = `1.16 GiB`; `1B` syms = `8.75 GiB`.
- **Word-Token Inverted Index (`4.4 B/sym`):** Splits symbols on `_`, ` `, `:`, `/`, `-` (`~2.2` tokens/sym × `~2.0 B` delta/BP128/Roaring posting). `132.7M` syms = `0.54 GiB`; `1B` syms = `4.10 GiB`.
- **Optional Bounded Trigram Index (`9–12 B/sym`):** Curated symbols only (never record IDs!). `132.7M` syms = `1.11 GiB`; `1B` syms (`12.44B` postings at ~1 B/posting) = `11.18 GiB`.
- **`is_a` Reachability Oracle (`24 B/taxonomy node`):** `scc_id` (`4 B`) + `tin`/`tout` (`8 B`) + root-hub bitset/BFL-128 (`12–16 B` avg incl. condensed non-tree edges). `33.2M` nodes = `0.74 GiB`; `200M` nodes = `4.47 GiB`.
- **Cold Provenance (`1B` × `8.0 B` = `7.45 GiB`):** Original `id`, `source`, `license`, `metadata` zstd-compressed in 64 KB frames (~5–6× compression on repetitive strings/prefixes).
- **Compression ratio check:** `FXKM` Sub-case A (`24.16 GiB`) is **18.1× smaller** than current SQLite (`438.12 GiB`) and **4.4× smaller** than Lean SQLite (`107.18 GiB`).
- **Addressing width:** `uint32` `symId` covers up to `4.29B` distinct symbols (`1B` fits cleanly; header carries `sym_id_width: 4 | 5` for future >4.2B growth). All file/section/block byte offsets MUST be **`uint64`** (`24–49 GiB` exceeds `4 GiB`).

### 2.3 B-Tree Depth vs. Flat `FXKM` Lookup Mechanics

For 4 KB SQLite pages (~75% fill factor):
- Integer covering index (`pred_id, arg0_id, rowid`, ~14 B/entry → fanout `F ≈ 215`): depth `3` at 1M, `3–4` at 10M, `4` at 100M, **`4–5` at 1B**.
- Text PK autoindex (`facts.id` avg `34.4 B`, ~42 B/entry → fanout `F ≈ 72`): depth `4` at 1M, `5` at 100M, **`5–6` at 1B**. Following a secondary index hit to `facts.payload` crosses **2 separate B-trees = 8–11 page touches** cold (`~0.8–1.3 ms` even for a single point read!).
- **`FXKM` exact lookup (`text -> symId -> fact slice`):**
  1. `MPHF(text)` (`~50 MB` at 132.7M syms; RAM-resident): **0 disk reads** (~30 ns).
  2. Verify string in front-coded 32-key block: **1 read** (~100 ns warm / ~100 µs cold NVMe).
  3. Read `Elias-Fano` `indptr[symId..symId+1]` (compact, RAM-resident): **0–1 read**.
  4. Read contiguous `CSR-Out` edge slice (binary-search `pred_id` inline): **1 read** (~100 ns warm / ~100 µs cold NVMe).
  - **Total: 2–3 memory/page touches** — **O(1)** independent of $N$ from 1M to 1B!

### 2.4 NVMe Random I/O vs. RAM Working-Set Budget

| Medium | Random 4 KB Read Latency | Max Sequential Reads in `1 ms` | Practical Safe Budget (`1 ms` incl. CPU/syscall) |
| --- | ---: | ---: | ---: |
| L3 CPU cache | `10–15 ns` | `~66,000` | `>10,000` |
| DRAM (OS page cache hit) | `60–100 ns` | `~10,000` | `1,000–5,000` |
| Gen4 NVMe (cold QD1) | `60–120 µs` | `8–16` | **`3–5` sequential reads** |
| Gen4 NVMe (cold QD32 parallel) | `~1.5–2 µs` amortized | `~500` (if independent!) | `50–100` pipelined reads |
| Gen3 NVMe / SATA SSD (cold QD1) | `100–500 µs` | `2–10` | `1–4` sequential reads |

**Implication for RAM hardware:**
- On a **32 GB dev machine** (`31.8 GB` measured): 1B Heaps hot core (`15.6–16.7 GiB`) *technically* fits in RAM alongside minimal OS processes, but OS + Node + browser (`~8–12 GB`) causes eviction churn on cold sections. Expect sub-1 ms on the **hot working set** and 0.3–2 ms on cold tails.
- On a **64 GB server/workstation**: entire 1B Heaps hot core (`16.7 GiB`) fits comfortably inside OS page cache with **zero eviction pressure**; even Sub-case B (`30.5 GiB` no-trigram) fits mostly warm.
- Current SQLite (`438 GiB`) and even Lean SQLite (`107 GiB`) **cannot fit** on 32 GB or 64 GB machines — guaranteeing heavy NVMe page-fault thrashing at 1B.

### 2.5 FTS5 Trigram Explosion Math (Empirical Proof)

Measured on the `468,937` **indexed-only** symbols (already stripped of `563,739` record IDs!):
- Distinct 3-grams: **`26,000`**; total postings: **`5,831,803`** (**`12.44` postings/symbol**).
- Top 10 3-gram hit rates in **clean** symbols:
  - `"ing"`: **`63,686` (13.6%)**
  - `"ion"`: `27,746` (5.9%)
  - `"ng "`: `26,975` (5.8%)
  - `"ng_"`: `24,624` (5.2%)
  - `"ter"`: `20,292` (4.3%)
  - `"ent"`: `19,367` (4.1%)
  - `"tio"`: `18,618` (4.0%)
  - `"ati"`: `17,445` (3.7%)
  - `"and"`: `14,696` (3.1%)
  - `" of"`: `14,646` (3.1%)
  - Selective control (`"xyz"`): `8` (0.0017%)

Projecting `"ing"` (13.6% selectivity) to 1B entries:
- Sub-case A (`132.7M` indexed symbols): **`18.0M` matching symbol IDs** (`~72 MB` uncompressed `uint32` / `~18–25 MB` compressed).
- Sub-case B (`1.0B` indexed symbols): **`136.0M` matching symbol IDs** (`~544 MB` uncompressed `uint32` / `~136–200 MB` compressed).
- Reading `544 MB` sequentially at `5 GB/s` Gen4 NVMe takes **`109 ms`** before checking a single string, verifying `LIKE`, decoding `length(text)`, or sorting — **109× over a 1 ms budget!** Even for `"ing"` ∧ `"ion"` (~0.8% → `8M` rows), exact verification + sort is **tens of milliseconds**.

### 2.6 Honest Pushbacks: What IS vs. IS NOT Possible at `≤1 ms` on 1B

| Query Class | `≤1 ms` on 1B? | Physics / Algorithmic Basis |
| --- | --- | --- |
| Exact symbol / concept / typed ID | **YES** (`<0.05 ms` warm, `<0.3 ms` cold) | MPHF + 1 front-coded block verify. |
| Prefix search (`"checko*"`) | **YES** (`<0.3 ms` warm, `<0.8 ms` cold) | Sorted front-coded dict range `[lo, hi)` + top-K cap. |
| Word-token / multi-word search (`"out_of_stock"`) | **YES for top-K** (`<0.5 ms` warm) | Pre-sorted top-K posting head (ordered by degree/layer/grade). |
| `is_a` subsumption `isSubtypeOf(a, b)` | **YES** (`~30 ns` warm, `<0.3 ms` cold) | SCC + Euler-tour + root-hub bitset + BFL + small L2.5 overlay. |
| `(pred, arg0)` fact lookup, trigger → rules | **YES** (`<0.05 ms` warm, `<0.3 ms` cold) | `CSR-Out` binary search + RAM-cached rules. |
| 1-hop / 2-hop neighborhood (top-K) | **YES warm** (`<0.5 ms`), `1–3 ms` cold | Pre-sorted top-K edge heads in `CSR-Out` / `CSR-In`. |
| Landmark initial graph load | **YES** (`<1 ms`, vs `1,530 ms` today) | Precomputed `landmark_snapshot` section. |
| **Unconstrained `*foo*` (common 3-gram) + exact `ORDER BY length(text)`** | **NO — PUSHBACK** | `"ing"` matches `18M–136M` rows; impossible to scan, verify, and sort inside 1 ms. Must serve **pre-ranked top-K posting head** (by importance/degree, length bucket) instead of global exact sort. |
| **Exact `totalCount` on broad multi-layer search** | **NO — PUSHBACK** | Deduplicating millions of matches across layers breaks 1 ms. Return exact count when `≤10,000`, otherwise `totalCountEstimate` + `hasMore: true`. |
| **1–2 char middle-substring (`*a*`, `*to*`)** | **NO — PUSHBACK** | Trigram index requires ≥3 chars. Restrict 1–2 char queries to **prefix** (`a*`) or **exact token** match. |
| **Arbitrary regex `/a.*b/` across 1B rows** | **NO — PUSHBACK** | Cannot index general regexes; offer as explicit opt-in slow scan/cancellation job, never on the `≤1 ms` path. |
| **Live incremental mutation of global CSR/MPHF/SCC** | **NO — PUSHBACK** | Rebuilding 1B global indices takes tens of minutes. Must use **immutable base + small mutable L2.5 WAL delta + background compaction**. |
| **Pure-JS or WASM32 engine at 1B scale** | **NO — PUSHBACK** | V8 `Map` crashes at `16.78M` entries; WASM32 caps at `4 GB` linear memory. Native `mmap` is mandatory. |
| **Zero-cold-start on cold spinning disk / SATA** | **NO — PUSHBACK** | SATA cold reads are `300–500 µs` each; 1B low-latency requires NVMe (+ RAM cache for full warm speed). |

---

## 3. Storage Architecture Comparison & Recommended Winner

### 3.1 Option Matrix

| Criterion | Option A: Lean SQLite + `better-sqlite3` | Option B: Embedded KV (LMDB / RocksDB) | **Option C (Winner): `FXKM` Immutable `mmap` + Rust `napi-rs` + Small WAL Overlay** | Option D: OLAP / Search (DuckDB / Tantivy standalone) |
| --- | --- | --- | --- | --- |
| **1B Disk Size (Heaps)** | `107.2 GiB` | `~60–140 GiB` (KV + redundant indexes) | **`24.2 GiB`** (`15.6 GiB` hot no-tg) | `~40–90 GiB` |
| **Single-File per Layer** | Yes (`.sqlite`) | No (LMDB: 2 files; RocksDB: dir) | **Yes (`.fxkm` immutable)** | No (Tantivy dir) |
| **Cold Open Time** | `1–5 ms` (w/o symbol load) | `2–10 ms` (RocksDB manifest replay) | **`<1–2 ms`** (`mmap` virtual only) | `10–50 ms` |
| **Exact / Fact Lookup (Warm)** | `~10–50 µs` (B-tree + sync FFI) | `~5–20 µs` (KV decode) | **`~0.5–5 µs`** (MPHF + flat CSR, zero-copy) | `1–10 ms` (DuckDB overhead) |
| **`is_a` Subsumption** | Recursive CTE / slow (`ms`) | App-level BFS/DFS (`ms`) | **`~30 ns` exact** (SCC+Euler+Bitset+BFL) | Poor (OLAP joins) |
| **Broad Search Control** | Poor (FTS5 trigram explodes) | Must hand-roll inverted index | **Tiered top-K word/prefix/bounded-tg** | Tantivy strong for text only |
| **1B Build Pipeline** | Slow single-writer B-tree (`hours`) | Moderate (RocksDB compaction stalls) | **Fast external merge-sort (`20–45 min`)** | Moderate |
| **Node.js Integration** | Sync `better-sqlite3` blocks event loop | Heavy C++ build (`node-gyp`), Windows LMDB fragility | **Prebuilt `napi-rs` binaries; sync hot path + `AsyncTask` cold path** | Extra daemon / heavy deps |
| **Best Role** | **Short-term 1M–10M bridge only** | Huge mutable L2.5 (`>50M` deltas) only | **Final 1M → 1B architecture** | Not recommended standalone |

### 3.2 Recommended Design: `FXKM` Container Layout (Single File per Read-Only Layer)

```text
+------------------------------------------------------------------------------+
| Header (64 B, magic="FXKM", fmt_ver, layer, flags, build_digest[32],         |
|         sym_count, sym_id_width, fact_count, lex_count, rule_count,          |
|         section_dir_offset: u64, section_count: u32, header_crc32c: u32)     |
+------------------------------------------------------------------------------+
| Section Directory (4 KB-aligned; entries: kind, flags, offset:u64, len:u64,  |
|                    crc32c:u32, uncompressed_len:u64)                         |
+------------------------------------------------------------------------------+
| [S1] Symbol Dictionary (HOT)                                                 |
|      - Front-coded sorted 32-key blocks (case-folded sort + canonical bit)   |
|      - Block offset array (u64 per block -> O(1) symId -> text)              |
|      - Sampled prefix directory (O(log(V/32)) prefix -> [symId_lo, symId_hi))|
|      - PTHash/CHD MPHF (text -> candidate symId; ~3 bits/key; zero false +)  |
+------------------------------------------------------------------------------+
| [S2] Word-Token Inverted Index (HOT)                                         |
|      - Token dict (prefix of S1 or separate compact token MPHF)              |
|      - Tiered postings: pre-sorted top-K head (by importance/degree/grade)   |
|        + Roaring / BP128 / Elias-Fano tail for multi-token AND & paging      |
+------------------------------------------------------------------------------+
| [S3] Bounded Trigram Accelerator (HOT, OPTIONAL --with-trigram)              |
|      - ONLY over curated indexed symbols (NEVER provenance/record IDs!)      |
|      - Top-K head sorted by (importance, length) + compressed posting tail   |
+------------------------------------------------------------------------------+
| [S4] Fact Graph CSR (HOT)                                                    |
|      - CSR-Out: grouped by arg0, sorted by (pred_id, arg1_id); EF indptr;    |
|        inline pred-run dir for nodes w/ >16 preds; inline meta byte          |
|        (layer:2 | grade:3 | hasExtra:1 | arg1Kind:2)                         |
|      - CSR-In: grouped by arg1, sorted by (pred_id, arg0_id) + pre-sorted    |
|        top-K importance head for mega-hubs + optional out_edge_idx           |
|      - Sparse-predicate slice index (enumerate arg0s for rare preds)         |
|      - fact_extras sidecar (arity >= 3, numeric/bool/nodeId args; zero JSON) |
+------------------------------------------------------------------------------+
| [S5] Lexicon Bidirectional CSR & Phrase FST (HOT)                            |
|      - token_id -> [(concept_id, polarity, layer, grade, weight_q8, phrase)] |
|        sorted by (weight DESC, grade DESC)                                   |
|      - concept_id -> [lexicon_entries]                                       |
|      - Compact multi-word phrase FST/automaton for live grounding            |
+------------------------------------------------------------------------------+
| [S6] Rules & Trigger Index (HOT, tiny — cached in RAM)                       |
|      - (trigger_kind, trigger_sym_id) -> rule_ids[]                          |
|      - Binary rule bodies (existing compact binary-codec encoding)           |
+------------------------------------------------------------------------------+
| [S7] `is_a` Taxonomy Reachability Oracle (HOT)                               |
|      - node -> scc_id: u32 (Tarjan SCC condensation handles cycles!)         |
|      - scc  -> (tin: u32, tout: u32) spanning-forest Euler-tour interval     |
|      - scc  -> root_bitset: u64[4] (256-bit top-hub ancestor cache)          |
|      - scc  -> BFL-128 (Bloom-Filter Labeling) + condensed non-tree edges    |
+------------------------------------------------------------------------------+
| [S8] Precomputed Inspector Summary Tables (HOT)                              |
|      - concept_summary[symId]: (deg_in, deg_out, lex_cnt, best_layer, grade, |
|                                 importance_score: u16) -> 1 array read       |
|      - landmark_snapshot: pre-materialized top-N hub graph + rules + edges   |
+------------------------------------------------------------------------------+
| [S9] Cold Provenance & Original-ID Store (COLD — NOT prefaulted)             |
|      - zstd 64 KB framed blocks indexed by typed record_seq                  |
|      - Holds original string ID, source, license, metadata binary blob       |
|      - Optional external_id_mphf for string-ID reverse lookup                |
+------------------------------------------------------------------------------+
| Trailer (checksum verification + magic="MKXF" for truncated-file detection)  |
+------------------------------------------------------------------------------+
```

**Why this `is_a` Oracle beats naive Euler-tour:** Probing real v2 revealed `13,756` multi-parent nodes (`14.6%`), `27,190` non-tree edges, and a **`3,251`-node cycle SCC**. Querying `isSubtypeOf(u, v)` runs:
1. Map `su = scc[u]`, `sv = scc[v]`; if `su == sv` → **`true`** (~10 ns).
2. Spanning-tree Euler check: `tin[sv] <= tin[su] && tout[su] <= tout[sv]` → **`true`** (~10 ns).
3. Top-256-root bitset mismatch (if `sv` is a top hub bit) → **`true`/`false`** (~15 ns).
4. BFL-128 bitmask rejection (`(L_in[sv] & L_out[su]) != L_in[sv]`) → **`false`** (~15 ns).
5. Only rare ambiguous non-tree DAG pairs run BFL-pruned DFS on the condensed DAG.
6. Overlay check: if L2.5 contains any dynamic `is_a` edges touching `u` or `v` (guarded by a tiny in-memory flag/Bloom), bridge L2.5 ↔ L1 oracle via small BFS.
*Predictable `24–28 B/node`, zero label explosion even at `200M` taxonomy nodes, 100% exact!*

### 3.3 Runtime, OS & Packaging Constraints

- **Node.js native layer (`napi-rs`):** Publish prebuilt optional npm packages for the 5 standard targets (`win32-x64-msvc`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`) — zero `node-gyp` / MSVC / Xcode required for end users.
- **Windows `mmap` file-locking rule (critical for `win32 x64`):** Active `mmap` handles prevent overwriting or unlinking the `.fxkm` file on Windows. Mitigation: **immutable content-addressed filenames** (`global-model.<digest12>.fxkm`) + tiny atomic `manifest.json` swap + refcounted reader handles that unmap on close and delete stale versions lazily.
- **Event-loop safety:** Sub-100 µs planner hot-path lookups run synchronously via `napi-rs` (`~200–500 ns` FFI overhead vs `~100–300 µs` libuv round-trip in `sqlite3` — **200–600× lower**!). Inspector endpoints (`search`, `neighborhood`, `itemDetail`) execute via `napi-rs` `AsyncTask` on worker threads so cold page faults never stall HTTP/WebSocket handlers.
- **Cold-start budget:** `open()` validates the 64 B header + trailer magic + section table + creates OS `mmap` mapping (`MAP_PRIVATE`, `PROT_READ`, zero eager prefaulting). Target **`<1–2 ms`** cold start regardless of 1M or 1B entries! Optional background warm hint (`MADV_WILLNEED` / Windows `PrefetchVirtualMemory` on `[S1]` MPHF, `[S4]` `indptr`, `[S6]` rules, `[S8]` landmarks).
- **Browser-safe contract separation:** `packages/contracts/src/connections/` stays 100% pure TypeScript. Native `FXKM` bindings live in `packages/fxkm` (or `packages/fluxiq/native/fxkm` — recommend a dedicated workspace package `@fluxiq/fxkm` imported only by `packages/fluxiq/src/framework/persistence/automation/connections/model-db/`). Web Inspector and `@fluxiq/sdk` remain native-free RPC clients.
- **Single-file + optional CDN sharding:** Every layer stays **one `.fxkm` file** on local disk (even 24–49 GiB works natively on NTFS/APFS/ext4/XFS). The container header supports an optional shard manifest only if future cloud distribution needs 2–4 GiB HTTP-range chunks.

### 3.4 Multi-Layer Merge & Tombstone Semantics

Precedence stays strictly `L3 (Task) > L2.5 (Workspace) > L2 (Environment) > L1 (Global)`, executed natively inside Rust in **one FFI call** (no multi-layer JS array allocations!):
- **Typed canonical identity:** Replace opaque strings internally with `[layer:2 | kind:2 | seq:60]` or `(layer, kind, seq)` handles for zero-collision merging; semantic fact dedup key uses `hash64(pred, arg0, arg1, extra_args_sig)`.
- **Explicit tombstones (fixes existing gap in `layered-db.ts`):** L2.5 stores a small tombstone table keyed by semantic fact/lexicon/rule key hash, allowing Workspace learning to **suppress/retract** a noisy or contradicted L1/L2 fact without rebuilding L1/L2!
- **Per-layer concept symbols:** Rather than re-mapping every layer into one giant merged ID space, each mounted layer holds its own compact MPHF; cross-layer symbol equivalence resolves cleanly on `text` at boundary edges (and small L2.5/L3 overlays cache a direct `overlay_sym -> l1_sym_id` mapping on write!).

---

## 4. Workload Separation (Fast Paths & Budgets)

### (A) Live Symbolic Planner / Grounder Hot Path (`PlannerKnowledgeOracle`)

Target: **`<0.05–0.5 ms` per call** (synchronous `napi-rs`, integer `symId` handles — zero JS string churn or full `KnowledgeFact` object decoding during search/inference!):

| Operation | Mechanism | Batching | Warm Budget | Cold Budget |
| --- | --- | --- | ---: | ---: |
| `resolveTokensToLexicon(tokens[])` | Token MPHF + phrase FST + `[S5]` CSR | **1 FFI call per observation** (all node tokens at once) | `<50 µs` | `<250 µs` |
| `isSubtypeOf(childId, ancestorId)` | `[S7]` SCC + Euler + root-bitset + BFL + L2.5 flag | Vectorized batch `isSubtypeBatch(pairs)` | **`~30–50 ns`** | `<200 µs` |
| `ancestorsOf(conceptId, budget)` | Bounded walk on `[S7]` condensed DAG + L2.5 | Returns `Uint32Array` | `<15 µs` | `<300 µs` |
| `lookupFacts(predId, arg0Id)` | `[S4]` `CSR-Out` binary search (inline pred dir) | Returns packed struct / typed slice | `<10 µs` | `<150 µs` |
| `lookupRulesByTriggers(a[], p[], c[])` | `[S6]` RAM-resident trigger index | 1 call per state transition | `<20 µs` | `<50 µs` |
| `neighbors(conceptId, dir, pred, topK)` | `[S4]` pre-sorted top-K head in `CSR-Out`/`In` | 1 call | `<50–250 µs` | `<1–2 ms` |

*Key shift from `compile.ts`:* The planner never compiles L1/L2 into `CompiledKnowledgeBase` JS `Map`s; it holds a `PlannerKnowledgeOracle` backed by `.fxkm` + a tiny in-RAM L3/L2.5 overlay cache.

### (B) Interactive Inspector Search & Graph Explorer (`AsyncTask` Off Event Loop)

| Endpoint | Mechanism | Warm Target | Cold Target | Notes |
| --- | --- | ---: | ---: | --- |
| Exact / ID search | `[S1]` MPHF or `[S9]` `external_id_mphf` | `<0.1 ms` | `<0.4 ms` | Single block verify |
| Prefix search (`foo*`) | `[S1]` sorted front-coded range `[lo, hi)` | `<0.3 ms` | `<0.9 ms` | Returns top-K ordered by `[S8]` `importance_score` |
| Word-token search | `[S2]` top-K head + multi-token AND + `[S8]` summary | `<0.5 ms` | `<1.5 ms` | Single FFI call, zero `ROW_NUMBER()`, zero blob decode |
| Substring 3+ char (`*foo*`) | `[S3]` bounded trigram (top-K head for high-freq 3-grams) | `<0.8 ms` | `<2.0 ms` | Explicit `totalCountEstimate` & `isTruncated` |
| Initial Landmark Load | `[S8]` precomputed `landmark_snapshot` + L2.5 delta | **`<0.5 ms`** | **`<2.0 ms`** | Replaces `1,530 ms` `GROUP BY` full scan |
| Neighborhood Expand (1–2 hop) | `[S4]` pre-sorted top-K + `[S8]` concept summaries | `<0.8 ms` | `<2.5 ms` | Parallel `pread` prefetch for cold multi-hub edges |
| Item Detail Drawer | Single `[S4]`/`[S5]`/`[S6]` read + 1 `[S9]` zstd frame (64 MB LRU cache) | `<0.2 ms` | `<0.8 ms` | Only path that touches cold provenance |

### (C) Incremental Learning Writes (L2.5) & Offline Bulk Builds (L1/L2)

- **L2.5 Mutable Delta Store:** Rust-embedded WAL (`redb` or `rusqlite` WAL mode, `synchronous = NORMAL`).
  - **O(log |L2.5|)** per upsert/delete: maintains incremental row counters in the transaction (eliminates `incremental-writer.ts`'s 3 full `SELECT COUNT(*)` scans!), appends new symbols locally without loading L1 symbols into RAM, records tombstones for deletions of L1/L2 facts.
  - **Compaction trigger:** Once L2.5 reaches `500K` entries or `64 MB` WAL (or on idle maintenance), a background thread merges L2.5 base + WAL into a new immutable `workspace.<gen>.fxkm`, atomically swaps the manifest, and truncates the WAL (zero read downtime).
- **Offline Bulk Builder (`fxkm-build` CLI in Rust):** Streaming external merge-sort with configurable RAM cap (`--mem-budget 2G`, safe for 1B even on a 32 GB box!), Rayon parallelism, zero V8 heap:
  1. **Pass 1:** Stream records (from trainer packs / JSONL / binary chunks / disposable v2 SQLite importer) → deduplicate indexed symbols (spill sorted runs to scratch) → assign sorted `symId`s → write `[S1]` front-coded dict + MPHF.
  2. **Pass 2:** Stream records → map strings to `u32` `symId`s → emit cold provenance into zstd 64 KB frames (`[S9]`) + emit sortable runs for `CSR-Out`, `CSR-In`, `lexicon_by_concept`, `lexicon_by_token`, `rule_triggers` → external merge-sort → write `[S4]`, `[S5]`, `[S6]`.
  3. **Pass 3:** Iterative Tarjan SCC + spanning-forest Euler-tour + top-256-root bitset + BFL-128 over `is_a` → write `[S7]`. (Also emit SCC cycle diagnostics JSON report so ConceptNet cycles are visible and quarantineable!)
  4. **Pass 4:** Build `[S2]` word-token inverted index (ranked by concept degree/importance), optional `[S3]` bounded trigram index, `[S8]` concept summaries + `landmark_snapshot`.
  5. **Pass 5:** Assemble 4 KB-aligned `.fxkm`, compute per-section CRC32C + file SHA-256 digest + trailer magic.
  - *Estimated build time (12-core NVMe, 2–4 GB RAM cap):* `1M` in `1–3 s`, `10M` in `15–30 s`, `100M` in `2–5 min`, `1B` in **`20–45 min`** (requiring `~2.5–3×` output size scratch NVMe, i.e., `~75–150 GB` free disk for 1B).

---

## 5. Migration Path from Codex's In-Flight Work

Respecting both Codex's active `connections-search-performance-plan.md` and FluxIQ's **"no backwards compatibility"** rule (`AGENTS.md`):

1. **Recommendation on Codex's SQLite work:** Complete **only** the minimal single-query covering search projection + drop `loadSymbolTable()` on the SQLite landmark/search path as a fast **1–2 day stabilization checkpoint** (so Inspector search hits `<2 ms` on the existing 241 MB DB immediately while `FXKM` is built). **Do NOT** invest further engineering time in FTS5 trigram tuning, SQLite virtual tables, `writer.ts` batching, or `incremental-writer.ts` optimization.
2. **What carries forward permanently:**
   - `connections-search-performance/reports/search-projection-semantics.md` parity rules (label format, concept precedence, kind ranking, ID matching).
   - Public TypeScript contracts in `packages/contracts/src/connections/` and the `LayeredModelDatabase` interface in `model-db/types.ts` (extended with `PlannerKnowledgeOracle` and `totalCountEstimate`/`isTruncated` fields — update callers in the same unit per no-backwards-compat rule).
3. **Clean cutover (zero dual-format legacy baggage):**
   - Build a temporary one-shot `sqlite-to-fxkm` importer **only** for Phase 1–3 shadow parity testing against `.fluxiq/models/global-model.sqlite`.
   - Switch `tools/knowledge-trainer/` to emit `.fxkm` directly via `fxkm-build` (rebuildable from trainer sources).
   - Once `FXKM` passes parity + scale gates, **delete** the SQLite `model-db` engine, `symbols_fts` triggers, `sqlite-to-fxkm` script, and `sqlite3` dependency from `model-db/`. Strict `FXKM` header `formatVersion` check fails loudly with a rebuild instruction on mismatch — no converters, no aliases, no compatibility readers.

---

## 6. Implementation Phases, Synthetic Scale Generator & Acceptance Gates

### 6.1 Phases (Parallel-Lane Friendly)

| Phase | Scope & Owned Areas | Depends On | Est. Effort | Exit Gate |
| --- | --- | --- | --- | --- |
| **P0** | Finish Codex SQLite single-query search checkpoint (optional immediate UX relief) & freeze `FXKM` v1 binary spec + `PlannerKnowledgeOracle` TS contract (`packages/contracts/src/connections/`). | User sign-off | 1–2 days | Spec signed off; Codex checkpoint green or skipped by user choice. |
| **P1** | Create `@fluxiq/fxkm` Rust crate + `napi-rs` scaffold, CI matrix for 5 prebuilt triples, Windows safe manifest-swap/refcount handle manager, `FXKM` header/CRC32C/section directory. | P0 spec | 3–4 days | Clean cross-platform build + empty/small `.fxkm` mmap round-trip test. |
| **P2** | Implement `fxkm-build` (external merge-sort, `[S1]`–`[S9]`, iterative Tarjan SCC + Euler + BFL, `landmark_snapshot`, zstd cold frames) + temporary `sqlite-to-fxkm` parity converter. | P1 | 1–1.5 weeks | `global-model.sqlite` (`1M` syms) converts to `~35–45 MB` `.fxkm` in `<3 s`; SCC cycle report emitted. |
| **P3** | Implement read engine (sync `PlannerKnowledgeOracle` + `AsyncTask` Inspector APIs) + L2.5 WAL delta overlay with tombstones & background compaction. | P1, P2 | 1 week | 100% parity with Codex search/landmark/neighborhood cases; tombstone & compaction tests pass. |
| **P4** | Build `fxkm-synth-gen` + benchmark suite; execute **1M / 10M / 100M / 1B** warm & cold benchmarks; tune block sizes, top-K heads, EF/Roaring thresholds. | P2, P3 | 4–5 days | All acceptance gates below met (1B run on 64 GB RAM + ≥200 GB free NVMe box). |
| **P5** | Wire `LayeredModelDatabase` + `tools/knowledge-trainer/` directly to `.fxkm`; delete SQLite `model-db` code, FTS5 triggers, and `sqlite-to-fxkm`. Update `docs/architecture/`. | P4 | 3–4 days | `pnpm check`, `pnpm test`, 5/5 reasoning benchmarks, and Inspector smoke tests pass. |

*(Total elapsed with 2 parallel lanes once P1 lands: ~3–4 weeks. Structure-audit compliance: every new TS file follows `code-structure.md` placement, barrel `index.ts`, `tests/` subfolder, and zero web vocabulary in Core.)*

### 6.2 Synthetic Scale Generator (`fxkm-synth-gen`)

Deterministic seeded PRNG streaming directly into `fxkm-build` (zero intermediate JSON files!) calibrated to real v2 measurements:
- **Record mix:** `60%` facts (`37%` `is_a`, `12%` `used_for`, `8%` `wikidata_id`, `7%` `negates`, `7%` `capable_of`, `7%` `has_prerequisite`, rest distributed), `40%` lexicon (`1.8` tokens/entry, `60%` phrases), `0.01%–0.1%` rules.
- **Vocabulary modes:** Heaps $\beta = 0.75$ (`132.7M` syms at 1B) AND stress $\beta = 1.0$ (`1.0B` syms at 1B); mean UTF-8 length `14.56 B`; English-like morpheme table reproducing `"ing"` (~13.6%), `"ion"` (~6%), `"ent"` (~4%) trigram skew.
- **Graph shape:** Zipfian hub degrees matching `person` / `software` mega-hubs; `is_a` with `14.6%` multi-parent edges + configurable cycle-injection flag (default `0%` clean DAG + `1%` stress cyclic mode mirroring v2!).
- **Workload replay:** Mixes concurrent Planner lookups (200 tok/obs grounding + 500 `isSubtypeOf` + 50 fact lookups) with Inspector searches (exact, prefix, common/rare tokens, selective/common 3-grams, landmark, 2-hop expand, detail view).

### 6.3 Acceptance Gates (Warm & Cold Separated Honestly)

| Gate | 1M (Real v2) | 10M | 100M | 1B (Heaps, 64 GB RAM + NVMe) |
| --- | ---: | ---: | ---: | ---: |
| Cold `open()` + `mmap` | `<2 ms` | `<2 ms` | `<3 ms` | `<5 ms` |
| File size (`.fxkm`, +tg) | `<50 MB` | `<0.4 GiB` | `<3.2 GiB` | `<28 GiB` (`<18 GiB` hot core) |
| `isSubtypeOf` warm p99 | `<1 µs` | `<1 µs` | `<2 µs` | `<5 µs` |
| `(pred, arg0)` fact warm p95 | `<20 µs` | `<30 µs` | `<50 µs` | `<100 µs` |
| Batched token grounding warm p95 | `<100 µs` | `<150 µs` | `<250 µs` | `<500 µs` |
| Exact / Prefix search warm p95 | `<0.2 ms` | `<0.3 ms` | `<0.5 ms` | **`<1.0 ms`** |
| Token top-K search warm p95 | `<0.3 ms` | `<0.4 ms` | `<0.7 ms` | **`<1.0 ms`** |
| Common 3-gram (`*ing*`) top-K warm p95 | `<0.5 ms` | `<0.7 ms` | `<1.0 ms` | **`<1.5 ms`** (head-capped) |
| Cold QD1 exact/fact/prefix p95 (`DONTNEED`/`NO_BUFFERING`) | `<0.5 ms` | `<0.6 ms` | `<0.8 ms` | `<1.0 ms` |
| Initial Landmark Load p95 | `<0.5 ms` | `<1.0 ms` | `<1.5 ms` | `<2.0 ms` |
| 2-hop neighborhood top-50 warm p95 | `<0.5 ms` | `<0.7 ms` | `<1.0 ms` | `<1.5 ms` |
| Item detail (+zstd cold frame) warm p95 | `<0.3 ms` | `<0.3 ms` | `<0.5 ms` | `<0.5 ms` |
| L2.5 single upsert p95 (no O(N) scan) | `<0.2 ms` | `<0.2 ms` | `<0.2 ms` | `<0.2 ms` |
| Node.js V8 heap delta (1B mounted) | `<20 MB` | `<20 MB` | `<20 MB` | **`<20 MB`** |
| `fxkm-build` peak RAM (external sort) | `<512 MB` | `<1 GB` | `<2 GB` | `<4 GB` |
| 5-environment reasoning benchmark | `5/5` | — | — | — |

---

## 7. Open Questions & Cross-Team Flags

1. **Cross-team flag for `knowledge-and-abstraction-architect`:** `.fluxiq/models/global-model.sqlite` contains **`8` non-trivial `is_a` SCCs, the largest collapsing `3,251` concepts into a single equivalence cycle** (`3,307` back-edges total). While `[S7]` handles cycles safely for reachability, cyclic `is_a` destroys subsumption precision. The trainer pipeline should quarantine/break cyclic ConceptNet edges before building L1 `.fxkm`.
2. **External string-ID contract:** If downstream/Inspector callers only ever pass typed IDs (`l1:f:<seq>`) or `concept:<name>`, `[S9]` can omit `external_id_mphf` (saving `~0.4 B/record` = `~400 MB` at 1B). Confirm whether legacy string IDs like `l1.conceptnet.<hash>` need reverse lookup post-cutover.
3. **Target workstation RAM for 1B testing:** This dev host has `31.8 GB` RAM — sufficient for 1M, 10M, 100M, and constrained 1B hot-set tests, but full 1B warm-cache acceptance gates and build scratch require a machine/CI runner with **`64 GB` RAM and `≥200 GB` free Gen4 NVMe**.
4. **Rust toolchain decision:** Confirm repo willingness to maintain one small `napi-rs` crate (`@fluxiq/fxkm`) with prebuilt npm artifacts across the 5 platform triples. (Alternative fallback: C++20 `node-addon-api`, which lacks Cargo/Rayon/PTHash/Roaring ecosystem velocity and increases Windows MSVC build friction.)
5. **Pre-cutover Codex checkpoint:** Confirm whether to let Codex land its 1–2 day SQLite single-query search projection fix first for immediate UX relief, or pause it and go straight to P0–P2.

---

## 8. Commands Run & Not Verified

- **Commands run (read-only probes, zero files modified except this report):**
  - `node -v; Get-Item ".fluxiq\models\global-model.sqlite*"` → Node `v22.11.0`, file size `253,292,544` bytes.
  - Inline Node ESM `sqlite3` `OPEN_READONLY` probe 1 → exact `meta`, `page_size=4096`, `page_count=61839`, full `dbstat` breakdown (sum verified = `253,292,544`), counts, top predicates, degrees, `is_a` counts, trigram hit counts on all symbols.
  - Inline Node ESM `sqlite3` `OPEN_READONLY` probe 2 → host specs (`31.8 GB`, `12` CPUs, `win32 x64`), symbol prefix groups, indexed-only symbol count (`468,937`), fact null counts, `is_a` DAG topology (`13,756` multi-parent, `27,190` extra edges, `3,307` back-edges, `maxDepth=754`).
  - Inline Node ESM `sqlite3` `OPEN_READONLY` probe 3 → iterative Tarjan SCC (`90,914` SCCs, `8` non-trivial, `maxScc=3,251`), indexed-only symbol bytes (`6,829,002 B`, avg `14.56 B`) & trigram stats (`26,000` distinct, `5,831,803` postings, `"ing"=63,686`).
  - Inline Node ESM arithmetic verification script → confirmed all 1M / 10M / 100M / 1B byte budgets for Current SQLite, Lean SQLite, and `FXKM` (Heaps β=0.75 and Stress β=1.0).
- **Not verified:**
  - Post-fix HTTP/browser latency in Connections Inspector (web server stopped by user).
  - Exact free NVMe space and disk QD1 random-read latency on this host (not benchmarked).
  - Actual `FXKM` Rust prototype build/lookup latency and `PTHash`/`BFL` exact empirical bits-per-node on v2 (planning phase only; no prototype code written).
  - `connections-search-performance/reports/search-projection-semantics.md` and `request-path-map.md` (not listed in brief's required reads; relied on `connections-search-performance-plan.md` summary).
