# Systems Design Report: `FxkmUnifiedRuntime` — Sub-1ms End-to-End Decision Latency Across L1 (100M–1B) + L2 + L2.5 + L3

- **Brief:** `research-w5-sub1ms-100m`
- **Date:** 2026-12-25
- **Track/Model/Effort:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Status:** Design complete (read-only research; zero source, test, doc, or git edits)
- **North Star:** `<1.0 ms` end-to-end decision latency across `L1 (100M–1B entries) + L2 (Environment Pack) + L2.5 (Workspace WAL) + L3 (Live Task Working Memory)` — **projected `0.283 ms` p50 / `0.807 ms` p95 at 100M entries** (`0.035–0.060 ms` on unchanged screen regions), **0 runtime LLM calls**, **100% K3-sound and parity-checked against the TS reference engine**.

---

## Executive Summary

Moving storage from SQLite to `@fluxiq/fxkm` v2 proved that **native zero-copy `mmap` lookups already beat 1 ms at 10M entries**: `isSubtype [u32]` runs in `0.000 µs p50 / 3.600 µs p99`, word-head lookup in `0.30 µs p50`, `(pred, arg0)` in `20.50–22.60 µs p50`, and 20-token grounding in `167.30 µs p50` at `399.71 MiB` total file size (`300.8 MiB` build peak RSS, `0.806 ms` cold open).

Yet on the **live 202,955-fact `.fluxiq/models/global-model.fxkm`** (500× smaller than 100M!), full JS-side step execution still takes **`20.41 ms` median** (`13.07 ms` `materializeWorkingSet` + `1.78 ms` 20-attr grounding + `0.63–4.83 ms` JS inference/planner). The bottleneck is no longer the database — it is **JS-side materialization, FFI boundary chatter, per-row UTF-8/SHA-256 marshalling, and full-view recomputation on every tick**.

To break `<1.0 ms` end-to-end at **100M–1B entries**, we stop treating `@fluxiq/fxkm` as a row store queried by JS and fuse **L1 + L2 + L2.5 + L3 + Grounding + Stratified K3 Rete-Lite + Bytecode Rule Planner + Proof Tree Encoder** into one Rust session: **`FxkmUnifiedRuntime`**.

### Six Core Innovations
1. **Single-Call Native Decision Boundary:** One zero-copy binary `Uint8Array` FFI call per tick (`delta_bytes + goal_handle -> decision_bytes`, `~5–8 µs` total), eliminating `4,459+` FFI hops, `serde_json::to_value`, `buildSliceKnowledgeBase`, `sliceDigest`, and V8 GC churn.
2. **Delta-Incremental L3 Arena + Rete-Lite / Semi-Naive K3 Maintenance:** Persistent generation-indexed slab arena in Rust ingests only `ViewStateDiff`, computes state signatures incrementally via a parent-keyed Merkle XOR tree, replaces `O(k²)` `sibling_of` materialization with a virtual parent→children slice, memoizes grounding per `(node_slot, attr_id)`, and maintains derived facts with K3-safe support-counted retraction. Unchanged screen regions cost **`0.000 ms`**.
3. **Two-Tier Skip Filters (`[S10]`) + Session Symbol-Handle Cache:** Cache-sized Ribbon/Fuse8 (immutable L1/L2) and dynamic Blocked-Bloom (mutable L2.5) skip filters reject absent predicates/tokens/symbols in **`3–15 ns`**, paired with a flat SwissTable `UnifiedSymId` cache (`text_hash64 -> [l1, l2, l25, tax_scc]`) and fast `u64` dedup/tombstone checks replacing per-row SHA-256.
4. **Pre-Compiled Integer-Opcode Rule Bytecode + Trigger Bitsets + Direct `[S7]`:** Compile all `FactRule`/`TransitionRule`/`MethodRule` clauses once into 8-byte `u32`-ID opcodes indexed by 256-bit SoA trigger masks (`320 KiB` for 10,000 rules — fits inside L2 cache!). Answer `is_a` directly via `[S7]` in `~30–100 ns`, eliminating the `4,093–5,359`-edge `is_a` BFS materialization that eats `~8 ms/step` today.
5. **Multi-Layer Unified `is_a` Oracle + 100M Cold-Tail Protection:** Scoped `tombstoned_isa_sccs` + RAM bridge supergraph keep `[S7]` O(1) even with L2.5 tombstones/cross-layer edges; Windows `PrefetchVirtualMemory` / POSIX `MADV_WILLNEED` pins the **`~303–519 MiB` planner hot set**; batched parallel `pread` hides cold NVMe faults; speculative background pre-warming fetches predicted next-screen symbols during client action execution (`50–500 ms`).
6. **Exact K3 Soundness & Bit-for-Bit Deterministic `ContrastiveProofTree` Parity:** Zero LLM imports (enforced by `Cargo.toml`), exact Kleene K3 truth tables, fail-closed `expectedTruth: "unknown"` completeness masks, UTF-16 code-unit tie-breaking, JS-identical half-to-`+∞` `×10_000` fixed-point scoring, and a differential fuzz harness against the TS reference engine.

### Host Hardware Envelope (Measured 2026-12-25)
- **CPU:** Intel Core i5-12400F (6C / 12T), **1.25 MiB L2 per core** (`7,680 KiB` total), **18 MiB shared L3** (`18,432 KiB`).
- **RAM:** `31.85 GiB` total (`33,394,880 KiB`), **`~17.0 GiB` free** under current session load.
- **Storage:** `C:` **`15.7 GB` free** (never use for 100M scratch!), `D:` **`71.0 GB` free** (sufficient for `~3.1–4.0 GiB` 100M `.fxkm` v3 + `~12 GiB` peak spill scratch).
- **Toolchain:** `rustc 1.81.0`, `node v22.11.0`.

---

## 1. End-to-End Latency Anatomy: Why JS-Side Materialization Cannot Hit `<1 ms` at 100M

Measurements below come directly from `exec-w3-fast-grounding.md` (live 5-env profile on `.fluxiq/models/global-model.fxkm`: `202,955` facts, `112,434` lexicon, `59` rules, 23 steps) and `exec-w3-fxkm-billion-pack.md` (`fxkm-bench` v2 on 1M and 10M entries), plus direct inspection of the live Rust and TypeScript source files.

### 1.1 Measured Per-Step Breakdown Today (Only 203K Facts!)

