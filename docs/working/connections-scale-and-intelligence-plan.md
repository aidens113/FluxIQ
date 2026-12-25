# Connections Billion-Scale Storage, Abstract Intelligence & Roadmap Plan

Status: Active
Status detail: Waves 1–8 complete and verified across both Core (`D:\FluxIQ_Connections_Experimental` `exp/connections`) and downstream Web Extension (`D:\FluxIQWebExtension-Connections-Experimental` `exp/connections` @ `bbe69defa`): full 4-layer Rust `FxkmUnifiedRuntime` (`62.7 µs` p50 / `87.5 µs` p95 at 10M entries w/ 10k rules; `0.354–0.366 ms` p50 / `0.423–0.428 ms` p95 / `0.032 ms` unchanged Node↔Rust N-API against live 32.6 MB `[S10]` `global-model.fxkm`), 0-cycle / 0-contradiction permissive L1 (217,435 facts, 140,513 lexicon, 85 rules), fixed `/connections` Web Viewer, standalone `@fluxiq/visual-adapter` (`0.630 ms` p50 at 1080p + 4/4 zero-DOM live Chromium pixel-only scenarios), Web L2 Mind2Web pack (18/18 live Chromium scenarios), and Desktop/Mobile + CLI/DevOps cross-environment L2 packs.
Created: 2026-12-24
Last updated: 2026-12-25
Owner: Senior supervisor agent
Scope: Future architecture plan covering sub-1ms billion-entry model storage redesign (`FXKM`), live planner DB integration, further knowledge training and domain-neutral abstract-concept primitives (web, desktop, mobile, 2D/3D games, robotics), and technical pushbacks on external consultant proposals.
Paired document: none
Related: [symbolic-connections-engine-plan.md](./symbolic-connections-engine-plan.md), [global-knowledge-expansion-plan.md](./global-knowledge-expansion-plan.md), [connections-search-performance-plan.md](./connections-search-performance-plan.md), [environment-definition-plan.md](./environment-definition-plan.md), [fluxnode-only-plan.md](./fluxnode-only-plan.md), [AGENTS.md](../../AGENTS.md)

---

## Current State

**Waves 1–8 Execution Complete (2026-12-25); verified end-to-end on `exp/connections` in both Core and downstream Web Extension (`dev`/`main` untouched):**
1. **Sub-1ms 4-Layer Rust Unified Runtime (`@fluxiq/fxkm` v2 + `[S10]` + `FxkmRuntimeSession`):**
   - Built full 4-layer (`L1 + L2 + L2.5 + L3`) zero-copy binary `FXKD` Rust runtime in `packages/fxkm/src/runtime/` (`[S10]` Ribbon/Fuse8 + Blocked-Bloom skip filters, `PrefetchVirtualMemory`, 16-byte `UnifiedSymHandle` cache, zero-alloc `L3Arena` with virtual `sibling_of` & undo-log `checkpoint`/`rollback`, regex-free FSM grounder, 256-bit SoA trigger bitsets, K3 support-counted inference, exact `i64 ×10_000` half-to-`+∞` scorer).
   - **Pure Rust 4-layer benchmark (`10M` L1 + `50K` L2 + `10K` L2.5 + `5K` tombstones + `10,000` rules):** `310.16 MiB` (`32.52 B/e`), `344.7 MiB` peak RSS, `[S10]` FPR `0.366%`, steady-state **`p50 = 62.7 µs / p95 = 87.5 µs / p99 = 132.6 µs`**, unchanged **`0.2 µs`**, cold 50-node **`462.2 µs`**, rollback **`29,061 steps/s`** (flat from 1M to 10M).
   - **Live Node↔Rust `napi-rs` `FxkmSessionHandle` + `fxkm-runtime-session.ts`:** Rebuilt `native/fxkm.win32-x64.node`, wired strict `secret`/`showToModel: false`/`WeakMap` `ref` isolation, proved exact `0.0001` score & decision parity against TS reference engine, and measured **`0.354–0.366 ms` p50 / `0.423–0.428 ms` p95 / `0.693–0.707 ms` p99 / `0.032 ms` unchanged** (`coldInitialMs: 4.78–4.88 ms`) against the live `32.6 MB` `[S10]` `global-model.fxkm` (`21/21` Rust tests, `3/3` parity tests).
   - **Host hardware note:** Multi-GB `100M` disk build on `D:\` (`TOSHIBA DT01ACA100` SATA HDD) was halted after pure Node.js reproduced `1–7` silent single-bit flips per 1 GB written to `D:\` (`D:\fxkm_bench_100m` deleted cleanly; MemTest86 / XMP / SATA check recommended before 100M+ local disk builds).
2. **Strictly Permissive, Zero-Cycle, Zero-Contradiction L1 Global Model (`32.6 MB`, `[S10]`):**
   - Expanded L1 with STEM (Math/Coding/Science, NIST CODATA 2022, 118 elements, UN GHS), Error/Recovery/Lifecycle, Spatial/Temporal/Visual-Schema, and deeper OEWN 2026 relations (`causes`, `requires`, `part_of`, `member_of`, `equivalent_to`, `has_property`, 3,615 adverbs); keyed polysemous OEWN synsets by synset ID and fixed `dialog` in `interaction-taxonomy.ts`.
   - Rebuilt `.fluxiq/models/global-model.fxkm`: **`217,435` facts, `140,513` lexicon, `85` rules**, **`0` `is_a` SCCs before filter / `0` quarantined / `0` remaining cycles / `0` `is_a`+`disjoint_with` contradictions**, Static Verifier `ok (0 errors)`, strictly permissive (`Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x`), `coldOpenMmap = 1 ms`, `isSubtypeOracle = 0.001 ms`, `searchExact = 0.079 ms`, `5/5 PASS` (`1.726 ms` median, 0 LLM calls). Cached regexes in `grounding/values.ts`.
3. **Web Viewer `/connections` Fix & `[S7]` Fast-Path:**
   - Fixed HTTP 404 on typed FXKM IDs (`l1:f:*`, `l1:l:*`, `l1:r:*`) in `model-db-source.ts`, delegated `isSubtypeOf` to Rust `[S7]` in `slice-builder.ts`/`fxkm-kb-provider.ts`, and verified `10/10` `@fluxiq/web` route + component tests against live `32.6 MB` `global-model.fxkm` (`/search` `0.386–0.786 ms`, `/neighborhood` `0.956 ms`, `/items/l1:r:0` `0.339 ms`).
4. **Standalone `@fluxiq/visual-adapter` (`packages/flux-visual-adapter/`, Zero Pixels in Core) + Real-Browser Zero-DOM Proof:**
   - Built standalone change-driven RGBA tile-diff + region/topology/2.5D tracker + 3-tier symbolic representation (`vproto:<12hex>` + qualitative attributes, zero raw pixels in `.fxkm`) + privileged-label Tier 3 trainer (`expectedAfterFacts` supported, Hard Observability Projection Gate stripping privileged keys).
   - Verified 1920×1080 incremental benchmark (`p50 = 0.630 ms / p95 = 1.122 ms`, `6/6` tests) AND **4/4 live headless Chromium zero-DOM pixel-only scenarios** in `D:\FluxIQWebExtension-Connections-Experimental` (`0` DOM queries at runtime, `0` LLM calls, entity identity preserved across scroll, `0.751 ms` p50 incremental perception).
5. **Multi-Environment L2 Packs & Live Chromium Web Extension Validation:**
   - **Web L2 (`D:\FluxIQWebExtension-Connections-Experimental` `exp/connections` pushed @ `bbe69defa`):** Ingested all `1,009/1,009` `osunlp/Mind2Web` (`CC-BY-4.0`, 7,775 actions, 73 sites) into `env-web.fxkm` (`0` verifier errors, `0` rejected induced rules), passed **18/18 live headless Chromium scenarios** (`0` LLM calls, `14/14` offline-verified & Attempt-2 zero-decision replay, `4/4` lasting-act refusals), `495/495` domain tests, Chrome/Firefox builds, and `0` `structure-audit` violations.
   - **Desktop/Mobile (`env-desktop-mobile.fxkm`, `Apache-2.0`) & CLI/DevOps (`env-cli-devops.fxkm`, `Apache-2.0 AND CC-BY-4.0`):** Built & verified under `tools/knowledge-trainer/env-packs/` (`4/4` tests, `0` verifier errors/cycles, `1.585 ms` and `0.651 ms` warm medians, `0` LLM calls, destructive refusals verified).
- **Next steps (when ready):**
  1. Wire `FxkmRuntimeSession` as an automatic fast path inside `service/fluxnode/symbolic/symbolic-run.ts` (preserving `offlineEngine: true`, `repeatPolicy`, `actTargets`, and TS parity fallback) and optionally split Rust files >800 lines in `packages/fxkm/src/runtime/`.
  2. Fix `apps/extension/src/content/environment-view/lists.ts` 3-row minimum for trailing 1–2 item pagination pages and test live extension sidepanel E2E against a running Core server.
  3. After host RAM/HDD hardware verification (or on a 64 GB NVMe box), run the 100M / 1B `fxkm-bench-100m` acceptance gate.
- **Blockers:** Host `D:\` HDD/RAM single-bit flips block multi-GB 100M local disk builds on this machine; all functional, parity, 10M 4-layer Rust, and live Node↔Rust sub-1ms gates are green.

---

## 1. Billion-Scale Model Database Redesign (`FXKM` Architecture)

Full derivation, `dbstat` measurements, and byte budgets: [db-billion-scale-architect.md](./connections-scale-and-intelligence-plan/reports/db-billion-scale-architect.md).

### Why the Current SQLite Engine Cannot Reach 1ms at 1B Entries
- **6.17× storage amplification (measured):** `.fluxiq/models/global-model.sqlite` is `253.3 MB`, yet raw UTF-8 symbols + binary payloads are only `41.05 MB` (`16.2%`); B-tree indexes eat `115.0 MB` (`45.4%`) and FTS5 trigram eats `41.4 MB` (`16.4%`). Extrapolated to 1B entries (`600M` facts / `400M` lexicon): **`438.1 GiB`** current SQLite (`107.2 GiB` even for lean SQLite).
- **54.6% symbol-table pollution:** Only `468,937` of `1,032,676` symbols (`6.83 MB` of `25.46 MB`) are referenced by indexed columns; the rest are opaque IDs (`l1.conceptnet.<24-hex>`), sources, and licenses interned by `record-codec.ts`, inflating `"con"` trigram hits `25.2×` (`235,502` vs `9,359`).
- **Hard V8 crash cliff:** `reader.ts` and `symbol-interner.ts` materialize JS `Map<string, number>`, which crashes at V8's `2^24 = 16,777,216` entry limit.
- **Async & scan bottlenecks:** `sqlite3` libuv hops (`100–300 µs` each), full `GROUP BY` landmark scans (`1,530 ms` at 1M), `incremental-writer.ts` running 3 `SELECT COUNT(*)` scans per write, and `writer.ts` queueing all `~1.96M` promises before `Promise.all`.

### Recommended Winner: Tiered Hybrid `FXKM` Engine
1. **Immutable, 4 KB-aligned single-file `.fxkm` per read-only layer (L1, L2)** accessed via a lightweight **Rust `napi-rs` zero-copy `mmap` engine** (`@fluxiq/fxkm`, prebuilt optional npm binaries for `win32-x64`, `darwin-arm64/x64`, `linux-x64/arm64`; browser-safe contracts stay 100% pure TS; Windows uses immutable digest-named files + atomic `manifest.json` swap to respect OS `mmap` locks).
2. **Nine packed sections inside one `.fxkm` file:**
   - `[S1]` Front-coded sorted 32-key symbol dictionary + PTHash MPHF (`~9.4 B/sym`, O(1) exact + O(log V) prefix)
   - `[S2]` Word-token inverted index with pre-sorted top-K importance heads + Roaring/BP128 tails
   - `[S3]` Optional bounded trigram accelerator (curated indexed symbols only — never record IDs!)
   - `[S4]` Bidirectional Fact CSR (`CSR-Out` by `arg0, pred, arg1`; `CSR-In` by `arg1, pred, arg0` with pre-sorted mega-hub top-K heads; inline `layer|grade|truth|flags` byte; rare extra-args sidecar)
   - `[S5]` Lexicon bidirectional CSR + compact multi-word phrase FST
   - `[S6]` RAM-cached Rules & role-split triggers (`goal_pred`, `when_pred`, `action`, `concept`, `enabled`, `layer`, `grade`)
   - `[S7]` Exact `is_a` Reachability Oracle: **Tarjan SCC condensation + spanning-forest Euler-tour `(tin, tout)` + top-256-root bitset + BFL-128** (`~30–50 ns` exact subsumption even on multi-parent DAGs/cycles!)
   - `[S8]` Precomputed `concept_summary[symId]` array + pre-materialized `landmark_snapshot` (`<1 ms` initial graph load!)
   - `[S9]` zstd-compressed 64 KB cold provenance frames (`id`, `source`, `license`, `metadata` — untouched on hot paths)
3. **Small mutable WAL delta overlay for L2.5 Workspace** (embedded Rust `redb`/`rusqlite` WAL) merged natively inside one FFI call in strict `L3 > L2.5 > L2 > L1` order with **semantic-key dedup**, **explicit tombstones** (retract noisy L1/L2 facts without rebuilding base layers), `O(log |L2.5|)` writes, monotonic `workspace_epoch`, and background compaction into `.fxkm` once L2.5 passes ~500K rows.
4. **1B-entry footprint & latency:** **`24.2 GiB` total (`15.6 GiB` hot core no-trigram / `16.7 GiB` +trigram)** under Heaps vocabulary scaling (`18.1×` smaller than current SQLite; `<20 MB` V8 heap delta; `<5 ms` cold open). Warm budgets: `isSubtypeOf` `<5 µs` p99, `(pred, arg0)` fact `<100 µs` p95, batched grounding `<500 µs` p95, exact/prefix/token search **`<1.0 ms` p95**, landmark load `<2.0 ms` p95.

### Honest Physics Pushbacks on 1ms @ 1B
- **Unconstrained `*foo*` middle-substring with exact length sort & exact `totalCount` is physically impossible in `≤1 ms` at 1B:** Empirical probe on *clean* indexed symbols shows `"ing"` hits `13.6%` (`18M–136M` rows at 1B = `109+ ms` of raw NVMe bandwidth). Fix: return **pre-ranked top-K posting heads** (ordered by importance/degree + length bucket) with `totalCountEstimate` and `isTruncated: true`; restrict 1–2 char queries to prefix or exact token.
- **Pure-JS/WASM32 cannot serve 1B:** V8 `Map` crashes at `16.78M` entries; WASM32 caps at 4 GB linear memory. Native `mmap` is mandatory.
- **Hardware requirement for full 1B warm benchmarks:** Full 1B warm acceptance gates and build scratch require **64 GB RAM + ≥200 GB free Gen4 NVMe** (this 31.8 GB dev box handles 1M/10M/100M + hot-working-set 1B tests cleanly).
- **Codex cutover:** Optionally finish Codex's 1–2 day SQLite single-query search projection checkpoint for immediate UX relief (stop FTS5 tuning after), then execute a clean no-backwards-compat cutover to `.fxkm` via a temporary parity converter deleted post-cutover.

---

## 2. Live Planner DB Integration, Knowledge Ceiling & Abstract Concept System

Full contracts, learning algorithms, dataset audit, and 10-benchmark spec: [knowledge-and-abstraction-architect.md](./connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md).

### Closing the Live Planner Gap (`KBQueryProvider → SnapshotKnowledgeSlice`)
- **Two-phase boundary:** Phase 1 (batched, read-snapshot pinned) materializes a frozen, content-addressed `SnapshotKnowledgeSlice` + `SliceManifest` (`sliceDigest`, `mountedLayerDigests`, `workspaceEpoch`, `completenessByPredicate`). Phase 2 keeps `groundAttributeText`, `runStratifiedInference`, and `decideNextSymbolicStep` **pure, synchronous, and bit-for-bit replayable** (`~0.5–1.2 ms` warm/step).
- **Mandatory K3 soundness guard:** Exact, unbudgeted lookups serve safety/risk, active rules, grounding tokens, and closed-world negations; bounded spreading activation is advisory-only (`completeness: "truncated"`). Before `unify.ts` may return `"true"` for `expectedTruth: "unknown"`, it checks `manifest.isCompleteFor(atom)` — failing closed to `"unknown"` on truncated slices so partial retrieval never fabricates a proof!
- **Word Sense Disambiguation (WSD) before full-DB grounding:** Wiring 215k raw WordNet/ConceptNet lexicon entries without context disambiguation degrades precision on polysemous UI words (`order`, `tab`, `charge`, `close`, `save`, `run`, `back`). Gate candidate senses using environment role, offered actions, co-occurring view concepts, and frequency priors.

### Realistic Intelligence Ceiling (Quality > Fact Bloat)
- **What scales intelligence:** Action frames & causal invariants, error/recovery taxonomies, lifecycle state machines, typed value/unit grammars, qualitative spatial/temporal axioms, affordance schemas, relational ILP, and subgoal Soar chunking with utility pruning (preventing Soar's swamping slowdown).
- **What hurts Core:** Dumping 100M encyclopedia trivia triples (inflates polysemy and fanout with near-zero procedural ROI).
- **Honest capability curve:** Tier 2+ symbolic reasoning (`L1 + L2 + L2.5` + Offline Engine) can reliably automate **most structured and semi-structured tasks** across web, desktop, mobile, 2D/2.5D sims, and supervisory robotics at **0 runtime LLM calls** after first exploration/learning; Teacher-LLM-on-Gap remains structurally necessary for open-ended NL→`GoalSpec` compilation, novel domain mechanisms, and pragmatic ambiguity.

### Domain-Neutral Abstract Concept IR (Zero Pixels / Web / Game Vocabulary in Core)
All perceptions enter strictly as `EnvironmentNode`s via `defineEnvironment`:
1. **Error & Recovery Semantics (Priority 1):** Canonical `FailureKind` (`invalid_input`, `missing_prerequisite`, `permission_denied`, `conflict`, `unavailable`, `timeout`, `stale_target`, `duplicate_result`, `partial_completion`, `rate_limited`) paired with `retry_safety` (`safe | reconcile_first | never`) and recovery affordances. Hard rule: never auto-retry a `lasting` or non-idempotent action on `timeout`/`partial_completion`.
2. **Lifecycle State Machines (Priority 2):** `absent`, `draft`, `pending`, `active`, `suspended`, `completed`, `failed`, `cancelled`, `expired`, `archived`, `deleted`, prerequisites, terminal states, and `compensating_action`.
3. **Temporal, Calendar & Trend/Derivative Observations (Priority 3):** Pure clock-parameterized Allen interval built-ins (`before`, `after`, `during`, `overlaps`, deadlines, business days) + bounded `WorkingMemoryState` snapshot ring buffer emitting `metric_rate`, `metric_trend`, `approaching`, `receding`, `converging_to`, `stalled`.
4. **Typed Quantities, Identifiers & Generic Constraints (Priority 4):** Dimensional `unit_quantity` (`mm↔m`, `ms↔hr`, `deg↔rad`; FX only via explicit `fx_rate` fact), `email`/`uri`/`uuid`/`semver`/`mime`/`locale`, aggregate selectors (`argmin`, `argmax`, `nearest_to`, `count`, `sum`), and declarative `field_projection` replacing hardcoded `"price"`/`"available"`.
5. **Spatial / Topological / 2.5D-3D-Agnostic Relations & Supervisory Control (Priority 5):** `contains`, `inside`, `overlaps`, `adjacent_to`, `aligned_with`, `occludes`, `depth_order`, `distance_bucket`, `reference_frame` (`observer_relative`, `world_stationary`, `attached_to_node`, `independently_moving` — cross-frame math returns `"unknown"`!), `node_agency` (`passive_indicator`, `interactive_control`, `container`, `dynamic_agent` detected via idle-tick exogenous drift), and supervisory `actionExecutionMode` (`instant`, `hold_ms`, `until_condition`, `step_toward` — keeping 20–1000 Hz servoing in Client Adapters!).
6. **Relational ILP, Subgoal Chunking & Calibrated Confidence (Priority 6):** Popper-inspired counterexample-guided relational ILP over bounded bodies, MDL-gated predicate abstraction, subgoal-segmented `MethodRule` chunks with utility pruning, strict `L3 → L2.5 → L2 → L1` promotion gates, and separate held-out `CalibrationStats` (never conflating ordinal `EvidenceGrade` with probability).

### Privileged-Data Offline L2 Dataset Pipeline (Clean Licenses Only)
- **Strictly L2 Environment-Class training (never L1 Core):** Use privileged offline signals (DOM, accessibility trees, simulator world poses) to label causal outcomes, then enforce a **Hard Observability Projection Gate** rejecting any rule whose `WHEN` references unexposed runtime attributes (emitting an `ObservabilityGapReport` guiding adapter authors).
- **Verified dataset priorities:** Prioritize **Mind2Web** (`CC BY 4.0`, Web L2), **AndroidControl** (`Apache 2.0`, Mobile L2 — serialized a11y trees, much cleaner than pixel-heavy AITW), and **OSWorld** (`Apache 2.0`, Desktop L2); selectively extract state subsets of **MineRL logs** (`MIT`) and **Open X-Embodiment** (verify per sub-dataset). **Exclude WebLINX** (`CC BY-NC-SA 4.0`, NonCommercial) from commercial builds; audit RICO / GUI Odyssey commercial clauses; defer video-only VideoCUA and action-less MineDojo.
- **L1 License Profile:** Quarantine ConceptNet `is_a` cycles and offer dual build profiles (`permissive-commercial` Apache-2.0/CC0/CC-BY-4.0 vs. `open-sharealike` including ConceptNet CC-BY-SA-4.0).

---

## 3. Candid Pushbacks on the Consultant Transcript

Full 25-row point-by-point verdict table: [consultant-critique-and-roadmap-architect.md](./connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md).

| Theme | Verdict | Concrete Pushback / Adaptation |
| --- | --- | --- |
| **3-layer visual perception (DXGI, tile diffs, XFeat/ORB, OCR, Lucas-Kanade optical flow)** | **Adapt (Client-only)** / **Reject in Core** | Binding user rule (2026-12-02) forbids pixel/screenshot/coordinate logic in Core. All perception runs strictly in **Client Adapters** emitting standardized `EnvironmentNode`s via `defineEnvironment` + `@fluxiq/sdk`. Never downgrade structured apps (DOM/a11y/game APIs) to screen-only OCR. |
| **Separate `VisualEntity` identity engine** | **Pushback / Adapt** | Duplicates FluxIQ Core's already-built generalized point-scoring `EnvironmentNodeIdentity` + deterministic `n<short-hash>` IDs + `WeakMap` `ref` isolation. Keep 30–60 Hz tracking hysteresis client-side; keep ONE semantic node-ID space in Core. |
| **Autonomous hover/click probing on unknown visual entities** | **Pushback / Reject unconstrained** | Unknown clicks (and even some hovers) mutate state or trigger irreversible acts. Keep discovery strictly inside Core's fail-closed `explorable: true` + no `lasting`/`consequences` gate (`isSafeExplorableCall`). |
| **"No Flow was generated. No LLM needed."** | **Pushback / Reject** | Contradicts the hard Offline State Engine rule (2026-11-30) and discards our already-built `flow-compiler` (`reasoningDecisions: 0` deterministic replay). Cold-solve unseen apps symbolically first, *then* verify offline and compile to an `ExecutableFlow`. "No LLM" holds only with native/cached `GoalSpec` and covered patterns. |
| **3-layer knowledge stack** | **Adapt to FluxIQ's 4-tier stack** | FluxIQ already has `L1 → L2 → L2.5 → L3`. Keeping `l2_5_workspace` is essential so learned rules survive after `l3_task` ends without prematurely polluting shared `l2_environment` packs. |
| **Continuous closed-loop 3D/game actions in Core** | **Adapt (Macro-Skills)** | Core cannot drive 20–60 Hz motor ticks directly without IPC jitter and `stateSignature` churn. Core emits discrete parameterized **macro-skills** (`approach`, `step_toward`, `until_condition`); Client Adapters run the local 20–1000 Hz controller and return milestone states. |
| **Permanent always-on human + bot recorder** | **Pushback / Reject in Core** | Severe storage bloat, visual PII/compliance risk, human jitter, and bot self-poisoning loops. Keep FluxIQ's event-driven per-Flow exploration/repair recordings (with structural `secret` stripping and deletion on redesign); any broader corpus collector belongs in a separate opt-in external repo. |
| **Soar / Popper / Swamping & Grounding** | **Adopt (bounded)** | Adopt Soar chunking + Popper constraint pruning strictly inside bounded IR + utility accounting/pruning + K3 `"unknown"` abstention + Teacher-LLM-on-Gap (already verified: naive corpus growth caused 1–2 s search slowdowns on this repo). |

---

## 4. Unified Master Roadmap (Reconciling All 5 Active Plans)

| Phase | Owner / Lane | Scope | Key Acceptance Gate |
| --- | --- | --- | --- |
| **M0 — Safety, Wiring & Governance Sync** | Core (`exp/connections`) | Wire `run-fluxnode.ts` to `reasoner: "symbolic"`; fix `action-spec.ts` safety downgrade, `diagnose.ts` `"parsed_currency"`, `layered-db.ts` semantic-key merge, `ground-text.ts` currency cache, `assertions.ts` `truth`; quarantine ConceptNet `is_a` cycles; lock L1 license profile (`permissive-commercial` vs `open-sharealike`); sync stale `Current State` docs. | All 6 verified bugs fixed with unit tests; single FluxNode entry dispatches symbolic mode; `is_a` cycle report clean; zero stale doc contradictions. |
| **M1 — Billion-Scale `FXKM` Storage Engine** | Core (`packages/fxkm` + `model-db/`) | Optional 1–2 day Codex SQLite search checkpoint, then build `@fluxiq/fxkm` (Rust `napi-rs`, `.fxkm` sections `[S1]`–`[S9]`, SCC+Euler+BFL `is_a` oracle, L2.5 WAL + tombstones + compaction, streaming `fxkm-build`, `fxkm-synth-gen` 1M–1B benchmarks), and execute clean no-backwards-compat cutover deleting SQLite `model-db`. | Cold open `<5 ms`; warm exact/prefix/token search `<1 ms` p95 at 1B (64 GB NVMe); `isSubtypeOf` `<5 µs`; landmark `<2 ms`; `<20 MB` V8 heap; 100% parity + 5/5 reasoning pass. |
| **M2 — Domain-Neutral Abstract IR & Macro-Skill Contracts** | Core (`packages/contracts/{connections,environment-nodes}/`) | Add canonical Error/Recovery, Lifecycle, Temporal/Interval + Trend ring buffer, Typed Quantities/Identifiers + generic `field_projection`, Qualitative Spatial/2.5D/3D + `reference_frame`, `node_agency`, supervisory `actionExecutionMode` macro-skills, and separate `CalibrationStats`. | `web-vocabulary` and `connections-zero-llm` audit rules pass; browser bundle checks pass; zero legacy shims. |
| **M3a — Official Web L2 Pack & Live A/B Proof** *(parallel with M1/M2)* | Downstream Web Extension repo | Build official general-web L2 `KnowledgePack` via `@fluxiq/sdk`, run multi-site live A/B proof (`symbolic` vs `llm`, `offlineEngine: true` mandatory, `$0.25` purse, cold unseen-store solve → `ExecutableFlow` compile → `0`-decision replay). | Verified speed, `1 → 0 → 0` cost decay, repair after redesign, zero unsafe probes. |
| **M3b — Live DB-Backed Planner, WSD & Soar Utility Control** | Core (`runtime/connections/`) | Wire `KBQueryProvider → SnapshotKnowledgeSlice` into grounder, K3 inference, planner, and `learning/` with K3 soundness guard; add context-aware WSD gating, Popper-inspired relational ILP, MDL predicate abstraction, subgoal Soar chunking, and per-rule utility pruning. | 10/10 synthetic benchmarks (existing 5 + new 2.5D spatial, temporal/lifecycle/unsafe-retry, closed-loop approach/dynamic-agent, cross-domain affordance, and full-323k polysemy/swamping stress test) pass at `<=1–2 ms` warm median, 0 LLM calls. |
| **M4 — High-Value L1 Ontology Expansions** | `tools/knowledge-trainer/` + L1 `.fxkm` | Populate L1 in priority order: (1) Error/Recovery, (2) Lifecycles, (3) Temporal/Calendar, (4) Typed Values/IDs, (5) Spatial/2.5D axioms, (6) Held-out Calibration. Re-verify latency & polysemy after each addition. | Static Verifier `ok: true`; latency & polysemy gates stay green. |
| **M5 — Merge Sign-Off & Plan Convergence** | Core (`dev`/`main`) + Downstream | Upon explicit human sign-off: merge `exp/connections` to `dev` alongside remaining `environment-definition-plan.md` Phases 3–4 and `fluxnode-only-plan.md` follow-ups; run full sweep before promoting `dev → main`. | Full `pnpm check`, `pnpm test`, `pnpm build` green; explicit user sign-off recorded. |
| **M6 — Official Non-Web Client Adapters** | Separate Official Client Repos | Build reference adapters purely over `@fluxiq/sdk` + FluxNodes + `defineEnvironment`: Desktop/OS Accessibility (DXGI/OCR fallback for canvas only), Mobile Accessibility, 2.5D Game Adapter (DXGI + XFeat/ORB + Lucas-Kanade + 20–60 Hz macro-skills), Robotics Sim Adapter. | Zero pixel/OS/game/robot code added to Core; `offlineEngine: true` green on each adapter. |
| **M7 — Privileged-Data Offline L2 Dataset Pipeline** | External Offline Trainer Repo | Ingest license-clean Mind2Web, AndroidControl, OSWorld, and selective MineRL/OXE state subsets with Hard Observability Projection Gate + `ObservabilityGapReport`s into per-environment L2 `.fxkm` packs (never L1). | Zero NC/SA license leaks; zero privileged attrs in runtime `WHEN` clauses; measured held-out L2 transfer gain. |

---

## Worker Briefs

### Brief: db-billion-scale-architect
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Audit current `model-db/*` bottlenecks empirically, derive 1M/10M/100M/1B physics & byte budgets, design a ground-up `<=1 ms` billion-entry storage format with honest query-shape pushbacks, and specify migration from Codex's in-flight work.
- Required reads: Current State; `docs/working/connections-search-performance-plan.md`; `packages/fluxiq/src/framework/persistence/automation/connections/model-db/*`; `packages/fluxiq/src/runtime/connections/knowledge-base/{compile,types}.ts`.
- Owns (may edit): `docs/working/connections-scale-and-intelligence-plan/reports/db-billion-scale-architect.md` only.
- Must not touch: any source files, tests, other working docs, `README.md`, generated DBs, or Git.
- Definition of done: Quantified architecture report with byte budgets, query budgets, migration plan, and synthetic 1M–1B benchmark spec.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/db-billion-scale-architect.md`

### Brief: knowledge-and-abstraction-architect
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Design live lazy DB integration for the symbolic planner, evaluate symbolic knowledge training ceiling vs. bloat, specify domain-neutral abstract concept IR for web/desktop/mobile/2D-3D games/robotics, and audit offline behavioral datasets & privileged-data training.
- Required reads: Current State; `docs/working/global-knowledge-expansion-plan.md`; `packages/contracts/src/connections/*`; `packages/fluxiq/src/runtime/connections/*`; `tools/knowledge-trainer/full-global/index.ts`.
- Owns (may edit): `docs/working/connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md` only.
- Must not touch: any source files, tests, other working docs, `README.md`, generated DBs, or Git.
- Definition of done: Concrete `KBQueryProvider` seam, abstract IR spec, license-verified dataset table, and phased evaluation roadmap.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md`

### Brief: consultant-critique-and-roadmap-architect
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Critically audit every proposal in the user's consultant transcript against FluxIQ Core's binding rules and implemented code, highlight pushbacks and contradictions, and reconcile all active connections plans into one unified roadmap.
- Required reads: Current State; `AGENTS.md`; `docs/working/symbolic-connections-engine-plan.md`; `docs/working/environment-definition-plan.md`; `docs/working/fluxnode-only-plan.md`; `packages/contracts/src/environment-nodes/index.ts`.
- Owns (may edit): `docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md` only.
- Must not touch: any source files, tests, other working docs, `README.md`, generated DBs, or Git.
- Definition of done: Point-by-point verdict table, major pushbacks, and unified dependency-ordered master roadmap.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md`

### Brief: exec-m0-runtime-fixes
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: Fix 4 verified M0 runtime bugs with unit tests: (1) add optional `truth?: TruthValue` to `knowledgeFactSchema` (`packages/contracts/src/connections/facts/knowledge-fact.ts`) and propagate `fact.truth ?? "true"` in `inference/assertions.ts`; (2) enforce strict safety monotonicity in `planner/action-spec.ts` (`read_only < reversible < lasting`, return `max(declared, modelRisk)` — never downgrade); (3) fix `"parsed_price"` -> `"parsed_currency"` in `knowledge-gap/diagnose.ts`; (4) cache extracted 3-letter currency codes per `lexicon` array reference via `WeakMap` in `grounding/ground-text.ts` instead of regex-scanning the full lexicon on every attribute string.
- Required reads: Current State; the 5 owned source files and their `tests/`.
- Owns (may edit): `packages/contracts/src/connections/facts/knowledge-fact.ts`, `packages/contracts/src/connections/facts/tests/**`, `packages/fluxiq/src/runtime/connections/planner/action-spec.ts`, `packages/fluxiq/src/runtime/connections/planner/tests/**`, `packages/fluxiq/src/runtime/connections/knowledge-gap/diagnose.ts`, `packages/fluxiq/src/runtime/connections/knowledge-gap/tests/**`, `packages/fluxiq/src/runtime/connections/grounding/ground-text.ts`, `packages/fluxiq/src/runtime/connections/grounding/tests/**`, `packages/fluxiq/src/runtime/connections/inference/assertions.ts`, `packages/fluxiq/src/runtime/connections/inference/tests/**`, and report file.
- Must not touch: `packages/fxkm/`, `tools/knowledge-trainer/`, `packages/fluxiq/src/framework/`, `docs/working/connections-scale-and-intelligence-plan.md`, git.
- Definition of done: Targeted vitest across all 5 modules passes + `node scripts/typecheck-changed.mjs` passes with 0 errors + zero web vocabulary.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-m0-runtime-fixes.md`

### Brief: exec-m0-permissive-cycles
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: (1) Create `tools/knowledge-trainer/full-global/is-a-cycle-filter.ts` implementing iterative Tarjan SCC detection and deterministic `is_a` cycle quarantine (`filterCyclicIsAFacts`) with unit tests; (2) update `tools/knowledge-trainer/build-global-db-cli.ts` so L1 builds are strictly permissive by default (excluding ConceptNet `CC BY-SA 4.0` unless explicit opt-in `--include-conceptnet-cc-by-sa` is passed, setting clean combined permissive license metadata `Apache-2.0 AND CC-BY-4.0 AND CC0-1.0 AND VerbNet-3.x`, and running `filterCyclicIsAFacts` on all `is_a` facts before writing). Do NOT run a full 250 MB SQLite download/rebuild.
- Required reads: Current State; `tools/knowledge-trainer/build-global-db-cli.ts`; `tools/knowledge-trainer/full-global/index.ts`; `tools/knowledge-trainer/full-global/tests/full-global.test.ts`.
- Owns (may edit): `tools/knowledge-trainer/full-global/is-a-cycle-filter.ts`, `tools/knowledge-trainer/full-global/tests/is-a-cycle-filter.test.ts`, `tools/knowledge-trainer/full-global/index.ts`, `tools/knowledge-trainer/full-global/tests/full-global.test.ts`, `tools/knowledge-trainer/build-global-db-cli.ts`, and report file.
- Must not touch: `packages/`, `.fluxiq/models/`, `docs/working/connections-scale-and-intelligence-plan.md`, git.
- Definition of done: Targeted vitest over `tools/knowledge-trainer/full-global/tests/` + `node scripts/typecheck-changed.mjs` passes with 0 errors.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-m0-permissive-cycles.md`

### Brief: exec-m1-fxkm-rust
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Build standalone `@fluxiq/fxkm` (`packages/fxkm/`) in Rust (`cargo 1.81.0`) + `napi-rs` native Node addon (`win32-x64-msvc`) + TypeScript wrapper (`src/index.ts`, `src/tests/fxkm.test.ts`): implement `.fxkm` v1 single-file 4KB-aligned immutable binary container (`[S1]` front-coded sorted dict + hash/MPHF exact + prefix, `[S2]` word-token inverted top-K index, `[S3]` optional bounded curated trigram index with `totalCountEstimate`/`isTruncated`, `[S4]` bidirectional Fact CSR with inline `layer|grade|truth|flags`, `[S5]` Lexicon bidirectional CSR, `[S6]` rules & role-split triggers, `[S7]` Tarjan SCC + Euler-tour + top-256-root bitset + BFL-128 `is_a` oracle, `[S8]` precomputed `concept_summary` + `landmark_snapshot`, `[S9]` zstd cold provenance frames with typed IDs only — no legacy string-ID reverse index), L2.5 mutable WAL overlay with semantic-key dedup + tombstones + compaction + multi-layer `L3 > L2.5 > L2 > L1` merge, and `fxkm-bench` synthetic 1M/10M scale benchmark binary.
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/db-billion-scale-architect.md`; `packages/contracts/src/connections/index.ts`.
- Owns (may edit): `packages/fxkm/**` and report file only.
- Must not touch: any file outside `packages/fxkm/**` and its report file; do not touch `packages/fluxiq/`, `packages/contracts/`, `tools/`, `apps/`, `pnpm-lock.yaml`, or git.
- Definition of done: `cargo test --release` passes, `napi` `.node` addon compiles and passes Node.js `v22.11.0` integration tests, and `fxkm-bench` reports measured 1M & 10M latencies (cold open, `isSubtypeOf`, `(pred, arg0)` fact, exact/prefix/token/bounded-trigram search, landmark load, L2.5 upsert, and file size).
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-m1-fxkm-rust.md`

### Brief: exec-m2-abstract-ir
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: Implement M2 domain-neutral abstract IR contracts under `packages/contracts/src/connections/` (`recovery/`, `lifecycle/`, `spatial/`, `temporal/`, `scoring/calibration.ts`, exported from `connections/index.ts`) — zero pixel/web/game vocabulary, browser-safe only — and decouple `packages/fluxiq/src/runtime/connections/planner/constraints.ts` from hardcoded `"available"`/`"price"` using a declarative `field_projection` lookup with clean defaults preserving all 5 existing benchmarks.
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md` (Sections 3.2–3.7); `packages/contracts/src/connections/index.ts`; `packages/contracts/src/connections/scoring/index.ts`; `packages/fluxiq/src/runtime/connections/planner/constraints.ts`.
- Owns (may edit): `packages/contracts/src/connections/{recovery,lifecycle,spatial,temporal}/**`, `packages/contracts/src/connections/scoring/{calibration.ts,index.ts,tests/**}`, `packages/contracts/src/connections/index.ts`, `packages/fluxiq/src/runtime/connections/planner/constraints.ts`, `packages/fluxiq/src/runtime/connections/planner/tests/constraints.test.ts`, and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/src/connections/facts/`, `packages/fluxiq/src/runtime/connections/{knowledge-base,inference,planner/action-spec.ts}`, `packages/fluxiq/src/framework/`, `tools/`, git.
- Definition of done: Targeted vitest across new contract tests + `planner/tests/` passes, `node scripts/typecheck-changed.mjs` passes with 0 errors, zero `web-vocabulary` hits.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-m2-abstract-ir.md`

### Brief: exec-m3b-kb-query-seam
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Implement the storage-agnostic two-phase live DB reasoning seam (`KBQueryProvider`, `SnapshotKnowledgeSlice`, `SliceManifest`, `WorkingSetBudget`, `isCompleteFor` K3 soundness guard, and `createInMemoryKbQueryProvider` reference adapter) under `packages/fluxiq/src/runtime/connections/knowledge-base/`, and wire optional `completenessChecker` into `packages/fluxiq/src/runtime/connections/inference/{unify.ts,types.ts}` so `expectedTruth: "unknown"` fails closed to `"unknown"` whenever a predicate is truncated.
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md` (Sections 1.2–1.5); `packages/fluxiq/src/runtime/connections/knowledge-base/{compile,types,index}.ts`; `packages/fluxiq/src/runtime/connections/inference/{unify,types}.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/knowledge-base/{query-provider.ts,slice-completeness.ts,in-memory-provider.ts,index.ts,tests/query-provider.test.ts}`, `packages/fluxiq/src/runtime/connections/inference/{unify.ts,types.ts,tests/soundness.test.ts}`, and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{planner,grounding,knowledge-gap,inference/assertions.ts}`, `packages/fluxiq/src/framework/`, `tools/`, git.
- Definition of done: Targeted vitest across `knowledge-base/tests/` + `inference/tests/` + `planner/tests/phase1-benchmarks.test.ts` passes, `node scripts/typecheck-changed.mjs` passes with 0 errors, soundness test proves truncated `expectedTruth: "unknown"` returns `"unknown"` and `sliceDigest` is deterministic.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-m3b-kb-query-seam.md`

### Brief: exec-w2-fxkm-cutover
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Cut over `packages/fluxiq/src/framework/persistence/automation/connections/model-db/` cleanly from SQLite to Rust `@fluxiq/fxkm` (zero backwards-compat shims per user rule): (1) fix the minor `mode`/`total_est` search cosmetic in `packages/fxkm/src/layered.rs` and rebuild `native/fxkm.win32-x64.node`, add `tsconfig.build.json`/`build` script in `packages/fxkm`, wire `@fluxiq/fxkm` in `tsconfig.base.json` and `packages/fluxiq/package.json` (`pnpm install --offline`); (2) rewrite `model-db/` to wrap `@fluxiq/fxkm` preserving `LayeredModelDatabase`, `writeKnowledgePackToModelDb`, `openModelDbWriter`, `openLayeredModelDatabase`, plus add `createFxkmKbQueryProvider` implementing `KBQueryProvider` over `.fxkm`; delete obsolete SQLite `model-db` files (`schema.ts`, `search.ts`, `subgraphs.ts`, `reader.ts` SQLite code) and update `model-db/tests/model-db.test.ts`; (3) update `inspector-api/model-db-source.ts` and `tools/knowledge-trainer/build-global-db-cli.ts` to default to `.fluxiq/models/global-model.fxkm`; (4) build `.fluxiq/models/global-model.fxkm` (permissive-only default, zero ConceptNet `CC BY-SA 4.0`, zero `is_a` cycles!) and verify sub-ms search, landmark, and lookup latencies!
- Required reads: Current State; `packages/fxkm/src/{index,types,layered.rs}`; `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{index,types,layered-db,tests/model-db.test}.ts`; `packages/fluxiq/src/runtime/connections/knowledge-base/query-provider.ts`; `packages/fluxiq/src/runtime/connections/inspector-api/model-db-source.ts`; `tools/knowledge-trainer/build-global-db-cli.ts`.
- Owns (may edit): `tsconfig.base.json`, `pnpm-lock.yaml`, `packages/fxkm/**`, `packages/fluxiq/package.json`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/**`, `packages/fluxiq/src/runtime/connections/inspector-api/model-db-source.ts`, `tools/knowledge-trainer/build-global-db-cli.ts`, and report file.
- Must not touch: `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{inference,planner,grounding,knowledge-base,knowledge-gap,adapter}/**`, `packages/fluxiq/src/framework/automation-service/**`, `docs/working/connections-scale-and-intelligence-plan.md`, git.
- Definition of done: `model-db/tests/model-db.test.ts` passes against Rust `.fxkm` (including `createFxkmKbQueryProvider`), `.fluxiq/models/global-model.fxkm` builds cleanly (permissive-only, 0 cycles) with measured sub-ms lookups/search/landmarks, `node scripts/typecheck-changed.mjs` passes with 0 errors.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w2-fxkm-cutover.md`

### Brief: exec-w2-planner-live-slice
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: (1) Forward `slice.isAtomComplete` cleanly through `inference/forward-chain.ts`, `planner/types.ts`, `planner/resolve.ts`, and `planner/session.ts` so live `SnapshotKnowledgeSlice` planning enforces K3 truncated-slice soundness end-to-end (with `planner/tests/live-slice.test.ts` proving truncated predicates fail closed to `KnowledgeGap` instead of fabricating `"true"`); (2) add context-aware Word Sense Disambiguation (WSD) ranking/gating in `grounding/lexicon-match.ts` (using optional node role / offered actions / co-occurring view concepts + specificity/layer tie-breakers) with `grounding/tests/wsd.test.ts` proving ambiguous UI words (`order`, `tab`, `charge`, `close`, `save`, `run`, `back`) resolve cleanly without precision collapse on large lexicons.
- Required reads: Current State; `packages/fluxiq/src/runtime/connections/knowledge-base/{query-provider,slice-completeness}.ts`; `packages/fluxiq/src/runtime/connections/inference/forward-chain.ts`; `packages/fluxiq/src/runtime/connections/planner/{types,resolve,session}.ts`; `packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/inference/forward-chain.ts`, `packages/fluxiq/src/runtime/connections/planner/{types.ts,resolve.ts,session.ts,tests/live-slice.test.ts}`, `packages/fluxiq/src/runtime/connections/grounding/{lexicon-match.ts,tests/wsd.test.ts}`, and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/`, `packages/fluxiq/src/framework/`, `packages/fluxiq/src/runtime/connections/{knowledge-base,knowledge-gap,adapter,inspector-api}/**`, `tools/`, git.
- Definition of done: Targeted vitest over `grounding/tests/`, `inference/tests/`, `planner/tests/` passes + `node scripts/typecheck-changed.mjs` passes with 0 errors + zero web vocabulary.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w2-planner-live-slice.md`

### Brief: exec-w2-fluxnode-symbolic-wire
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Wire `options.reasoner === "symbolic"` cleanly into FluxIQ's single FluxNode service entry (`packages/fluxiq/src/framework/automation-service/service/fluxnode/`), closing the verified M0 gap where zero callers existed outside `runtime/connections/`: create `symbolic-run.ts` bridging `runFluxNode` into `runSymbolicFluxNode` (preserving `repeatPolicy`, `actTargets`/scope permissions, secrets stripping, settings provenance, and fail-closed `offlineEngine: true` failure handling), add optional `symbolic?: ...` hook on `FluxNodeRunContext` in `run-fluxnode.ts` (routing `options.reasoner === "symbolic"` cleanly while leaving `options.reasoner === "llm"` 100% unchanged; failing loudly and clearly if `reasoner: "symbolic"` is requested without a symbolic host/runtime configured), and add `tests/fluxnode-symbolic.test.ts` proving end-to-end FluxNode dispatch under `reasoner: "symbolic"` and untouched `"llm"` behavior.
- Required reads: Current State; `packages/fluxiq/src/framework/automation-service/service/fluxnode/{run-fluxnode.ts,caller-options.ts,fluxnode-run.ts,result-of.ts,tests/fluxnode-runs.test.ts}`; `packages/fluxiq/src/runtime/connections/adapter/{index.ts,types.ts,driver.ts}`.
- Owns (may edit): `packages/fluxiq/src/framework/automation-service/service/fluxnode/{symbolic-run.ts,run-fluxnode.ts,caller-options.ts,tests/fluxnode-symbolic.test.ts}`, and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/`, `packages/fluxiq/src/framework/persistence/`, `packages/fluxiq/src/runtime/connections/**`, `tools/`, git.
- Definition of done: Targeted vitest over `service/fluxnode/tests/fluxnode-symbolic.test.ts` + `service/fluxnode/tests/fluxnode-runs.test.ts` passes + `node scripts/typecheck-changed.mjs` passes with 0 errors + `structure-audit` clean on touched files.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w2-fluxnode-symbolic-wire.md`

### Brief: exec-w3-fast-grounding
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Eliminate the ~100 ms/step JS-side `analyzeText` bottleneck during live 112k-lexicon grounding: (1) add a `WeakMap<ConceptLexiconEntry, AnalyzedPhraseCache>` + O(1) token-intersection prefilter in `grounding/lexicon-match.ts` so phrases are analyzed once per entry (never re-analyzed on every attribute string) and non-matching entries skip `matchPhrase` immediately; (2) add epoch-keyed normalized-text LRU caching & tight candidate pre-filtering in `model-db/slice-builder.ts` and `model-db/fxkm-kb-provider.ts`; (3) add `model-db/tests/fxkm-live-perf.test.ts` measuring live 5-env speedup over large lexicons and `.fluxiq/models/global-model.fxkm` (targeting <=2-5 ms/step warm!).
- Required reads: Current State; `packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts`; `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder.ts,fxkm-kb-provider.ts}`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts`, `packages/fluxiq/src/runtime/connections/grounding/tests/lexicon-match.test.ts`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder.ts,fxkm-kb-provider.ts,tests/fxkm-live-perf.test.ts}`, and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{working-memory,learning,chunking,benchmarks,inference,planner}/**`, `tools/`, git.
- Definition of done: `grounding/tests/` and `model-db/tests/` pass with verified >=10x speedup on large lexicons, `typecheck-changed.mjs` 0 errors, `structure-audit` 0 violations.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w3-fast-grounding.md`

### Brief: exec-w3-fxkm-billion-pack
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Upgrade `@fluxiq/fxkm` (`packages/fxkm/`) for 100M–1B byte density & bounded-RAM streaming builds (keeping public TS/napi APIs 100% compatible!): (1) compress `[S4]` Fact CSR (`CSR-Out`/`CSR-In` delta-varint edge encoding + compact `indptr`), `[S5]` Lexicon CSR varint postings, and `[S7]` compact/sparse root-hub & BFL tables to cut 10M size from `818.7 MiB` (`85.85 B/entry`) toward `~300–450 MiB` (`~30–46 B/entry`); (2) add external disk run spilling in `StreamingBuilder` Pass 2–4 respecting `mem_budget_bytes` so 10M+ builds stay low-RSS; (3) run `cargo test --release`, rebuild `native/fxkm.win32-x64.node` + `dist/`, verify `fxkm.test.ts`, and run `fxkm-bench --sizes 1000000,10000000` reporting exact before/after size, RSS, and latency!
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/exec-m1-fxkm-rust.md`; `packages/fxkm/src/{format,facts,lexicon,taxonomy,builder,reader,layered}.rs`.
- Owns (may edit): `packages/fxkm/**` and report file only.
- Must not touch: Anything outside `packages/fxkm/**` and report file; git; `.fluxiq/models/`.
- Definition of done: `cargo test --release --no-default-features` passes, `fxkm.test.ts` passes, `fxkm-bench` confirms significant size & RSS reduction while keeping sub-ms 10M search/lookup latencies.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w3-fxkm-billion-pack.md`

### Brief: exec-w3-benchmarks-and-ilp
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Build Wave 3 reactive intelligence upgrades & Benchmarks 6–10 (domain-neutral, zero web/pixel/game/LLM vocabulary): (1) `working-memory/trends.ts` (bounded snapshot ring buffer emitting `metric_rate`, `metric_trend`, `approaching`, `receding`, `converging_to`, `stalled` + `node_agency` exogenous-drift detection) exported from `working-memory/index.ts`; (2) `learning/relational-ilp.ts` (Popper-inspired deterministic Generate->Test->Constrain relational rule induction over bounded multi-entity joins + MDL predicate abstraction) exported from `learning/index.ts`; (3) `chunking/subgoal-chunk.ts` & `chunking/utility-pruner.ts` (subgoal-segmented `MethodRule` chunking + utility tracking & dominated-chunk pruning) exported from `chunking/index.ts`; (4) Benchmarks 6–10 under `benchmarks/` (#6 2.5D spatial/occlusion/reference frames, #7 temporal deadlines/lifecycles/unsafe-retry, #8 closed-loop approach/dynamic-agent, #9 cross-domain affordance + `ObservabilityGapReport`, #10 polysemy + 10k distractor-rule swamping stress test) with full unit tests!
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/knowledge-and-abstraction-architect.md` (Sections 3.2–3.7 & 5.2); `packages/contracts/src/connections/{recovery,lifecycle,spatial,temporal}/index.ts`; `packages/fluxiq/src/runtime/connections/{working-memory,learning,chunking,benchmarks}/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/{working-memory,learning,chunking,benchmarks}/**` and report file.
- Must not touch: `packages/fxkm/`, `packages/contracts/`, `packages/fluxiq/src/framework/`, `packages/fluxiq/src/runtime/connections/{grounding,inference,planner,knowledge-base,knowledge-gap,inspector-api}/**`, `tools/`, git.
- Definition of done: Targeted vitest across `working-memory/tests/`, `learning/tests/`, `chunking/tests/`, `benchmarks/tests/` passes, `typecheck-changed.mjs` 0 errors, `structure-audit` 0 violations (all files <=800 lines, barrels, zero web words).
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w3-benchmarks-and-ilp.md`

### Brief: plan-w4-stem-operators
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: Read-only architecture design for Wave 4: adding **Math concepts**, **Coding/Software concepts**, **Science concepts**, and **expanded Logical & Relational Operators** (`contains`, `inside`, `part_of` transitive, `equivalent_to`, `disjoint_with` K3 mutual exclusion, `opposite_of`, `precedes`/`follows`, `depends_on`/`requires`, `causes`/`enables`/`prevents`, `subset_of`/`member_of`, deterministic `math_eval`, `unit_convert` dimensional analysis, Allen temporal built-ins, frame-checked `spatial_distance`) into Core's `inference/builtins.ts` and strictly permissive L1 knowledge trainer (`tools/knowledge-trainer/full-global/`). Specify exact built-in signatures, L1 ontology modules, permissive-only sources (zero CC BY-SA / zero NC), anti-bloat discipline, and acceptance benchmarks.
- Required reads: Current State; `packages/fluxiq/src/runtime/connections/inference/builtins.ts`; `packages/fluxiq/src/runtime/connections/knowledge-base/compile.ts`; `tools/knowledge-trainer/full-global/{index.ts,units-measurements.ts,universal-l1-rules.ts}`.
- Owns (may edit): `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md` only.
- Must not touch: any source files, tests, other working docs, or git.
- Definition of done: Concrete, file-partitioned Wave 4 implementation blueprint ready to dispatch immediately after Wave 3.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md`

### Brief: exec-w4-relational-core
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Implement lazy `RelationClosureIndex` (`kb.relations`) in `knowledge-base/{relation-closures.ts,types.ts,compile.ts,index.ts}` + mark pure compute built-ins complete in `slice-completeness.ts` + implement all 14 extended logical/relational built-ins (`part_of`/`contains`, `inside`, `equivalent_to`, `disjoint_with`, `is_a` K3 mutual exclusion, `opposite_of`/`antonym_of`, `precedes`/`follows`, `depends_on`/`requires`, `causes`/`enables`/`prevents`, `subset_of`/`member_of`) with dynamic working-memory overlay in `inference/relational-builtins.ts` + comprehensive unit tests.
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md` (Sections 1–2 & 5); `packages/fluxiq/src/runtime/connections/knowledge-base/{compile,types,slice-completeness,index}.ts`; `packages/fluxiq/src/runtime/connections/inference/{builtins,types}.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/knowledge-base/{relation-closures.ts,types.ts,compile.ts,slice-completeness.ts,index.ts,tests/relation-closures.test.ts}`, `packages/fluxiq/src/runtime/connections/inference/{relational-builtins.ts,tests/relational-builtins.test.ts}`, and report file.
- Must not touch: `inference/{builtins.ts,index.ts,compute-builtins.ts,unit-convert.ts,format-valid.ts}`, `model-db/`, `packages/fxkm/`, `packages/contracts/`, `tools/`, `benchmarks/`, git.
- Definition of done: Targeted vitest over `knowledge-base/tests/` + `inference/tests/relational-builtins.test.ts` passes, `typecheck-changed.mjs` 0 errors in owned files, `structure-audit` 0 violations in owned files.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-relational-core.md`

### Brief: exec-w4-compute-core
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: Implement all 5 pure deterministic computational built-ins (`math_eval` with 16+ ops + `gt`/`gte`/`lt`/`lte`, 16-dimension affine `unit_convert` with `K < 0` & no-static-FX guards, clock-free Allen `temporal_rel`, frame-checked 2D/3D `spatial_distance`, ReDoS-safe `format_valid` across 7 formats) under `inference/{unit-convert.ts,format-valid.ts,compute-builtins.ts,tests/compute-builtins.test.ts}`.
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md` (Sections 3 & 5); `packages/fluxiq/src/runtime/connections/inference/{builtins,types}.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/inference/{unit-convert.ts,format-valid.ts,compute-builtins.ts,tests/compute-builtins.test.ts}`, and report file.
- Must not touch: `inference/{builtins.ts,index.ts,relational-builtins.ts}`, `knowledge-base/`, `model-db/`, `packages/fxkm/`, `packages/contracts/`, `tools/`, `benchmarks/`, git.
- Definition of done: `compute-builtins.test.ts` passes covering all ops, affine temperature, K3 `"unknown"` guards, frame mismatch, leap years, and ReDoS bounds; `typecheck-changed.mjs` 0 errors in owned files; `structure-audit` 0 violations.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-compute-core.md`

### Brief: exec-w4-stem-ontologies
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker` (Gemini 4 Neon, medium effort)
- Task: Build strictly permissive L1 STEM ontology modules (`math-ontology.ts`, `coding-ontology.ts`, `science-ontology.ts` incl. NIST CODATA 2022 constants + compact 118-element periodic table + GHS hazards), expand `units-measurements.ts` to 16 dimensions (fixing temperature delta vs affine labeling), add non-recursive stratified STEM L1 rules in `universal-l1-rules.ts`, add strictly capped (`sitelinks >= 25`, `<= 1,500`) practical STEM families in `wikidata-practical-entities.ts`, and wire into `build-global-db-cli.ts` + `tests/stem-ontologies.test.ts`. Do NOT run full `.fxkm` build in this worker (supervisor rebuilds after Wave 3+4 integration).
- Required reads: Current State; `docs/working/connections-scale-and-intelligence-plan/reports/plan-w4-stem-operators.md` (Sections 4 & 5); `tools/knowledge-trainer/full-global/{index,units-measurements,universal-l1-rules,wikidata-practical-entities}.ts`; `tools/knowledge-trainer/build-global-db-cli.ts`.
- Owns (may edit): `tools/knowledge-trainer/full-global/{math-ontology.ts,coding-ontology.ts,science-ontology.ts,units-measurements.ts,universal-l1-rules.ts,wikidata-practical-entities.ts,index.ts,tests/stem-ontologies.test.ts}`, `tools/knowledge-trainer/build-global-db-cli.ts`, and report file.
- Must not touch: `packages/`, `.fluxiq/models/`, `docs/working/connections-scale-and-intelligence-plan.md`, git.
- Definition of done: `tools/knowledge-trainer/full-global/tests/` passes (verifying 0 verifier errors, 0 `is_a` cycles, 0 `is_a`/`disjoint_with` contradictions, 0 CC BY-SA/NC, 0 web vocab, polysemy `matchWeight <= 0.78`, 0 1-char bare lexicon forms), `typecheck-changed.mjs` 0 errors in owned files, `structure-audit` 0 violations.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w4-stem-ontologies.md`

### Brief: exec-w5-web-viewer-and-s7
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: (1) Optimize `model-db/{slice-builder.ts,fxkm-kb-provider.ts}` so `isSubtypeOf` delegates directly to Rust FXKM `[S7]` (`0.002 ms`) instead of pulling 4,000–5,700 WordNet `is_a` facts into JS on every step (target `materializeMedianMs <= 2–3 ms`, `total5EnvWallMs <= 120 ms`); (2) rebuild `@fluxiq/fxkm`, `@fluxiq/contracts`, `@fluxiq/ui-components`, and `fluxiq` `dist/` so `apps/web` runs the live FXKM v2 engine; (3) audit & fix `/connections` Web Viewer (`apps/web/src/app/(panel)/connections/**`, `apps/web/src/app/api/connections/**`, `apps/web/src/features/connections-inspector/**`, `apps/web/next.config.ts`) so `@fluxiq/fxkm` native addon loads cleanly in Next.js, typed IDs (`l1:f:<seq>`, `concept:<name>`) & landmarks & search & detail pages work end-to-end against `.fluxiq/models/global-model.fxkm`, and verify via direct route handler tests + `apps/web` tests + `web:check`.
- Required reads: Current State; `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder,fxkm-kb-provider,tests/fxkm-live-perf}.ts`; `apps/web/next.config.ts`; `apps/web/src/app/(panel)/connections/page.tsx`; `apps/web/src/app/api/connections/**`; `apps/web/src/features/connections-inspector/**`.
- Owns (may edit): `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder.ts,fxkm-kb-provider.ts,tests/fxkm-live-perf.test.ts}`, `apps/web/next.config.ts`, `apps/web/src/app/(panel)/connections/**`, `apps/web/src/app/api/connections/**`, `apps/web/src/features/connections-inspector/**`, and report file.
- Must not touch: `packages/fxkm/`, `packages/flux-visual-adapter/`, `tools/knowledge-trainer/`, `D:\FluxIQWebExtension-Connections-Experimental\`, git.
- Definition of done: `fxkm-live-perf.test.ts` proves major speedup via `[S7]` delegation, all `/api/connections/*` routes return HTTP 200 with sub-ms–low-ms latencies against `.fluxiq/models/global-model.fxkm`, `apps/web` connections tests + `pnpm --filter @fluxiq/web check` pass.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w5-web-viewer-and-s7.md`

### Brief: exec-w5-visual-adapter
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Research, architect, and build standalone package `packages/flux-visual-adapter/` (`@fluxiq/visual-adapter` / `FluxVisualAdapter` — completely separate from Core runtime so Core stays 100% pixel-free!): (1) ultra-fast change-driven RGBA frame perception engine (tile-diff change detector, connected-component/contour region proposer, geometry/aspect/contrast/border/containment/grid-alignment/occlusion/motion-frame extractor, persistent `Candidate -> Tracked -> Established -> Archived` tracker) benchmarking `<5 ms` per incremental 1080p frame; (2) clean `defineEnvironment` adapter emitting standardized `EnvironmentView` / `EnvironmentNode`s (raw visual descriptors/hashes hidden via `showToModel: false` / `exposeToReasoner: false`, exposing clean neutral symbolic structural attributes & quantized prototype cluster IDs `vproto:<hash>`); (3) symbolic image training & multi-environment representation proof (privileged-label offline training on synthetic rendered multi-environment pixel frames -> Popper relational ILP rule induction -> solving unseen pixel-only rendered frames through Core's `decideNextSymbolicStep` at 0 LLM calls and 0 DOM access!).
- Required reads: Current State; `packages/contracts/src/environment-nodes/index.ts`; `packages/contracts/src/connections/{spatial,temporal}/index.ts`; `packages/fluxiq/src/runtime/connections/{planner,learning,working-memory}/index.ts`.
- Owns (may edit): `packages/flux-visual-adapter/**` and report file only.
- Must not touch: `packages/fluxiq/`, `packages/contracts/`, `packages/fxkm/`, `apps/web/`, `tools/`, `D:\FluxIQWebExtension-Connections-Experimental\`, git.
- Definition of done: Comprehensive architecture & symbolic-image-representation findings in report, working `@fluxiq/visual-adapter` package with unit + benchmark + end-to-end pixel-only symbolic-planning tests passing, verified `<5 ms` incremental 1080p frame budget, `tsc --noEmit` 0 errors, `structure-audit` 0 violations.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w5-visual-adapter.md`

### Brief: exec-w5-l1-rich-knowledge
- Repository: this repository
- Track/Model/Effort: Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- Task: Expand high-leverage strictly permissive L1 knowledge (ZERO CC BY-SA, ZERO NC, ZERO trivia bloat, ZERO web vocabulary): (1) extend `tools/knowledge-trainer/full-global/oewn-archive.ts` to extract `causes`, `entails` (`requires`), `mero_member` (`member_of`), `mero_substance` (`part_of`), `similar` (`equivalent_to`), `attribute` (`has_property`), and `adv.*` adverbs from the already-cached CC BY 4.0 OEWN 2026 zip; (2) create `error-recovery-lifecycle-ontology.ts` (FailureKind, RetrySafety, RecoveryStrategy, full LifecycleState transitions, idempotence, compensating actions) and `spatial-temporal-visual-schema-ontology.ts` (neutral qualitative spatial/2.5D/reference-frame axioms, Allen temporal concepts, and neutral structural-visual affordance schemas for `FluxVisualAdapter` & spatial clients); (3) wire into `full-global/index.ts`, `build-global-db-cli.ts`, add tests, and rebuild `.fluxiq/models/global-model.fxkm` v2 reporting exact before/after relation counts, size, 0 cycles, sub-ms medians, and 5/5 pass!
- Required reads: Current State; `tools/knowledge-trainer/full-global/{oewn-archive,index,math-ontology,universal-l1-rules}.ts`; `tools/knowledge-trainer/build-global-db-cli.ts`.
- Owns (may edit): `tools/knowledge-trainer/full-global/{oewn-archive.ts,error-recovery-lifecycle-ontology.ts,spatial-temporal-visual-schema-ontology.ts,index.ts,tests/**}`, `tools/knowledge-trainer/build-global-db-cli.ts`, and report file.
- Must not touch: `packages/`, `apps/web/`, `D:\FluxIQWebExtension-Connections-Experimental\`, git.
- Definition of done: `tools/knowledge-trainer/full-global/tests/` passes, rebuilt `.fluxiq/models/global-model.fxkm` passes Static Verifier (0 errors), 0 `is_a` cycles, strictly permissive license, sub-ms lookup medians, 5/5 benchmark pass, `typecheck-changed` 0 errors, `structure-audit` 0 violations.
- Report to: `docs/working/connections-scale-and-intelligence-plan/reports/exec-w5-l1-rich-knowledge.md`

---

## Work Ledger

### 2026-12-25 — Waves 5–8 complete: Sub-1ms 4-Layer Rust `FxkmUnifiedRuntime` (`62.7 µs` @ 10M / `0.36 ms` p50, `0.425 ms` p95 Node↔Rust), Zero-Contradiction 217K L1, Fixed Web Viewer, `@fluxiq/visual-adapter` + Zero-DOM Live Chromium E2E, Web L2 (18/18 Chromium), and Desktop/Mobile + CLI/DevOps L2 Packs
- Agent: supervisor, with `exec-w5-l1-rich-knowledge`, `exec-w5-web-viewer-and-s7`, `exec-w5-visual-adapter`, `research-w5-sub1ms-100m`, `exec-w5-web-extension-finish`, `exec-w6-ext-heavy-browser-bench`, `exec-w6-sub1ms-rust-core`, `exec-w7-oewn-synset-and-regex-cache`, `exec-w7-cross-env-l2-packs`, `exec-w7-visual-live-browser-e2e`, `exec-w7-ext-audit-cleanup`, `exec-w8-fxkm-napi-and-parity`
- Changed: `packages/fxkm/**`, `packages/flux-visual-adapter/**`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder.ts,fxkm-kb-provider.ts,fxkm-runtime-session.ts,index.ts,tests/**}`, `packages/fluxiq/src/runtime/connections/{grounding/values.ts,grounding/tests/values.test.ts,inspector-api/model-db-source.ts,inspector-api/tests/model-db-source.test.ts}`, `apps/web/{next.config.ts,src/app/(panel)/connections/**,src/app/api/connections/**,src/features/connections-inspector/**}`, `tools/knowledge-trainer/{build-global-db-cli.ts,full-global/**,env-packs/**}`, `tsconfig.base.json`, `pnpm-lock.yaml`, `scripts/structure-audit/bounds-register.json`, `docs/working/connections-scale-and-intelligence-plan.md`, `docs/working/connections-scale-and-intelligence-plan/reports/**`, `docs/working/README.md`, and downstream `D:\FluxIQWebExtension-Connections-Experimental` `exp/connections` (`bbe69defa`).
- Why: Achieve sub-1ms full-system 4-layer (`L1+L2+L2.5+L3`) symbolic decision latency in Rust + Node `napi-rs`, expand permissive L1 knowledge with zero cycles/contradictions, fix the `/connections` Web Viewer, research/build/prove standalone zero-DOM `@fluxiq/visual-adapter` on live Chromium screenshots, and prove cross-environment transfer across Web (Mind2Web 1,009 tasks), Desktop/Mobile, and CLI/DevOps L2 packs.
- Validation: `cargo test --release --no-default-features -j 1` -> 21/21 passed (0 warnings, 0.20s); `fxkm-bench-100m --l1-entries 10000000 --l2-entries 50000 --l25-entries 10000 --l25-tombs 5000 --rules 10000` -> 310.16 MiB, steady `62.7 µs` p50 / `87.5 µs` p95, unchanged `0.2 µs`, cold50 `462.2 µs`, rollback `29,061/s`; `pnpm --filter @fluxiq/fxkm test` -> 1/1; `fxkm-runtime-parity.test.ts` -> 3/3 (`hasS10Mmap: true`, live Node↔Rust `0.354–0.366 ms` p50 / `0.423–0.428 ms` p95 / `0.693–0.707 ms` p99 / `0.032 ms` unchanged, exact `0.0001` parity); `build-global-db-cli.ts` -> `32.6 MB`, `217,435` facts, `140,513` lexicon, `85` rules, `0` SCCs/`0` cycles/`0` contradictions, Static Verifier `ok (0 errors)`, `5/5 PASS` (`1.726 ms`); `build-env-packs-cli.ts` + `env-packs.test.ts` -> 4/4 (`0.651 ms` CLI/DevOps, `1.585 ms` Desktop/Mobile); `full-global/tests` + `grounding/tests` -> 66/66; `symbolic-run.test.ts` -> 7/7; `model-db-source.test.ts` -> 1/1; `@fluxiq/web` routes + components -> 10/10; `@fluxiq/visual-adapter` -> 6/6 (`0.630 ms` p50 @ 1080p); downstream `FluxIQWebExtension` `exp/connections` (`bbe69defa`): 495/495 domain tests, 18/18 live DOM Chromium scenarios, 4/4 live zero-DOM pixel Chromium scenarios, chrome/firefox builds, `structure-audit.mjs` 0 violations.
- Outcome: Accepted (with host `D:\` HDD/RAM single-bit flip alert logged for 100M+ local disk builds).
- Follow-up: Wire `FxkmRuntimeSession` into `symbolic-run.ts` as default fast path, verify host hardware before running 100M/1B disk benchmarks, and fix `apps/extension/src/content/environment-view/lists.ts` 3-row minimum for trailing pagination pages.

### 2026-12-25 — Wave 3 & Wave 4 complete: FXKM v2 (41.9 B/entry, 300.8 MiB RSS @ 10M), Fast Grounding (0.014 ms), Trends/Relational ILP/Subgoal Chunking, 14 Relational + 5 Compute Built-ins, Permissive STEM L1 (26.2 MB), Benchmarks 6–13 & 25/25 Randomized FluxNodes
- Agent: supervisor, with `exec-w3-fast-grounding`, `exec-w3-fxkm-billion-pack`, `exec-w3-benchmarks-and-ilp`, `plan-w4-stem-operators`, `exec-w4-relational-core`, `exec-w4-compute-core`, `exec-w4-stem-ontologies`, `exec-w4-random-fluxnodes`
- Changed: `packages/fxkm/**`, `packages/fluxiq/src/runtime/connections/{grounding,inference,knowledge-base,working-memory,learning,chunking,benchmarks}/**`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/{slice-builder.ts,fxkm-kb-provider.ts,tests/fxkm-live-perf.test.ts}`, `tools/knowledge-trainer/{build-global-db-cli.ts,full-global/**}`, `scripts/structure-audit/bounds-register.json`, `docs/working/connections-scale-and-intelligence-plan.md`, `docs/working/README.md`
- Why: Achieve 100M–1B byte density and bounded build RAM in `@fluxiq/fxkm`, crush JS grounding latency, add trend/derivative detection + Popper-inspired relational ILP + subgoal chunking with utility pruning, add 14 extended logical/relational operators + 5 deterministic computational built-ins + strictly permissive Math/Coding/Science L1 ontologies, and prove reliability across Benchmarks 1–13 and 25 procedurally randomized FluxNode environments.
- Validation: `cargo test --release --no-default-features` -> 4/4 passed; `fxkm-bench --sizes 10000000` -> 399.71 MiB (41.91 B/entry), peak RSS 300.8 MiB (12.7x lower), cold open 0.806 ms; `build-global-db-cli.ts` -> `.fluxiq/models/global-model.fxkm` 26.2 MB (9.67x smaller than SQLite, 204,510 facts, 112,867 lexicon, 85 rules, 0 ConceptNet CC BY-SA, 0 `is_a` cycles, search 0.067–0.078 ms, landmarks 0.763 ms, 5/5 PASS); `fxkm-live-perf.test.ts` -> 50k warm `matchLexicon` 0.023 ms, `materializeWorkingSet` 0.481 ms; `inference/tests` + `knowledge-base/tests` -> 50/50 passed; `working-memory`/`learning`/`chunking`/`benchmarks/tests` -> 100% passing incl. Benchmarks 6–13 + 25/25 randomized FluxNodes (25/25 offline verified, 25/25 replay0, 0 unsafe retries, 0 unpermitted lasting acts, 0 LLM calls, p50 0.169 ms / p95 2.001 ms); `tools/knowledge-trainer/full-global/tests/` -> 30/30 passed; `typecheck-changed.mjs` -> 0 errors; `structure-audit.mjs` -> passed (0 violations).
- Outcome: Accepted
- Follow-up: Commit & push Waves 3 + 4 to `origin/exp/connections`, then begin Wave 5 on downstream `F:\!FluxIQWebExtension` (`exp/connections` branch off `dev`).

### 2026-12-24 — Wave 1 & Wave 2 complete: M0 fixes, Rust `@fluxiq/fxkm` cutover, M2 Abstract IR, Live KB Seam + WSD, FluxNode symbolic wiring
- Agent: supervisor, with `exec-m0-runtime-fixes`, `exec-m0-permissive-cycles`, `exec-m1-fxkm-rust`, `exec-m2-abstract-ir`, `exec-m3b-kb-query-seam`, `exec-w2-fxkm-cutover`, `exec-w2-planner-live-slice`, `exec-w2-fluxnode-symbolic-wire`
- Changed: `packages/fxkm/**`, `packages/contracts/src/connections/**`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/**`, `packages/fluxiq/src/framework/automation-service/service/fluxnode/{run-fluxnode.ts,symbolic/**}`, `packages/fluxiq/src/runtime/connections/{grounding,inference,knowledge-base,knowledge-gap,planner,inspector-api}/**`, `tools/knowledge-trainer/{build-global-db-cli.ts,full-global/**}`, `tsconfig.base.json`, `packages/fluxiq/package.json`, `pnpm-lock.yaml`, `docs/working/connections-scale-and-intelligence-plan.md`, `docs/working/README.md`
- Why: Execute approved M0 safety/wiring/permissive-license/cycle fixes, build and cut over cleanly from SQLite to Rust zero-copy `mmap` `@fluxiq/fxkm`, add domain-neutral Abstract IR contracts, wire live `KBQueryProvider` + K3 soundness + WSD, and wire `reasoner: "symbolic"` into FluxIQ's single FluxNode entry.
- Validation: `cargo test --release --no-default-features` -> 2 passed, 0 failed (0.03s); `node --experimental-transform-types --test packages/fxkm/src/tests/fxkm.test.ts` -> 1 pass (37.9ms); `fxkm-bench --sizes 1000000,10000000` -> 10M entries 818.74 MiB, cold open 1.994ms, exact 3.1us, `*ing*` 19.8us, landmarks 149.9us; `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> `.fluxiq/models/global-model.fxkm` 40.6 MiB (202,955 facts, 112,434 lexicon, 59 rules, 0 ConceptNet CC BY-SA, 0 `is_a` cycles, search medians 0.060–0.071ms, landmarks 0.709ms, 5/5 live FXKM benchmarks achieved); `pnpm --filter @fluxiq/contracts exec vitest run src/connections` -> 16/16 files (39/39 tests); `vitest-groups.mjs` + post-fix targeted reruns (`global-model-v1.test.ts`, `wsd.test.ts`, `symbolic-run.test.ts`, `model-db.test.ts`, `live-slice.test.ts`, `phase1-benchmarks.test.ts`, `fluxnode-runs.test.ts`) -> all passing (167/167 total across parallel + real-sql + contracts + 14/14 trainer tests); `node scripts/typecheck-changed.mjs` -> 0 errors across all 367 changed files; `node scripts/structure-audit.mjs` -> passed (0 violations).
- Outcome: Accepted
- Follow-up: Wave 3 (optimize JS-side `analyzeText` in `materializeWorkingSet` for ~1–2 ms total step wall time on 112k lexicon, add Elias-Fano/varint + external Pass 2–4 spilling in `packages/fxkm` for 100M–1B builds, build Benchmarks 6–10 + M4 ontology expansions + relational ILP & subgoal chunking).

### 2026-12-24 — Three-team architecture plan, empirical DB audit, and consultant critique
- Agent: supervisor, with `db-billion-scale-architect`, `knowledge-and-abstraction-architect`, and `consultant-critique-and-roadmap-architect`
- Changed: `docs/working/connections-scale-and-intelligence-plan.md`, `docs/working/connections-scale-and-intelligence-plan/reports/{db-billion-scale-architect,knowledge-and-abstraction-architect,consultant-critique-and-roadmap-architect}.md`, `docs/working/README.md`
- Why: Establish a grounded, verified future plan covering 1ms@1B database redesign (`FXKM`), live DB-backed symbolic reasoning & abstract multi-environment ontology, and candid pushbacks on the consultant transcript before any code changes begin.
- Validation: `git rev-list --left-right --count origin/dev...HEAD` -> `0 13`; `Select-String` across `packages/fluxiq/src` (excl. `runtime/connections/` and tests) -> 0 callers of `createSymbolicFluxNodeDriver`/`runSymbolicFluxNode`/`reasoner`; direct source reads confirmed `planner/action-spec.ts:53` safety downgrade, `knowledge-gap/diagnose.ts:18` `"parsed_price"` mismatch, and `planner/constraints.ts:46-63` hardcoded fields; read-only `sqlite3` `dbstat` probe confirmed `253,292,544 B`, `54.6%` symbol pollution, `3,251`-concept `is_a` SCC, and `"ing"` `13.6%` trigram skew. No code or DBs modified.
- Outcome: Accepted
- Follow-up: Present plan and open decisions to the user; begin M0 upon explicit approval.

---

## Open Questions

1. **Rust `napi-rs` (`@fluxiq/fxkm`) vs. C++ addon:** Are you happy introducing one small Rust `napi-rs` package (`@fluxiq/fxkm`, prebuilt npm binaries for Win/Mac/Linux, zero runtime build tools for users) to achieve `<1 ms` at 1B entries? *(Recommended: Yes — cleanest path for mmap, PTHash, Roaring, Rayon parallel external sort, and memory safety.)*
2. **Codex's in-flight SQLite search fix:** Should we let Codex finish its 1–2 day single-query SQLite search projection checkpoint first for immediate Inspector relief, or skip straight to M0 + `FXKM`? *(Recommended: Let Codex finish the 1–2 day SQLite checkpoint only if you want fast Inspector search this week; do not invest in further FTS5 tuning.)*
3. **L1 License Profile (ConceptNet `CC BY-SA 4.0`):** Confirm whether to support dual L1 build profiles (`permissive-commercial` Apache-2.0/CC0/CC-BY-4.0 vs. `open-sharealike` including ConceptNet) so commercial builds stay share-alike-free. *(Recommended: Yes, dual profiles + quarantine ConceptNet `is_a` cycles immediately.)*
4. **External string-ID reverse lookup (`[S9]` `external_id_mphf`):** Can Inspector/callers move cleanly to typed IDs (`l1:f:<seq>`, `concept:<name>`) post-cutover, saving ~400 MB at 1B, or do legacy string IDs like `l1.conceptnet.<hash>` need reverse lookup? *(Recommended: Move to typed IDs per no-backwards-compat rule.)*
5. **First post-web adapter in M6:** After proving the official Web Extension L2 pack (M3a), which non-web environment adapter should go first — Desktop/OS Accessibility (with optional DXGI/OCR fallback for canvas) or a 2.5D Game Adapter? *(Recommended: Desktop/OS Accessibility first, then 2.5D Game Adapter.)*