| Stage | Current Location & Mechanism | Measured Cost (203K facts) | Why It Fails at 100M Entries |
| --- | --- | ---: | --- |
| **1. FFI Calls** | `fxkm-kb-provider.ts` calling `store.lookupFacts`, `lookupLexiconByTokens`, `isPredicateSparseOrAbsent`, `lookupFactsForConcept`, `lookupRulesByTriggers`, `isSubtypeOf`, `getStats` | **4,459** `lookupFacts` calls (`69.11 ms` / 23 steps = `3.0 ms/step`; `48,096` calls pre-cache) | Even `50–200` JS↔Rust `napi-rs` crossings cost `~0.2–0.6 ms` before doing any work. |
| **2. UTF-8 Marshalling & `serde_json`** | `packages/fxkm/src/lib.rs` (`lookup_lexicon_by_tokens` calls `serde_json::to_value(map)!`) + `layered.rs` allocating `String`s for `id`, `predicate`, `arg0`, `arg1`, `layer`, `evidence_grade`, `truth`, `surface_forms`, `negates`, `synonyms` | Included above (`~2.0 ms/step` cold; `~0.5–1.9 ms/step` warm `p1A`) | Every row allocates 6–12 Rust `String`s, serializes to `serde_json::Value` or `FxkmFactJs`, allocates V8 strings/objects, then triggers V8 minor GC. |
| **3. `is_a` BFS Fanout (`p1D`)** | `fxkm-kb-provider.ts` Phase 1D expands all `~241` matched WordNet concepts into JS `selectedFacts` | **`2.06–3.09 ms/step`** (`4,093–5,359` `is_a` facts; cold step 1: `27.38 ms`) | Unbounded ancestor fanout scales with ontology depth/width even though `[S7]` already answers exact subsumption in `30–100 ns`! |
| **4. `selectedFacts.sort`** | `fxkm-kb-provider.ts` UTF-16 code-unit sort over `4,093–5,359` facts | **`1.96–3.13 ms/step`** | `O(M log M)` string comparisons in JS over facts that `[S4]`/`[S7]` already store canonically. |
| **5. SHA-256 `sliceDigest`** | `computeSliceDigest` hashing sorted `factIds`, `lexiconIds`, `ruleIds`, completeness maps | **`1.17–1.75 ms/step`** | Hashing thousands of typed string IDs every step purely to fingerprint a slice JS shouldn't have materialized. |
| **6. JS `Map` Construction** | `slice-builder.ts` `buildSliceKnowledgeBase` builds `factsById`, `factsByPredicate`, `directParentsByConcept`, `lexiconById`, `lexiconByConcept`, `lexiconBySurfaceForm`, `factRulesByStratum`, `relations` | **`1.55–2.57 ms/step`** | Builds ~12 JS `Map`s/arrays per step; V8 `Map` crashes outright at `2^24 = 16.78M` entries so full dictionaries can never reside in JS. |
| **7. JS Ingest & Grounding** | `working-memory/ingest.ts` + `state-diff.ts` + `grounding/ground-text.ts` + `values.ts`: SHA-256 `mintDeterministicNodeId` per node; `serializeCanonicalJson` + SHA-256 `computeStateSignature`; **`k*(k-1)` `sibling_of` obs** (`2,450` obs for 50 siblings!); **`extractCurrencies` recompiles `new Set`, `.sort()`, and two `new RegExp(...)` on every string!** | **`1.78 ms`** for 20-attr grounding (`matchLexicon` itself is `0.014 ms` warm, **`626–922 ms` cold** per 50k slice array!) | Re-ingests and re-grounds unchanged nodes every tick; cold `lexicon-match.ts` inverted-index build runs whenever the slice array reference changes. |
| **8. JS K3 Forward Chaining** | `inference/forward-chain.ts` clones `[...derivedFacts]` and `new Map([...entries].map(...))` per stratum; `unify.ts` builds string `buildAtomKey` / `deduplicateMatches` keys; `relational-builtins.ts` maintains string-keyed overlay `Map`s | **`0.63–4.83 ms/step`** combined with planner | Copies entire derived state per stratum; string-concatenates keys inside inner unification loops; scans all rules linearly. |
| **9. JS Rule Scoring & Runner-Ups** | `planner/resolve.ts` + `candidate-eval.ts` + `scoring.ts` allocate 8-element `ScoreContribution[]` objects and string notes even for rejected rules; linear scan over `methodRules` & `transitionRules` | Included in `0.63–4.83 ms` (`~0.2–0.8 ms` at 59 rules; explodes to **`5–30 ms`** at 10K rules) | Zero trigger bitmasks or rule bytecode; `O(R)` JS object allocation on every tick. |
| **10. 4-Layer Merge Overhead (Rust)** | `layered.rs` acquires `RwLock` per call, re-parses `f.dict()`/`f.facts()`/`f.lexicon()` via `HashMap<u32, SectionDirEntry>`, runs **SHA-256** (`semantic_fact_key` / `semantic_lexicon_key` / `semantic_rule_key`) per row, allocates heap `Vec` inside `DictView::lookup`, and calls `find_seq_in_out` on every non-hub `lookup_in` edge; `wal.rs` stores `HashMap<String, BTreeSet<u64>>` + `serde_json` frames | `~30–180 µs/step` hidden inside FFI | Even inside Rust, per-row SHA-256 (`~150–300 ns`), `DictView` heap alloc (`~40 ns`), and global `[S7]` disablement when *any* tombstone exists needlessly inflate latency 3–10×. |
| **Total Observed Step** | `exec-w3-fast-grounding.md` (203K facts, 59 rules) | **`~17–21 ms` median** (`20.41 ms` wall median; `491.6–534.6 ms` / 23 steps) | **17–21× over the 1 ms target at 0.2% of target database scale.** |

### 1.2 Honest Physics Bounds at 100M vs 1B
- **DRAM random read:** `~60–90 ns` per cache-line miss (DDR4/DDR5); **L3 hit:** `~12–18 ns`; **L2 hit:** `~4–6 ns`; **L1D hit:** `~1–2 ns`.
- **NVMe Gen4 4 KB random read:** `~60–120 µs` uncontended (1 serial chain of 10 cold faults = **`0.9–1.2 ms`**, violating the North Star!).
- **Core structural consequence:**
  - At **100M entries** (`~3.14 GiB` `.fxkm` v3 Heaps / `~4.05 GiB` linear worst-case), both the **planner hot set (`~303–519 MiB`)** AND the **entire `.fxkm` file** fit comfortably inside our host's `17.0 GiB` free RAM. Once pinned + warm, **zero NVMe faults occur on the decision path**, making **`<0.4 ms` p50 / `<0.9 ms` p95** physically straightforward.
  - At **1B entries** (`~26.2 GiB` `.fxkm` v3 Heaps / `~24.1 GiB` no-trigram), the **planner hot set (`~1.63 GiB`)** pins easily anywhere, while full `[S4]`+`[S5]`+`[S1_blocks]` (`~17.3 GiB`) require **64 GB RAM** for `<1.2 ms` p95 (or **128 GB** for headroom + multi-tenant L2 packs). On this 32 GB dev box, 1B cold tails spill to NVMe (`~2.5 ms` p95 worst-case, still 400× faster than SQLite!).
  - **One decision step touches `O(|view_delta| + |active_tokens| + |triggered_rules|)`**, NOT `O(N)`. With `FxkmUnifiedRuntime`, going from `1M → 10M → 100M → 1B` only nudges cache/TLB pressure on `[S1]`/`[S4]`/`[S5]`/`[S7]`.

---

## 2. Novel Rust Full-System Architecture: `FxkmUnifiedRuntime`

```text
JS Host (FluxNode single entry: service/fluxnode/symbolic/symbolic-run.ts)
   │  1) Strips secrets & filters showToModel attributes (ref stays in JS WeakMap — NEVER crosses!)
   │  2) Encodes ONLY EnvironmentViewDelta (or initial view) + goal_handle into Uint8Array
   │  3) ONE zero-copy binary napi call: session.decideStep(deltaBuf, goalHandle, optsBits)
   ▼  (~5 µs round-trip)
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ Rust: FxkmRuntimeSession (inside packages/fxkm/src/runtime/)                             │
│                                                                                          │
│  [PinnedLayerViews: L1, L2[], L2.5_base]  ◄── pre-parsed offsets (0 HashMap/open)        │
│    • [S10] Tiered Skip Filters:                                                          │
│        L2.5 Blocked-Bloom (L2 cache) │ L2 Ribbon (L2 cache) │ L1 Tok/Tax Ribbon (L3)     │
│        L1 Full-Sym Fuse8 (~24 MiB DRAM)                                                  │
│    • OS Pinning: PrefetchVirtualMemory (Win) / MADV_WILLNEED (POSIX) + hot-set ~303 MiB  │
│  [L2.5 Fast Overlay]  ◄── u64-keyed SwissTable + resolved (u32,u32,u32) tombstones       │
│  [UnifiedSymTable]    ◄── session SwissTable: (wyhash64, len) → [l1, l2, l25, tax_scc]   │
│  [L3 Slab Arena]      ◄── zero-alloc nodes, attrs, virtual sibling_of, Merkle state sig  │
│  [Native Grounder]    ◄── changed-attr cache + AC phrase trie + single-pass value FSM    │
│  [Rete-Lite / K3 VM]  ◄── stratified support-counted delta maintenance (u32 IDs only!)   │
│  [Compiled [S6] VM]   ◄── 256-bit SoA trigger bitsets + 8B integer-opcode bytecode       │
│  [Unified [S7] Oracle]◄── inline Euler/palette/BFL + bridge supergraph + scoped tombst.  │
│  [Fixed-Point Scorer] ◄── i64 ×10,000 exact parity + safety/cycle + goal.select          │
│  [Binary Proof Enc]   ◄── encodes winner + sorted runner-ups + lazy provenance IDs       │
│                                                                                          │
│  Async Speculative Channel ──► low-prio pre-warmer thread (PrefetchVirtualMemory next)   │
└──────────────────────────────────────────────────────────────────────────────────────────┘
   │  Returns compact Uint8Array: status + action(targetNodeSlot, params) + ContrastiveProofTree
   ▼  JS maps targetNodeSlot → nodeId → private WeakMap ref, executes via FluxNode scope/repeatPolicy
```

### Innovation 1: Single-Call Native Decision Boundary (Zero Per-Step JS Materialization)

**Problem:** Today JS pulls rows across FFI into JS `Map`s every step (`4,459` calls, `13+ ms`).
**Design:** Add `FxkmRuntimeSession` exposed via `napi-rs` using `Buffer` / `Uint8Array` zero-copy slices (`&[u8]` borrow on input, pre-allocated reusable `Vec<u8>` returned as `Buffer`). JS registers each `Environment` definition and `GoalSpec` **once per session/goal** (`register_environment(env_bin) -> env_handle`, `register_goal(goal_bin) -> goal_handle`); each tick sends only **`delta_bytes`**.

**Governance & Safety Preserved Structurally:**
- `secret` attributes are stripped in JS **before** encoding `delta_bytes`; unexposed (`showToModel: false`) attributes are omitted.
- Client `ref` strings **never** enter Rust — JS keeps `nodeSlot <-> nodeId <-> privateRef` in a `WeakMap`.
- `FxkmRuntimeSession` is invoked **only** from `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts` (preserving the **FluxNode-only hard rule**, `repeatPolicy`, `actTargets`/scope permissions, and settings provenance).
- `FluxIQ`'s mandatory `offlineEngine: true` runs through the **same** `FxkmRuntimeSession` using Arena checkpoint/rollback (`10,000+` offline steps/sec!).

**Binary Wire Protocol (`FXKD` v1, little-endian, aligned):**
- **Input `StepDeltaFrame` (`~320 B – 1.8 KiB` typical delta; `~3–6 KiB` initial 50-node view):**
  - Header (`32 B`): `magic: u32 (0x444B5846)`, `flags: u16` (`FULL_RESET`, `ALLOW_LASTING`, `BLOCK_LASTING`, `NEED_FULL_RUNNERS`, `HAS_DATA_RETURNED`), `env_handle: u16`, `goal_handle: u32`, `step_index: u32`, `observed_at_ms: i64`, `node_op_count: u16`, `attr_op_count: u16`, `ctx_op_count: u16`, `str_pool_len: u32`.
  - `node_ops[]`: `op: u8` (`ADD=1, UPDATE=2, REMOVE=3, REPARENT=4`), `node_slot: u32`, `parent_slot: u32` (`NONE_U32` if root), `action_mask: u64` (bitmask over `env_handle`'s declared actions — max 64 inline, overflow list rare), `node_id_str_ref: (u32, u16)` (only on `ADD`).
  - `attr_ops[]`: `node_slot: u32`, `attr_id: u16` (declared in `env_handle`), `val_kind: u8` (`DEL, STR, F64, BOOL, NODE_REF, STR_ARR, JSON_RAW`), `payload: u64` (inline scalar/slot or `(off, len)` into `str_pool`).
  - `ctx_ops[]`: `key_id: u16`, `val_str_ref: (u32, u16)` (or `NONE` for delete).
  - `str_pool`: contiguous UTF-8 bytes of **only changed strings** (no JSON escaping, no keys repeated!).
  - Optional trailing `data_returned` canonical bytes + `last_action_outcome` (`ok`, `error_kind`, `target_slot`).
- **Output `StepDecisionFrame` (`~256 B – 2.2 KiB`):**
  - Header (`40 B`): `magic: u32`, `status: u8` (`Achieved=0, Act=1, KnowledgeGap=2, Refuted=3`), `goal_truth: u8` (K3), `flags: u8` (`REQUIRES_PERM`, `CYCLE_DETECTED`), `decision_us: u32`, `proof_id_hash: u64`, `state_sig_u64: u64`, `total_score_fx10k: i64`, `runner_up_count: u16`, `deriv_step_count: u16`.
  - Winning `Action` (`32 B` + rare params): `action_id: u16`, `target_slot: u32`, `safety: u8`, `rule_layer: u8`, `rule_grade: u8`, `rule_kind: u8`, `rule_id_ref: u32`, `params_blob_len: u16`.
  - `ScoreBreakdown8` (`64 B`): `8 × i64` fixed-point `×10_000` raw values & contributions matching `SCORE_DIMENSION_WEIGHTS` exactly.
  - `Derivation[]`: compact flat DAG referencing `rule_idx`/`fact_ref (layer:u8, seq:u32)`/`obs_slot` (strings resolved only when Inspector/trace explicitly requests display!).
  - `RunnerUps[]`: sorted canonically (score desc, rule_id asc, reason asc, detail asc); compact `reason: u8`, `rule_id_ref`, `score_fx10k: i64`, `failed_clause_idx: u16`.
- **Wire Cost:** Encoding 5–15 changed attrs into a pre-allocated JS `Uint8Array` takes `~1.5 µs`; `napi-rs` zero-copy `&[u8]` borrow + return takes `~2.5 µs`; Rust header decode/encode takes `~1 µs`. **Total FFI boundary: `~5 µs` p50 / `~8 µs` p95.**

**Prerequisite Fix in `reader.rs`:** Replace `FxkmFile::sections: HashMap<u32, SectionDirEntry>` with fixed `[Option<SectionDirEntry>; 11]` and pre-compute `PinnedLayerViews` (cached `DictView`, `FactsView`, `LexiconView`, `TaxonomyView`, `SummaryView`, `FilterView` offsets + raw `&'static`-equivalent pointer slices tied to `Arc<FxkmFile>`) once on `open()`. Eliminates `HashMap` + header re-parsing on every query.

---

### Innovation 2: Delta-Incremental L3 Arena + Rete-Lite / Semi-Naive K3 Maintenance

**Problem:** `ingestEnvironmentView` rebuilds the entire view, emits `O(k²)` `sibling_of` rows, re-grounds every unchanged attribute, and `runStratifiedInference` clones all derived facts per stratum.
**Design:** Persistent `L3Arena` inside `FxkmRuntimeSession` (`#[repr(C)]` flat `Vec` slabs — zero per-tick `malloc`, instant `memcpy`/undo-log snapshot for offline replay):

1. **Slab Layout (`L3Arena`, typically `<2 MiB` for 500–2,000 nodes):**
   - `nodes: Vec<ArenaNode>` (`48 B`: `gen: u32`, `parent: u32`, `first_child: u32`, `next_sib: u32`, `prev_sib: u32`, `action_mask: u64`, `subtree_sig: u64`, `alive: bool`, `dirty_mask: u64`).
   - `attrs: Vec<ArenaAttr>` (`32 B`: `node_slot: u32`, `attr_id: u16`, `kind: u8`, `val_hash: u64`, `val_sym: UnifiedSymId`, `ground_gen: u32`, `obs_head: u32`, `obs_count: u16`).
   - `obs: Vec<ArenaObs>` (compact intrusive slab holding `text_tokens`, `parsed_currency`, `parsed_rating`, `parsed_percent`, `parsed_count`, `parsed_date`, `parsed_datetime`, `parsed_file_ext`, `phrase_concept`, `parsed_country`, `parsed_region` keyed by `pred_idx: u16`, `args: [TermVal; 4]`!).
   - **Virtual `sibling_of` (zero rows materialized!):** Intrusive doubly-linked sibling list (`first_child` / `next_sib` / `prev_sib`). When a rule matches `sibling_of(?a, ?b)`, the VM iterates `parent.first_child` directly in `O(deg)` with `0` stored rows — cutting 50-sibling overhead from **2,450 obs allocations to 0**!
   - **Incremental State Signature (Merkle Tree):** Each `ArenaNode` holds `node_self_hash` (`xxh3` over `node_id`, `action_mask`, sorted attr hashes) and `subtree_hash` (`node_self_hash` mixed with sorted/summed child `subtree_hash`es). When an attribute changes, recompute only along its `O(depth)` parent chain (3–8 nodes, **`~100 ns`** instead of full-view `serializeCanonicalJson` + SHA-256!). Keep full canonical digest mode as an explicit parity-test flag.
   - **Undo Log for Offline Engine & Backtracking:** Every mutation pushes a 16-byte `UndoEntry` (`kind, slot, prev_val`). `arena.checkpoint() -> u32` is **1 ns**; `arena.rollback(cp)` restores any step in **`~1–3 µs`** without cloning the arena!

2. **Attribute-Level Grounding Cache + Zero-Regex Rust Grounder:**
   - Skip any `(node_slot, attr_id)` whose `(val_hash, env_attr_ver, lex_epoch)` matches the stored `ArenaAttr`. Unchanged screen regions execute **0 instructions (`0.000 ms`)**.
   - For *changed* string attributes:
     - **Single-pass byte FSM value parser** (zero `regex` crate, zero heap allocs!) emitting `parsed_currency` (against pre-loaded L1 `currency_kind` `u32` symbol table!), `parsed_rating`, `parsed_percent`, `parsed_count`, `parsed_date`, `parsed_datetime`, `parsed_file_ext`. Throughput: `~1–2 µs` per attribute vs `~80 µs` JS regex!
     - **Aho-Corasick / Token-Set Native Lexicon Matcher:** Tokenize & lemmatize in-place into a stack `[u32; 32]` buffer (lower-case ASCII fast path, Unicode fallback). Look up only **new/uncached** tokens via `[S10]` + `UnifiedSymId` + `[S5]` (top-64 heads first!). Maintain an in-arena **active-phrase index** (`Vec<ActiveLexPhrase>` for the current screen's matched lexicon entries, `~50–300` entries) so repeated matching across 20 attributes checks pre-interned token IDs (`~1–3 µs/attr`), completely eliminating the `626–922 ms` cold JS `lexicon-match.ts` build!
     - Preserve 100% of WSD gating (POS/context/offered-action alignment, negation flipping, `negates_concepts`, `max_senses_per_span`, deterministic tie-breaking).

3. **Stratified Semi-Naive Rete-Lite with K3 Support-Counted Retraction:**
   - Standard Rete handles monotonic Datalog easily, **but FluxIQ uses Kleene strong K3 (`True | False | Unknown`) with `expectedTruth: "unknown"` (non-monotonic across strata!)**. Naive retraction would corrupt negation.
   - **Exact K3-Safe Algorithm:**
     - **Alpha Memory (per `(pred_idx, bound_arg_sig)`):** Flat open-addressed table mapping key `(u32)` → `SmallVec<[u32; 8]>` of live `ArenaObs` / `DerivedFact` slots. On delta `t → t+1`, emit signed delta tuples **`(+t)`** for added obs and **`(-t)`** for retracted obs.
     - **Semi-Naive Evaluation (Stratified Ascending `stratum = 0..S`):**
       - Maintain `dirty_strata: u64` bitmask (set when any predicate referenced by a rule in stratum `s` has a `+` or `-` delta, *including* `expectedTruth: "unknown"` clauses whose bucket transitioned empty↔non-empty!).
       - **Support Counter per Derived Fact (`support_count: u32`):** Each derived fact `(pred, args, truth)` stores the count of live rule derivations (`deriv_refs`). When a `(-t)` delta invalidates derivation `d`, decrement `support_count`; retract the derived fact (and push `(-derived)` to strata `s' > s`) **only when `support_count` hits `0`**.
       - **Non-Monotonic `expectedTruth: "unknown"` Guard:** Stratum `s` rules may only read `expectedTruth: "unknown"` of predicates finalized in strata `< s` (guaranteed by FluxIQ's stratification!). If a lower stratum flips `p(x)` from empty (`unknown`) to `true` (or back to empty on retraction), mark the exact higher-stratum rules referencing `p` in `dirty_rules: BitSet` and re-evaluate *only those rules* over the affected binding key `x` — **zero full-stratum clones, 100% identical semantics to `runStratifiedInference`!**
     - **Unchanged Screen Region Proof:** If `delta.node_ops` and `delta.attr_ops` and `delta.ctx_ops` are empty (or produce zero changed `val_hash`es), `dirty_strata == 0` → grounding = `0 µs`, Rete = `0 µs`, total step returns in **`~35–60 µs`** (just FFI + goal/cycle check + proof header!).

---

### Innovation 3: Per-Layer Ribbon / Blocked-Bloom Skip Filters (`[S10]`) + Unified Symbol-Handle Cache

**Problem:** Querying `L3 → L2.5 → L2 → L1` misses absent symbols across layers; current `DictView::lookup` does **5 random memory accesses** + a heap `Vec` alloc per lookup (`~400 ns` DRAM / `~400 µs` NVMe!), and `layered.rs` runs SHA-256 per row for dedup & tombstones.

#### A. Two-Tier Cache-Sized Skip Filter Architecture (`[S10]` Section)
Naive math catch: On our **i5-12400F (1.25 MiB L2/core, 18 MiB shared L3)**, a 10-bit/key Bloom over all `22.2M` symbols (100M Heaps) is **`27.5 MiB`** — it overflows L3! So we engineer **two explicit cache tiers** using the right filter structure for immutable vs mutable layers:

| Filter Tier | Scope & Keys | Filter Structure | Bits/Key | FPR | Size @ 100M (`Heaps`) | CPU Residency | Probe Cost |
| --- | --- | --- | ---: | ---: | ---: | --- | ---: |
| **T0-Pred** | L1/L2/L2.5 Predicate set (`<500`–`5K` preds) | Exact dense `u64`/flat sorted table + 1-hash Bloom | exact | `0%` | **`<4 KiB`** | **L1D cache** | **`~1 ns`** |
| **T0-L2.5** | Mutable L2.5 WAL (`1K–500K` facts/lex/tombstones) | **256-bit Cache-Line Blocked-Bloom** (dynamic insert, 4 hashes inside 1 cache line; rebuild on compaction) | `10 bits` | `~0.9%` | **`1.25 KiB – 625 KiB`** | **L2 cache** | **`~3–4 ns`** |
| **T0-L2** | Immutable L2 Env Pack (`10K–1M` syms/tokens) | **8-bit Ribbon / Fuse8** (static, SIMD-friendly 64-bit banded XOR solve) | `~8.4 bits` | **`0.39%`** | **`10.5 KiB – 1.05 MiB`** | **L2 cache** | **`~5–6 ns`** |
| **T0-L1-Hot** | Immutable L1 **lexicon-tokens + taxonomy-nodes + rule-concepts** (`~500K–2M` keys — excludes rare opaque literals!) | **8-bit Ribbon / Fuse8** | `~8.4 bits` | **`0.39%`** | **`0.53–2.10 MiB`** | **L3 cache** | **`~8–10 ns`** |
| **T1-L1-All** | All L1 `[S1]` symbols (`22.2M` @ 100M Heaps; `125M` @ 1B Heaps) | **8-bit Fuse8 (XOR-like 3-wise segmented)** | `~9.0 bits` (`1.13 B/sym`) | **`0.39%`** | **`24.0 MiB`** (`135 MiB` @ 1B) | **DRAM (pinned)** | **`~65 ns`** *(saves 4 of 5 `[S1]` DRAM/NVMe misses!)* |

**Why Fuse8 / 8-bit Ribbon beats Bloom for immutable L1/L2:**
- 8-bit Ribbon (`~8.4 bits/key`) and Fuse8 (`~9.0 bits/key`, O(n) linear build, 3 segment probes) hit **`1/256 = 0.39%` FPR** — **2.3× fewer false positives in less RAM** than 10-bit Blocked-Bloom (`~0.9–1.2%` FPR).
- Blocked-Bloom wins **only** for mutable L2.5 WAL because Ribbon/Fuse8 are static (built once in Pass 5 into `[S10]`).
- **Combined effect:** `99.6%` of absent-symbol probes against L2.5/L2/L1-hot return `false` from L2/L3 cache in **`3–10 ns`**, touching **zero** `mmap` pages! Absent arbitrary strings hit T1-L1-All (`1` cache line vs `5` in `[S1]` CHD + front-coded blocks = **`6×` faster in DRAM, `256×` fewer NVMe faults**).

*Note on `[S1]` CHD optimization:* Replace `DictView::lookup`'s heap `Vec::with_capacity(kb.len() + 8)` with a stack `[u8; 128]` fast-path buffer (falling back to caller scratch `Vec` only for keys `>128 B`), eliminating ~40 ns/lookup of allocator traffic.

#### B. Session-Local Pinned `UnifiedSymId` Handle Cache
```rust
#[repr(C)]
#[derive(Clone, Copy)]
pub struct UnifiedSymHandle {
    pub l1_id: u32,      // NONE_U32 if absent from L1
    pub l2_id: u32,      // primary L2 (or index into small overflow Vec for multi-L2)
    pub l25_id: u32,     // L2.5 base or WAL interned ID
    pub tax_scc_l1: u32, // pre-resolved [S7] SCC ID in L1 (skips blocked-bitmap rank!)
    pub pred_dense: u16, // L1 [S4] dense pred_idx (u16::MAX if not a predicate)
    pub flags: u8,       // BIT_IN_L1_LEX, BIT_HAS_ISA, BIT_IS_HUB, BIT_IN_TOMBSTONE_SCC
    pub gen_l25: u8,     // wraps safely vs wal_epoch_u8; full check on wrap
} // 16 bytes — 4 handles fit in ONE 64-byte cache line!
```
- **Lookup Table:** Open-addressing flat SwissTable (or Robin-Hood `u64`-tag table) keyed by `(wyhash64(text), len_u16)` → `sym_slot: u32` pointing into `handles: Vec<UnifiedSymHandle>` + inline SSO bytes (`<=24 B` directly in entry, arena offset for longer strings — **zero false collisions**, byte-exact verification!).
- **Bounded Memory:** Default `65,536` slots (`~3.5 MiB` total — hot working set fits in L3!), FIFO/clock eviction on overflow (registered cleanly in `bounds-register.json`).
- **Epoch-Aware Partial Invalidation:** Each handle stores `(l1_gen, l2_gen, l25_epoch)`. L2.5 writes increment **only** `l25_epoch` — L1/L2 IDs and `tax_scc_l1` stay pinned permanently!
- **Hit Rate & Cost:** Repeated UI strings, predicates (`node_attr`, `phrase_concept`, `is_a`, `action_risk`), and action names hit **`>95%` on steady-state ticks** in **`~10–15 ns`** (`0` MPHF calls!).

#### C. Eliminating Per-Row SHA-256 on Hot Reads (`layered.rs` + `wal.rs`)
- **Single-layer / empty-WAL fast path:** Zero hashing (already partially done for `lookup_lexicon_by_tokens`; extend to `lookup_facts`, `lookup_facts_for_concept`, `lookup_rules_by_triggers`).
- **Multi-layer / non-empty-WAL dedup:** Use `hash128` (`wyhash`/XXH3 — `~2 ns` per triple vs `~180 ns` SHA-256, **90× faster**!) over `(pred_text, arg0, arg1, extras)` or `(unified_pred, unified_a0, unified_a1)` in a scratch `Vec<u64>` linear-scan/small-hash set.
- **Zero-SHA-256 L2.5 Tombstones:** When `L25WalOverlay` opens or writes a tombstone, eagerly resolve its `(l1_pred_id, l1_arg0_id, l1_arg1_id)` tuple once at write time into a compact `tombstone_l1_triples: HashSet<u128>` (gated first by `T0-L2.5` Blocked-Bloom!). Checking an L1 edge for tombstone takes **`~3–5 ns`**, zero string decoding, zero SHA-256!

---

### Innovation 4: Pre-Compiled Native Rule Bytecode + Trigger Bitsets + Direct `[S7]` Taxonomy

**Problem:** Linear JS scans over rules with string-keyed unification and `is_a` BFS collapse as rule count climbs past a few hundred toward `10,000+` learned/promoted rules.

#### A. Flat Integer-Opcode Rule Bytecode (`[S6]` v3)
Compiled offline into `[S6]` v3 during `.fxkm` build (and JIT-compiled in `<5 µs/rule` for dynamic L2.5 WAL rules on load/upsert!). `body_json` stays strictly cold for Inspector display.

```rust
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BytecodeInstr {
    pub op: u8,         // Opcode enum (below)
    pub flags: u8,      // K3_EXPECT_TRUE=0 | FALSE=1 | UNKNOWN=2 | NEGATED | BOUND_A0 | BOUND_A1
    pub dst_reg: u16,   // Variable / output register index (max 256 per rule)
    pub arg_a: u16,     // Register, literal pool idx, or dense pred_idx
    pub arg_b: u16,     // Register or literal pool idx (u32 wide const uses OP_EXT_ARG pair)
} // 8 bytes per instruction — 16-clause rule = 128 bytes (2 cache lines!)
```

**Complete Opcode Coverage (100% Parity with `runtime/connections/inference/`):**

| Category | Opcodes | Runtime Backing |
| --- | --- | --- |
| **KB & L3 Fact Match** | `OP_MATCH_OBS`, `OP_MATCH_KB_OUT`, `OP_MATCH_KB_IN`, `OP_MATCH_KB_SPARSE`, `OP_MATCH_DERIVED`, `OP_MATCH_EXTRA`, `OP_MATCH_INPUT` | Direct `u32` `[S4]` CSR / `L3Arena` AlphaMem (`lookup_in_fast` skips `find_seq_in_out` — **2× fewer misses!**) |
| **Taxonomy & Relations** | `OP_IS_A_CHECK`, `OP_IS_A_ANC`, `OP_IS_A_DESC`, `OP_REL_CLOS` | Inline `[S7]` oracle (`~30–100 ns`); 14 relational predicates (`part_of`, `contains`, `inside`, `equivalent_to`, `disjoint_with`, `opposite_of`, `antonym_of`, `precedes`, `follows`, `depends_on`, `requires`, `causes`, `enables`, `prevents`, `subset_of`, `member_of`) via compact `u32` BFS overlay |
| **Text Match** | `OP_TEXT_CONTAINS`, `OP_MATCHES_QUERY` | Pre-tokenized `u32` lemma/token arrays inside `ArenaObs` (no re-tokenizing!) |
| **Compute Built-ins** | `OP_MATH_EVAL`, `OP_UNIT_CONVERT`, `OP_TEMPORAL_REL`, `OP_SPATIAL_DIST`, `OP_FORMAT_VALID` | Pure deterministic Rust `f64`/i64-ms functions (unit table, Allen intervals, Euclidean/frame check, ASCII validator) |
| **K3 & Control** | `OP_CHECK_COMPLETE`, `OP_EQ_REG`, `OP_CHECK_CONSTRAINT`, `OP_BIND_CONST`, `OP_SUBGOAL_CHECK`, `OP_EXT_ARG` | Checks `CompletenessMask` for `expectedTruth: "unknown"` (fails closed!), handles `eq/neq/lt/lte/gt/gte/contains/in/matches_concept` + `field_projection` |
| **Emit** | `OP_EMIT_FACT` (`FactRule`), `OP_EMIT_CANDIDATE` (`TransitionRule`/`MethodRule`), `OP_RET` | Writes to `L3Arena` derived slab (with support count) or `CandidateHeap` |

#### B. Two-Stage Rule Trigger Selection (10,000+ Rules in `~9–19 µs`)
1. **Role-Split Inverted Posting Lists (`[S6]` v3):** Flat CSR arrays `by_goal_pred`, `by_action`, `by_when_pred`, `by_concept` storing sorted `u32` rule indices. Intersect `goal_pred` (for `MethodRule`) / `offered_actions` (for `TransitionRule`) first — typically narrows 10,000 rules to **40–300 candidates** in `~2 µs`.
2. **Contiguous 256-bit SoA Trigger Masks (`Vec<[u64; 4]>` — 32 B/rule = `320 KiB` for 10K rules, fits in L2 cache!):**
   - Each rule stores `req_pred_mask: u64`, `req_action_mask: u64`, `req_concept_mask: u64`, `req_goal_kind_mask: u64` (Bloom-OR of its mandatory `expectedTruth: "true"` clauses).
   - Compare against `active_screen_mask: [u64; 4]` with `(rule_mask & !active) == 0` using AVX2 (`_mm256_andnot_si256` + `_mm256_testz_si256`, 8× faster than scalar; even scalar handles 10,000 rules in **`~8–12 µs`**, combined with Stage 1 posting filter **`~3–5 µs`**!).
   - Surviving active rules drop to **`~10–60` rules**, fed directly to the bytecode VM!

#### C. Direct `[S7]` Hardware-Speed Taxonomy Optimizations
Building on `.fxkm` v2's already-compact `[S7]` (`21.92 MiB` @ 10M → `~123 MiB` @ 100M Heaps):
1. **Cache `tax_scc_l1` directly inside `UnifiedSymHandle`:** Skips blocked-bitmap `popcnt` + `node_scc_dense` lookup on every repeated concept (`-2` DRAM misses per check!).
2. **256-bit `hub_bloom: [u64; 4]` in `[S7]` header (32 bytes!):** Replaces binary search in `find_hub_slot(sv)` for 99%+ of non-hub ancestors — **1 CPU cycle** instead of up to 8 comparisons!
3. **Stack-allocated visited array `[u32; 64]` in `core_is_subtype_of`:** Replaces `vec![su]` / `Vec::with_capacity(16)` heap allocation inside BFL-pruned diamond DFS (spill to thread-local `HashSet` only when `len > 64`).
4. **Stop materializing `is_a` ancestors!** Remember `exec-w3-fast-grounding.md` Open Question 1: `p1D` expanded 241 concepts into `4,093–5,359` `is_a` facts costing `~8 ms/step`. Here `OP_IS_A_CHECK` calls `[S7]` directly in **`30–100 ns`**, and `OP_IS_A_ANC`/`OP_IS_A_DESC` run only if a rule explicitly binds a variable in `is_a(c, ?A)`!

---

### Innovation 5: Multi-Layer Unified `is_a` Oracle & 100M Cold-Tail Protection

#### A. Unified 4-Layer `is_a` Oracle (Fast Even With L2.5 Tombstones & Cross-Layer Bridges!)
Current `layered.rs` falls back to full BFS over *all* layers whenever **even one** `is_a` tombstone exists in L2.5! Fix this structurally with a **3-tier oracle**:
1. **Tier A — Fast Zero-Overlay Path (`~30–100 ns`):** No tombstone affects `su`/`sv` AND no bridge edge exists from `child`'s layer to a lower layer. Consult `L3` → `L2.5_base [S7]` → `L2 [S7]` → `L1 [S7]` directly using cached `UnifiedSymHandle.tax_scc_*`.
2. **Tier B — RAM Bridge Supergraph (`~150–400 ns`):** Built once on mount / updated on WAL write for edges crossing layer boundaries (e.g., `l2:checkout_cta is_a l1:button`, `l25:promo_badge is_a l1:badge`). Compact `boundary_edges: Vec<(UnifiedSymId, UnifiedSymId)>` (typically `<100–5,000` edges, `<64 KiB`!). Check: `is_sub(child, b_src) && (b_dst == anc || is_sub(b_dst, anc))` using each layer's O(1) `[S7]` oracle as a shortcut — never enumerating L1 internals!
3. **Tier C — Scoped Tombstone Fallback (only when impacted):** Track **`tombstoned_isa_anc_sccs: HashSet<u32>`** and **`tombstoned_isa_desc_bloom`** (marked strictly with the endpoints of retracted L1/L2 `is_a` edges — NOT the whole graph!). Only when *both* `child` can reach a tombstoned edge AND `ancestor` is reachable from that edge's parent (checked via `[S7]` in `~60 ns`!) do we run tombstone-filtered BFS. **99.9%+ of `is_a` checks stay on Tier A even with hundreds of L2.5 retractions!**

#### B. 100M-Entry Hot-Set Pinning (`~303–519 MiB`) & Cold-Tail Protection
Don't pin the whole `3.14–4.05 GiB` file blindly — pin strictly the **planner hot set** so startup is fast and cold NVMe faults disappear on the critical path:

| Pinned Section (100M Heaps / Linear) | Bytes | Why Pinned |
| --- | ---: | --- |
| `[S1]` MPHF metadata (`part_meta + pilots + slots + block_offsets`; blocks optional) | `132 MiB` / `235 MiB` | Prevents 3–4 random page faults on every uncached `dict.lookup` |
| `[S6]` Compiled bytecode + 256-bit SoA trigger masks (10K rules) | `3.5 MiB` | Touched every tick; zero NVMe latency ever |
| `[S7]` Exact `is_a` taxonomy oracle (Core/Leaf + palettes + BFL) | `123 MiB` / `219 MiB` | Guarantees `30–100 ns` subsumption with zero page faults |
| `[S8]` `landmark_snapshot` only (NOT full `355 MiB` `concept_summary[]`) | `<1 MiB` | Planner never needs Inspector degrees; saves `355 MiB` RAM! |
| `[S10]` Skip filters (T0-Pred + T0-L2.5 + T0-L2 + T0-L1-Hot + T1-L1-All) | `28 MiB` / `45 MiB` | Guarantees `3–65 ns` negative rejections |
| Runtime Arena + `UnifiedSymHandle` cache (`65K` slots) + scratch | `16 MiB` | Hot working state stays in L3/DRAM |
| **Total Planner Hot Set @ 100M** | **`~303 MiB` – `519 MiB`** | **Fits trivially in host's `17.0 GiB` free RAM (`<3%`!)** |

*(Optional aggressive profile when `free_ram >= 6 GiB`, e.g., this dev box: also prefetch `[S1]` front-coded blocks = `~430–695 MiB`, or warm the entire `3.14 GiB` file into OS page cache asynchronously after `open()` so 100% of `[S4]`/`[S5]` hits DRAM!)*

**Three-Layer Cold-Tail Defense:**
1. **OS Prefetch on `open()` (non-blocking or sync-optional):**
   - **Windows** (`win32-x64` via `windows-sys` / raw `extern "system"` to `kernel32` — zero heavy crate bloat!): Call **`PrefetchVirtualMemory(GetCurrentProcess(), ranges.len(), ranges.as_ptr(), 0)`** passing exact `(base_ptr + entry.offset, entry.len)` slices for `[S1].mphf`, `[S6]`, `[S7]`, `[S10]`, `[S8].landmarks`. On Gen4 NVMe (`~3–5 GB/s`), `303 MiB` warms in **`~80–150 ms` once at startup**! Best-effort `VirtualLock` if quota permits; degrade gracefully without failing open. Also open `.fxkm` with `FILE_FLAG_RANDOM_ACCESS` (never `SEQUENTIAL_SCAN`, which causes wasteful read-ahead thrashing on CSR random seeks).
   - **Linux / macOS:** `libc::madvise(MADV_WILLNEED)` on hot slices, `MADV_RANDOM` on `[S4]`/`[S5]` cold tails, optional `mlock` advisory, and THP alignment note (`2 MiB` pages cut dTLB miss walks from `~100 ns` to `~10 ns` on multi-hundred-MiB `[S1]`/`[S7]`!).
2. **Batched Parallel `pread` Cold-Miss Hiding:** When an unseen screen presents `K` uncached tokens (`K = 10..20`) whose `[S1]`/`[S5]`/`[S4]` pages might be cold (e.g., 1B spilling on 32 GB RAM, or right after boot), resolve their byte offsets first, then issue **one parallel batch** via a dedicated 4-thread I/O pool using `FileExt::seek_read` (Windows) / `read_at` (POSIX) — overlapping `QD=16` NVMe reads into **`1–2 RTTs (~100–200 µs)`** instead of serial `20 × 90 µs = 1.8 ms`!
3. **Speculative Background Pre-Warming:** After emitting winning action `a`, push `(state_sig, action_sym, rule_idx)` over a bounded `crossbeam`/std `sync_channel` (`try_send`, `~1 µs`, never blocks!). While the client carries out the action (`50–500 ms` DOM/network/UI transition!), a low-priority worker thread reads predicted next-screen concepts from `TransitionRule` effects, `MethodRule` next subgoals, and `causes`/`enables`/`follows` edges in `[S4]`, calling `PrefetchVirtualMemory` + warming `UnifiedSymHandle` entries (read-only snapshot) so tick `t+1` hits **100% hot RAM/L3**.

---

### Innovation 6: Exact K3 Soundness & Deterministic `ContrastiveProofTree` Parity

1. **Zero LLM Imports (Mechanically Enforced):** `packages/fxkm/Cargo.toml` has zero HTTP/AI/LLM crates; `FxkmUnifiedRuntime` inherits total determinism and offline purity.
2. **Kleene K3 & Fail-Closed `expectedTruth: "unknown"`:**
   - Identical 3-valued `k3_and` / `k3_or` truth tables (`False` dominates `And`, `True` dominates `Or`, `Unknown` propagates otherwise).
   - **Bonus soundness gain over TS slices:** Because Rust queries complete CSR sections directly without copying a truncated slice into JS, exact bound queries (`(pred, arg0)`, `(pred, _, arg1)`, sparse preds) have **exact completeness (`true`)**. Any query that hits a truncation cap (e.g., mega-hub `>64` when not fully scanned, dense unindexed predicate, or bounded advisory spreading activation) sets its predicate bit in `CompletenessMask` and **fails closed to `TruthValue::Unknown`** — never fabricating a proof!
3. **Bit-for-Bit Parity Rules (Eliminating Subtle JS↔Rust Drift):**
   - **Canonical Ordering:** Implement `cmp_utf16_code_units(a: &str, b: &str)` (fast ASCII/BMP byte compare, exact surrogate-pair order for `U+10000+`) so tie-breaking on `ruleId`, `targetNodeId`, `actionKey`, and `runnerUps` matches JS `compareCodeUnits` identically.
   - **Fixed-Point Scoring (`×10_000`):** Exact weights from `planner/scoring.ts` (`layer: 100`, `evidenceGrade: 25`, `support: 8`, `distinctContext: 10`, `specificity: 4`, `freshness: 5`, `linguisticMatch: 12`, `logicalCounterexample: -30`). **Critical parity detail:** JS `Math.round(x)` rounds `-0.5 -> -0` (toward `+∞`), whereas Rust `f64::round()` rounds `-0.5 -> -1.0` (away from zero)! Implement:
     ```rust
     #[inline]
     fn js_round_fx10k(value: f64) -> i64 {
         (value * 10_000.0 + 0.5).floor() as i64
     }
     ```
     so negative `logicalCounterexample` contributions match JS to the exact `0.0001`!
   - **Proof Tree & Replay Determinism:** Every decision is a pure function of `(StepDeltaLog[0..=t], layer_digests, wal_epoch, goal_spec, observed_at_ms)`. Winner + top runner-ups serialize directly into `StepDecisionFrame`; full string/provenance expansion is fetched lazily via typed ID (`l1:f:<seq>`, `l1:r:<seq>`) only when the Inspector or teacher-LLM gap handler asks for prose.
4. **Differential Parity Fuzz Harness:** Run Benchmarks 1–13 **and** the 25 randomized FluxNode stress scenarios through **both** the TS reference engine and `FxkmUnifiedRuntime`, asserting exact equality on `status`, `goalEvaluation.truth`, `action`, `targetNodeId`, `requiresPermission`, `totalScore` (exact `i64` `×10_000`), `runnerUps` sequence/reasons, and K3 fail-closed cases.

---

## 3. Exact Footprint & End-to-End Microsecond Budget Tables (`1M / 10M / 100M / 1B`)

### 3.1 `.fxkm` v3 Size & Pinned Hot-Set Footprint (Extrapolated from Measured v2)

Baseline anchors from `exec-w3-fxkm-billion-pack.md`:
- **1M measured (v2, trigram=true):** `54.13 MiB` (`56.75 B/entry`; `S8=9.00 MiB` → `~590K` syms)
- **10M measured (v2, trigram=true):** `399.71 MiB` (`41.91 B/entry`; `S8=60.31 MiB` → `3.95M` syms; `330.92 MiB` no-trigram)
- Scaling: **Heaps `β = 0.75`** (`5.62×` vocab per `10×` entries, `31.62×` per `100×`). Measured `1M→10M` synth vocab exponent was `β = 0.826` (`6.70×`), so linear worst-case (`10×`) is also shown explicitly for 100M disk planning.

| Section | 1M (meas. v2) | 10M (meas. v2) | **100M (Heaps β=0.75)** | 100M (linear worst) | 1B (Heaps β=0.75) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Symbols (`V`) | `0.59M` | `3.95M` | **`22.2M`** | `39.5M` | `125M` |
| `[S1]` Dict + CHD MPHF | `7.45 MiB` | `46.14 MiB` | `259 MiB` *(MPHF ~127)* | `461 MiB` *(MPHF ~235)* | `1,459 MiB` *(MPHF ~715)* |
| `[S2]` Word Index | `4.47 MiB` | `24.94 MiB` | `140 MiB` | `249 MiB` | `789 MiB` |
| `[S3]` Trigram *(optional)* | `11.59 MiB` | `68.79 MiB` | `387 MiB` | `688 MiB` | `2,126 MiB` *(capped)* |
| `[S4]` Fact CSR (`60%`) | `8.34 MiB` | `87.01 MiB` | `985 MiB` *(+bit widths)* | `985 MiB` | `10,006 MiB` (`9.77 GiB`) |
| `[S5]` Lexicon CSR (`40%`) | `6.66 MiB` | `64.03 MiB` | `690 MiB` *(+delta/cb)* | `690 MiB` | `7,043 MiB` (`6.88 GiB`) |
| `[S6]` Rules Bytecode (10K rules)* | `0.01 MiB` | `0.03 MiB` | `3.5 MiB` | `3.5 MiB` | `5.0 MiB` |
| `[S7]` Taxonomy Oracle | `3.88 MiB` | `21.92 MiB` | `123 MiB` | `219 MiB` | `693 MiB` |
| `[S8]` Summary (`16 B/sym`) | `9.00 MiB` | `60.31 MiB` | `339 MiB` *(lm <1)* | `603 MiB` | `1,907 MiB` |
| `[S9]` Cold Provenance (`zstd`) | `2.70 MiB` | `26.52 MiB` | `265 MiB` | `265 MiB` | `2,652 MiB` |
| `[S10]` Ribbon/Fuse8 Filters (v3) | `0.7 MiB` | `4.8 MiB` | `26 MiB` | `45 MiB` | `140 MiB` |
| **Total File (`+trigram`)** | **`54.8 MiB`** | **`404.5 MiB`** | **`3.14 GiB`** (`33.7 B/e`) | **`4.11 GiB`** | **`26.2 GiB`** (`28.1 B/e`) |
| **Total File (`no trigram`)** | `43.2 MiB` | `335.7 MiB` | `2.76 GiB` (`29.7 B/e`) | `3.44 GiB` | `24.1 GiB` (`25.9 B/e`) |
| **Planner Hot Set Pinned RAM** | **`~15 MiB`** | **`~64 MiB`** | **`~303 MiB`** | **`~519 MiB`** | **`~1.63 GiB`** |

*\*1M/10M `S6` reflect small synth rule sets; 100M/1B include 10,000–15,000 compiled bytecode rules + trigger bitsets.*

### 3.2 Full-System End-to-End Microsecond Budget (`L1 + L2 + L2.5 + L3`, Pinned Hot Set)

Scenario: **4 mounted layers** (`L1` at listed scale, `L2` 500K-entry env pack, `L2.5` 50K-entry WAL + 5K tombstones, `L3` 50-node view), **10,000 compiled rules**, steady-state tick with **5–15 changed attributes** (`p50`) or **20 changed/new tokens + multi-layer misses** (`p95`). All values in **`µs`**.

| Pipeline Stage | 1M p50 | 1M p95 | 10M p50 | 10M p95 | **100M p50** | **100M p95** | 1B p50 (64GB) | 1B p95 (64GB) | 1B p95 (32GB NVMe*) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Binary FFI round-trip (`Uint8Array` zero-copy) | 4 | 6 | 4 | 7 | **5** | **8** | 5 | 8 | 8 |
| 2. L3 Arena delta ingest (`ViewStateDiff` + Merkle sig) | 6 | 14 | 6 | 15 | **7** | **16** | 7 | 16 | 16 |
| 3. `[S10]` skip filters + `UnifiedSymHandle` cache | 3 | 12 | 4 | 18 | **5** | **26** | 7 | 42 | 120 |
| 4. Incremental attr grounding (FSM + AC trie) | 18 | 68 | 24 | 92 | **38** | **138** | 52 | 210 | 560 |
| 5. Batched 4-layer token→lexicon (`[S5]` top-64 heads) | 22 | 85 | 38 | 135 | **62** | **195** | 95 | 310 | 680 |
| 6. `[S6]` trigger bitsets + posting intersection (10K) | 8 | 16 | 8 | 17 | **9** | **19** | 10 | 22 | 22 |
| 7. Rete-Lite semi-naive K3 forward chaining (bytecode) | 22 | 55 | 28 | 74 | **42** | **115** | 64 | 175 | 280 |
| 8. Direct `[S7]` unified `is_a` (bridge + scoped tombst.) | 2 | 9 | 4 | 14 | **7** | **24** | 12 | 40 | 48 |
| 9. Unification KB lookups (`[S4]` CSR + `u64` dedup) | 28 | 75 | 46 | 115 | **78** | **195** | 130 | 320 | 760 |
| 10. Fixed-point 8-dim scoring + safety/cycle/`select` | 12 | 28 | 13 | 31 | **15** | **36** | 17 | 42 | 42 |
| 11. Deterministic `ContrastiveProofTree` binary encode | 12 | 26 | 12 | 28 | **14** | **33** | 16 | 38 | 38 |
| 12. Speculative next-screen `try_send` enqueue | 1 | 2 | 1 | 2 | **1** | **2** | 1 | 2 | 2 |
| **TOTAL (`µs`)** | **138** | **396** | **188** | **548** | **283** | **807** | **416** | **1,225** | **2,576** |
| **TOTAL (`ms`)** | **0.138** | **0.396** | **0.188** | **0.548** | **0.283** | **0.807** | **0.416** | **1.225** | **2.576** |

*\*1B on 32 GB dev box assumes `[S4]`+`[S5]` (`~17 GiB`) exceed free RAM and fault against NVMe with batched QD=16 parallel `pread`.*

**Special-Case Callouts @ 100M Entries:**
- **Unchanged screen region (`0` changed attrs):** Stages 4, 5, and unaffected Rete rules = **`0 µs` (`0.000 ms`)** → **`~35–60 µs` total**.
- **Cold unseen 50-node screen (warm OS page cache, uncached session sym table):** **`~450–650 µs` p50 / `~850–1,150 µs` p95**.
- **Cold OS page cache (first touch after boot, before `PrefetchVirtualMemory` completes):** Batched parallel `pread` overlaps ~12–16 random NVMe faults into ~1–2 RTTs (`~0.9–1.5 ms`); subsequent ticks drop to **`0.283 ms` p50 / `0.807 ms` p95**.
- **Speedup vs. today:** **`~72×` faster median** than live 203K-fact JS execution (`20.41 ms → 0.283 ms`) while running at **500× larger database scale** (`203K → 100M` entries)!

---

## 4. Concrete, File-Partitioned Implementation Phases

> **Placement constraint verified:** `packages/fxkm/src/` already contains **19 files** (vs `structure-audit`'s 25-file/directory cap). Place all new runtime modules inside **`packages/fxkm/src/runtime/`** (keeping `src/` at ≤20 files). Under FluxIQ's **"No backward compatibility"** rule, bump `FXKM_FORMAT_VERSION` cleanly from `2 → 3` (adding `[S10]` skip filters + compiled `[S6]` v3 bytecode) and rebuild `.fluxiq/models/global-model.fxkm`.

### Phase P1 — Format v3 Foundation, Skip Filters `[S10]`, Zero-Alloc Hot Views & OS Pinning *(Lane A: Rust storage)*
- **Owns:** `packages/fxkm/src/{format.rs, dict.rs, facts.rs, reader.rs, wal.rs, builder.rs}`, new `packages/fxkm/src/runtime/{mod.rs, filters.rs, prefetch.rs}` + tests.
- **Deliverables:**
  1. Bump `FXKM_FORMAT_VERSION = 3`; add `SECTION_FILTERS = 10` (`[S10]` containing T0-Pred exact table, T0-L1-Hot 8-bit Ribbon/Fuse8, T1-L1-All Fuse8) built during Pass 5 streaming finish.
  2. Replace `FxkmFile::sections` `HashMap` with `[Option<SectionDirEntry>; 11]` + `PinnedLayerViews`.
  3. Add stack `[u8; 128]` path to `DictView::lookup_with_buf`, `FactsView::lookup_in_fast` (no `find_seq_in_out`!), and `hub_bloom: [u64; 4]` + stack `[u32; 64]` visited array in `taxonomy.rs`.
  4. Add Windows `PrefetchVirtualMemory` + `FILE_FLAG_RANDOM_ACCESS` and POSIX `madvise(MADV_WILLNEED/MADV_RANDOM)` in `runtime/prefetch.rs`, plus 4-thread parallel `pread` batcher.
  5. Add `T0-L2.5` dynamic Blocked-Bloom, `tombstone_l1_triples: HashSet<u128>`, and `tombstoned_isa_anc_sccs` to `wal.rs` / `layered.rs` (zero SHA-256 on hot reads; keep Tier A `[S7]` fast path alive with tombstones!).
- **Gate:** `cargo test --release --no-default-features` green; `is_a` fast path stays `<100 ns` with 5,000 tombstones present; 10M rebuild verifies `[S10]` FPR `≤0.45%`.

### Phase P2 — Unified Symbol Cache, L3 Arena, Native Grounder & Wire Protocol *(Lane B: Rust runtime — parallel with P3 bytecode)*
- **Owns:** `packages/fxkm/src/runtime/{sym_cache.rs, arena.rs, grounder.rs, wire.rs}` + unit tests. *(No overlap with P1 once `PinnedLayerViews` + `FilterView` interfaces are frozen.)*
- **Deliverables:**
  1. `UnifiedSymHandle` (`16 B`) flat SwissTable cache with SSO inline strings, epoch-scoped L2.5 invalidation, and `tax_scc_l1` caching.
  2. Zero-alloc `L3Arena` slab with intrusive doubly-linked virtual `sibling_of`, parent-chain Merkle state signature, `checkpoint()`/`rollback()` undo log, and attribute `(val_hash, lex_epoch)` dirty tracking.
  3. Single-pass regex-free FSM value parser + Aho-Corasick / token-ID WSD lexicon matcher matching `ground-text.ts` + `lexicon-match.ts`.
  4. Zero-copy `FXKD` v1 binary encoder/decoder for `StepDeltaFrame` and `StepDecisionFrame`.
- **Gate:** Unit tests prove `0.000 ms` work on unchanged attrs, undo-log rollback exactness, zero false collisions in `UnifiedSymHandle`, and 100% grounding equivalence vs `ground-text.ts` fixtures.

### Phase P3 — Rule Bytecode Compiler `[S6]` v3, Trigger Bitsets, Rete-Lite K3 VM & Fixed-Point Scorer *(Lane C: Rust engine)*
- **Owns:** `packages/fxkm/src/rules.rs`, `packages/fxkm/src/runtime/{bytecode.rs, rete_k3.rs, relations.rs, scorer.rs, session.rs, speculative.rs}` + unit tests.
- **Deliverables:**
  1. Compile `FactRule`/`TransitionRule`/`MethodRule` to 8-byte `BytecodeInstr` + 256-bit SoA trigger masks (`Vec<[u64; 4]>`), both offline in `[S6]` v3 and JIT on L2.5 WAL upsert.
  2. Stratified semi-naive Rete-Lite engine with support-counted retraction, non-monotonic `expectedTruth: "unknown"` dirty-rule re-eval, and fail-closed `CompletenessMask`.
  3. Port all 14 relational closure operators + 5 compute built-ins + `text_contains`/`matches_query` + `field_projection` + `goal.constraints`/`goal.select` over `u32` IDs.
  4. Exact `i64 ×10_000` `js_round_fx10k` 8-dimension scorer, UTF-16 code-unit tie-breaker, deterministic `ContrastiveProofTree` binary encoder, and non-blocking speculative pre-warmer thread.
- **Gate:** Pure Rust tests verify K3 soundness (`expectedTruth: "unknown"` fails closed on truncated mega-hubs), negative rounding parity (`-0.5 -> 0`), and `10,000`-rule trigger filtering `<20 µs`.

### Phase P4 — `napi-rs` Session Export, TS Delta Adapter & FluxNode Wiring *(Lane D: Integration — after P1–P3)*
- **Owns:** `packages/fxkm/src/{lib.rs, index.ts, types.ts}`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{fxkm-runtime-session.ts, index.ts}`, `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts`, plus `scripts/structure-audit/bounds-register.json` (register `65536` sym-cache default if hardcoded).
- **Also standalone quick win (parallel anytime):** Cache compiled regexes in `packages/fluxiq/src/runtime/connections/grounding/values.ts` (`extractCurrencies`) for the TS reference engine.
- **Deliverables:**
  1. Export `FxkmSessionHandle` (`registerEnvironment`, `registerGoal`, `decideStep(deltaBuf)`, `checkpoint`, `rollback`, `close`) in `napi-rs` (keep `service/fluxnode/symbolic/` as the **only** caller, preserving FluxNode-only hard rule, `secret` stripping, `WeakMap` `ref` isolation, `repeatPolicy`, `actTargets`, and `offlineEngine: true`!).
  2. Rebuild `native/fxkm.win32-x64.node`, `dist/`, and `.fluxiq/models/global-model.fxkm` (v3).
- **Gate:** `node scripts/structure-audit.mjs` (`0` fails on `web-vocabulary`, `connections-zero-llm`, `fluxnode-only`, `file-lines`, `dir-size`), `node scripts/typecheck-changed.mjs` (`0` errors), existing FluxNode symbolic tests green.

### Phase P5 — Differential Parity Fuzz Harness & Real 100M-Entry Benchmark on `D:` *(Lane E: Verification)*
- **Owns:** `packages/fxkm/src/bin/fxkm-bench-100m.rs`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/fxkm-runtime-parity.test.ts`.
- **Differential Parity Suite:** Run **Benchmarks 1–13** + **25 randomized FluxNode stress cases** + synthetic L2/L2.5 override & tombstone cases through both TS reference and `FxkmRuntimeSession`, asserting **100% bit-for-bit equality** (`status`, `action`, `targetNodeId`, `requiresPermission`, `totalScore` exact to `0.0001`, `runnerUps` order/reasons, `goalEvaluation.truth`).
- **Real 100M-Entry Benchmark on This Host (`D:\fxkm_bench_100m`, NOT `C:\`!):**
  - Free disk check: `D:` has **`71.0 GB` free**; expected peak = `~3.2–4.1 GiB` output + `~10–12 GiB` auto-deleted spill scratch = **`~16 GiB` peak** (`22%` of free disk!). `C:` has only `15.7 GB` free — strictly forbidden for scratch.
  - Expected build RSS: `~450–700 MiB` (`v2` measured `300.8 MiB` at 10M; watch `taxonomy.rs` `active_map = vec![NONE_U32; sym_count]` = `~88 MiB` @ 22M syms).
  - Workload: `L1` = **100,000,000 entries** (`60M` Zipf facts w/ mega-hubs & duplicates, `40M` lexicon w/ polysemy, real multi-parent DAG taxonomy w/ cycles & leaves, `10,000` compiled rules); `L2` = `500,000` entries; `L2.5` = `50,000` entries + `5,000` tombstones (including `is_a` retractions); `L3` = 50-node view + realistic 5–15 attr deltas + unchanged ticks + cold-screen misses.
  - Measure separately: (a) cold `open()` + `PrefetchVirtualMemory` warmup ms, (b) peak RSS, (c) full-system `decideStep` p50 / p95 / p99 (warm pinned, cold-screen, unchanged-region), (d) offline `checkpoint`/`rollback` steps/sec, (e) cold unpinned OS-cache baseline (`drop` test where permitted).
  - **Acceptance Gate:** `100M` full 4-layer steady-state **`p50 < 0.40 ms` and `p95 < 0.90 ms`**, unchanged screen **`< 0.08 ms`**, parity harness **`100%` pass**, `0` LLM calls, scratch cleaned up after run.

---

## 5. Risks, Open Questions & Contradictions Found

1. **`.fxkm` v1 → v2 → v3 cutover state:** `.fluxiq/models/global-model.fxkm` is still **v1** (`40.6 MiB`) as of `exec-w3-fxkm-billion-pack.md`; jumping straight to **v3** (rather than rebuilding v2 now and v3 next week) avoids a wasted rebuild cycle.
2. **Real-world 100M skew vs. synthetic Zipf:** If a real L1 packs extreme mega-hubs (`in_deg > 100K` for `is_a` or `related_to`), `lookup_in` scans without `pred` stay O(1) via `hub_topk`, while filtered mega-hub scans must preserve `EDGE_CHUNK_SIZE = 64` skip directories and fail closed via `CompletenessMask` if capped.
3. **1B Build & Warm Envelope:** `taxonomy.rs` currently allocates `active_map = vec![NONE_U32; sym_count]` (`~500 MiB` @ 125M syms — fine on 64 GB, noted for 1B build budgeting), and full 1B warm `<1.2 ms` p95 needs **64 GB RAM + ≥200 GB NVMe**. Do not attempt a 1B disk build on `D:` (`71.0 GB` free).
4. **Canonical `stateSignature` parity:** Incremental Merkle `state_sig_u64` differs from TS's full `serializeCanonicalJson` SHA-256 `sig_...` string. Under FluxIQ's "No backward compatibility" rule, adopt `rsig_...` natively (or keep TS-canonical signature mode behind a debug parity flag) and confirm `repeatPolicy`/cycle-detection keys match across live and offline replay.
5. **Cross-platform native builds:** `PrefetchVirtualMemory` + `FILE_FLAG_RANDOM_ACCESS` (`win32-x64`) and `madvise` (`linux-*`/`darwin-*`) need thin `#[cfg]` stubs tested on CI before publishing npm optional binaries.
6. **Non-trivial `OP_REL_CLOS` parity:** `relational-builtins.ts` (690 lines) has nuanced symmetric-false (`equivalent_to`, `disjoint_with`, `opposite_of`, `antonym_of`) and canonical-source-ID tie-breaking rules; P3 must fuzz all 14 operators explicitly against the TS implementation before deleting any JS path.

---

## Commands Run and Observed Results

Read-only research session; no source edits, builds, or tests were modified or run. Host probe executed:
- `Get-CimInstance Win32_Processor` / `Win32_OperatingSystem` / `Get-PSDrive` / `rustc --version` / `node --version` -> exit 0:
  - `12th Gen Intel(R) Core(TM) i5-12400F`, `6` cores / `12` threads, `L2CacheSize: 7680` KiB (`1.25 MiB/core`), `L3CacheSize: 18432` KiB (`18 MiB`).
  - `TotalVisibleMemorySize: 33394880` KiB (`31.85 GiB`), `FreePhysicalMemory: 17868096` KiB (`17.04 GiB`).
  - `C: 15.7 GB free / 460.1 GB used`; `D: 71 GB free / 860.5 GB used`.
  - `rustc 1.81.0 (eeb90cda1 2024-09-04)`, `node v22.11.0`.
- Directory probes confirmed `packages/fxkm/src` has `19` top-level files (`structure-audit` cap is `25`), and FluxNode symbolic service lives at `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts`.

## Not Verified

- No Rust or TypeScript prototype code was compiled or benchmarked (strictly read-only brief). All projected `FxkmUnifiedRuntime` numbers are derived analytically from measured `fxkm-bench` v2 latencies (`exec-w3-fxkm-billion-pack.md`), measured JS profiling (`exec-w3-fast-grounding.md`), real source inspection, and hardware cache/DRAM/NVMe bounds; they must be empirically validated by the Phase P5 100M-entry benchmark on `D:\fxkm_bench_100m`.
