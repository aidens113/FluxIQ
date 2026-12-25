# Knowledge Scaling, Live DB-Backed Reasoning & Domain-Neutral Abstract Concept Architecture

**Brief:** `knowledge-and-abstraction-architect`  
**Status:** Design proposal (no code, tests, docs, or DBs modified)  
**Scope:** Closing the live planner DB gap, establishing honest symbolic intelligence ceilings, defining the domain-neutral abstract concept IR & L1 ontology (web, desktop, mobile, 2D/3D games, robotics), specifying the prioritized dataset/privileged-data training pipeline, and laying out a phased multi-environment benchmark roadmap.

---

## Executive Summary

FluxIQ's symbolic connections engine currently passes 5/5 synthetic benchmarks at ~1.29–1.58 ms median decision latency with zero LLM calls, but its **live reasoning loop only consumes the compact `reasoningCore`** (`FLUXIQ_GLOBAL_MODEL_V1` plus small curated packs), leaving the 323,361-fact / 215,009-lexicon / 1,032,676-symbol Global Model SQLite DB (`.fluxiq/models/global-model.sqlite`) exclusively to the Inspector. Worse, several latent seams block scaling straight to the full DB or generalizing beyond flat GUI trees: async `sqlite3` vs. pure synchronous inference, unindexed/full-scan patterns in grounding and unification, missing soundness guards for truncated open-world K3 retrieval, hardcoded domain-ish constraint fields (`price`, `available`), flat 1-hop LGG induction, and a safety-downgrade edge case in `resolveEffectiveSafety`.

This design makes four core architectural commitments:

1. **Two-Phase Per-Snapshot Working-Set Materialization (`KBQueryProvider` -> `SnapshotKnowledgeSlice`)** decouples async/indexed DB storage from the pure synchronous K3 inference and planner engines. Exact, unbudgeted indexed queries serve safety, rules, grounding, and closed-world negations; bounded spreading activation serves *only* advisory enrichment. Every `ContrastiveProofTree` records the retrieved slice digest and layer digests for bit-for-bit replay.
2. **Quality & Relational Structure Beat Fact Volume:** dumping 100M trivia triples degrades precision via lexicon polysemy and triggers Soar's swamping/utility problem. Symbolic training focuses on relational schemas, action frames, causal invariants, affordances, lifecycles, typed constraints, and spatial/temporal axioms — reserving Teacher-LLM-on-Gap for open-ended goal compilation, novel pragmatics, and unmodeled physics.
3. **Domain-Neutral Abstract Concept IR (No Pixels, No Web, No Game Terms):** concrete Zod contracts extend `@fluxiq/contracts/connections` with qualitative spatial/2.5D/3D-agnostic relations + reference frames, Allen temporal intervals + trend/derivative observations + closed-loop supervisory control hooks, lifecycle state machines + recovery semantics, evidence-backed affordances + agency classification, typed quantities/identifiers/aggregates, Popper-inspired counterexample-guided relational ILP, subgoal-based chunking, and strict `L3 -> L2.5 -> L2 -> L1` promotion gates.
4. **Privileged-Data, License-Clean Layered Training Pipeline:** offline behavioral datasets (prioritizing `Mind2Web`, `AndroidControl`, `OSWorld`, `MineRL` JSON logs, and `Open X-Embodiment` state subsets; excluding `WebLINX` from commercial builds due to `CC BY-NC-SA 4.0`) train strictly **L2 environment-class** models. Privileged simulator/DOM ground truth may induce and verify rules offline, but a hard observability verifier rejects any rule whose runtime `WHEN` preconditions reference unexposed attributes.

---

## 1. Closing the Biggest Current Gap: Live Planner DB Integration

### 1.1 Exact Audit of Current Disconnection & Bottlenecks

| Subsystem | File (verified) | Current Behavior | Why It Breaks at 323k–1B Scale |
| --- | --- | --- | --- |
| Build split | `tools/knowledge-trainer/build-global-db-cli.ts:62-68,294-300` | Strips `OEWN_2026`, `SCHEMA_ORG_FULL`, `CONCEPTNET_5_7`, `VERBNET_3_4`, `WIKIDATA_PRACTICAL` into `LOOKUP_ONLY_SOURCES` before running the 5-env benchmark. | The benchmark never exercises the full corpus; any `action_alias`, `action_risk`, lexicon, or taxonomy fact coming only from lookup-only sources is invisible to the live planner. |
| Grounder | `packages/fluxiq/src/runtime/connections/grounding/ground-text.ts:69-71`, `lexicon-match.ts:171-220` | Filters *every* lexicon entry with a regex on every attribute string to find 3-letter currency codes, then scans all entries linearly in `matchLexicon`. | `O(nodes × attrs × |lexicon|)`. At 215k entries, grounding one 20-node screen runs millions of phrase normalizations (`analyzeText` called inside the inner loop!). |
| Knowledge Base | `runtime/connections/knowledge-base/compile.ts:72-295` | Loads all packs into JS `Map`s (`factsByPredicate`, `lexiconBySurfaceForm`, `directParentsByConcept`, memoized `ancestorsOf`/`descendantsOf`). | Cold-start streaming of 1M symbols takes ~1.5–2.0 s; full-DB facts in JS heap would exhaust RAM long before 100M facts. |
| K3 Inference | `runtime/connections/inference/forward-chain.ts:46-127`, `assertions.ts:15-108`, `builtins.ts:41-106` | Iterates every `FactRule` in every stratum; `collectCandidateAssertions` pulls the *entire* `kb.factsByPredicate.get(pred)` array; `resolveTransitiveIsA` traverses in-memory maps (and if both args are variables, enumerates the entire `is_a` transitive closure!). `assertions.ts:44` hardcodes `truth: "true"` for all KB facts. | Pulling all `is_a` or `synonym` facts across 323k+ rows stalls per step; open-variable `is_a(?x, ?y)` explodes quadratically; DB facts cannot represent explicit `truth: "false"`. |
| Planner | `runtime/connections/planner/resolve.ts:119-269`, `action-spec.ts:65-82` | Scans all `kb.methodRules` and `kb.transitionRules`; `modelActionRisk` does `.find(...)` over all `action_alias` and `action_risk` facts. | Linear scan over tens of thousands of learned L2/L2.5 rules and facts; also violates safety monotonicity (see Section 6). |
| Learning & Promotion | `runtime/connections/learning/promote.ts:138-140`, `verifier.ts` | Calls `compileKnowledgeBase(orderedBasePacks, environment)` from scratch on every promotion check. | Recompiling L1/L2 packs per candidate rule is infeasible with DB-backed layers. |
| Persistence | `model-db/schema.ts:16-94`, `model-db/layered-db.ts:39-61`, `model-db/reader.ts:81-118` | `reader.ts` eagerly loads all symbols into `idToText[]`; `layered-db.ts` merges layers by `item.id` instead of semantic key `(predicate, args)`; `facts` has no `arg1`-first index, no `truth` column, and no Euler-tour/reachability index for `is_a`. | Two layers asserting the same `(pred, args)` with different IDs both survive; `reader.ts` cannot skip cold symbol load; reverse lookups and transitive `is_a` require full scans. |

### 1.2 Core Architectural Seam: Two-Phase Per-Snapshot Working-Set Materialization

**Critical constraint:** `runStratifiedInference`, `decideNextSymbolicStep`, `groundAttributeText`, `unifyAtom`, and `runSymbolicBenchmarkLoop` are **pure synchronous functions**, while `LayeredModelDatabase` (`model-db/types.ts`) is **async (`Promise`-based)**. Sprinkling `await` inside `unify.ts` would destroy ~1.3 ms performance, introduce microtask interleaving, complicate deterministic replay, and risk torn reads during concurrent L2.5 WAL writes.

Instead, introduce a two-phase boundary:

```text
EnvironmentView + GoalSpec + LayerEpoch
        │
        ▼  Phase 1 (async, batched, read-snapshot pinned; <= 0.5–1.0 ms warm budget)
  KBQueryProvider.materializeWorkingSet(request)
        │  1. Exact Grounding Fetch    (IDF-gated n-gram lexicon tokens + cached ISO currency set)
        │  2. Exact Safety & Risk      (unbudgeted action_alias + action_risk point lookups)
        │  3. Exact Triggered Rules    (indexed by active goal predicates, offered actions, grounded concepts)
        │  4. Exact Taxonomy Closure   (Euler-tour/SCC index or batched ancestor lookup for grounded concepts)
        │  5. Exact Rule-Body Facts    (batched point lookups for predicates referenced in candidate rule `when`)
        │  6. Optional Bounded Expand  (advisory spreading activation ONLY — never for safety or `unknown` negation)
        │
        ▼  Produces frozen, immutable, content-addressed:
  SnapshotKnowledgeSlice (implements SynchronousKnowledgeReader — drop-in for CompiledKnowledgeBase)
        + SliceManifest { layerDigests, retrievalPolicyVersion, queryFingerprints, completenessByPredicate, sliceDigest }
        │
        ▼  Phase 2 (pure, synchronous, deterministic, zero I/O)
  groundAttributeText() -> runStratifiedInference() -> decideNextSymbolicStep()
        │
        ▼  ContrastiveProofTree embeds `sliceDigest` + `layerDigests` + `completenessByPredicate`
```

**Why this seam wins:**
- **Zero rewrite of K3 core:** `UnificationContext` and `ResolveSymbolicStepInput` accept a narrow synchronous interface `SymbolicKnowledgeView` (satisfied by both legacy `CompiledKnowledgeBase` and `SnapshotKnowledgeSlice`).
- **Storage-engine agnostic:** `KBQueryProvider` wraps `LayeredModelDatabase` (SQLite) today and wraps the `db-billion-scale-architect` mmap/CSR/FST/native engine tomorrow with zero planner changes. (If the future engine offers synchronous mmap reads, Phase 1 collapses to zero-copy views while keeping `SliceManifest` intact!)
- **Bit-for-bit deterministic replay:** Replaying a recorded decision passes the pinned `SnapshotKnowledgeSlice` (or re-runs `materializeWorkingSet` against immutable layer digests with `retrievalPolicyVersion`). No wall-clock randomness, no async callback race, no torn L2.5 reads.
- **No N+1 query storms:** Phase 1 issues **3–5 batched queries per observation** (one per stage, deduplicated and sorted canonically by code unit), not one query per node/attribute/atom.

### 1.3 Proposed Contracts (`KBQueryProvider` & `SymbolicKnowledgeView`)

```ts
export type PredicateCompleteness =
  | "complete"             // Every matching row across mounted layers (L3 > L2.5 > L2 > L1) is in slice
  | "complete_for_bound"   // Complete ONLY for specific `(pred, boundArgs)` keys listed in `completeKeys`
  | "truncated";           // Budget hit or advisory-only; open-world `expectedTruth: "unknown"` is FORBIDDEN

export interface SliceManifest {
  readonly retrievalPolicyVersion: "fluxiq.kb-slice.v1";
  readonly mountedLayerDigests: readonly { readonly layer: KnowledgeLayer; readonly packId: string; readonly digest: string }[];
  readonly workspaceEpoch: number;           // Monotonic write counter on L2.5 WAL DB
  readonly sliceDigest: string;              // SHA-256 over canonical sorted IDs + completeness flags
  readonly completePredicates: readonly string[];
  readonly completeBoundKeys: ReadonlyMap<string, readonly string[]>; // pred -> canonical arg-pattern keys
  readonly truncatedPredicates: readonly string[];
  readonly budgetUsed: { readonly facts: number; readonly lexicon: number; readonly rules: number; readonly activationHops: number };
}

export interface KBQueryProvider {
  readonly epoch: () => Promise<number>;
  materializeWorkingSet(input: {
    readonly environment: Environment;
    readonly viewNodeTexts: readonly { readonly nodeId: string; readonly attribute: string; readonly text: string }[];
    readonly offeredActions: readonly string[];
    readonly viewContextValues: readonly string[];
    readonly goal: GoalSpec;
    readonly previousSliceHints?: readonly string[]; // Prior step active concepts for cache warming only
    readonly budget: WorkingSetBudget;               // Applies ONLY to advisory expansion, never safety/rules
  }): Promise<SnapshotKnowledgeSlice>;
  // Exact unbudgeted helpers for learning, static verification, and promotion
  lookupExactFacts(queries: readonly FactLookupKey[]): Promise<readonly KnowledgeFact[]>;
  lookupExactActionRisk(actionNames: readonly string[]): Promise<ReadonlyMap<string, ActionRiskClassification>>;
  lookupRulesForIncrementalVerify(rule: ConnectionRule): Promise<readonly ConnectionRule[]>;
  checkIsA(child: string, ancestor: string): Promise<boolean>;
  close(): Promise<void>;
}
```

### 1.4 Sub-Millisecond Retrieval Strategy Per Subsystem

1. **Grounder (`groundAttributeText`):**
   - **Pre-cached small tables (loaded once per layer epoch, <50 KB):** `currencyCodes: ReadonlySet<string>` (~180 ISO 4217 codes — eliminates the 215k-entry filter on line 69 of `ground-text.ts`), `stopTokens`, and `highFreqTokenCutoff` (IDF table).
   - **Batched n-gram + token lexicon fetch:** normalize and tokenize *all* visible node attributes in one pass, deduplicate tokens/bigrams, drop pure stopwords for initial candidate fetch (while retaining them for exact phrase verification in JS), and issue **one** batched `lookupLexiconByTokens` query against an inverted index keyed by `(token_id, rarest_token_rank)` with covering `(entry_id, phrase_len)`.
   - **Phrase verification & WSD:** apply `matchLexicon` only on the returned candidate set (typically 50–300 entries instead of 215,009) — **plus** disambiguation scoring using environment role/action context and `is_a` overlap with co-occurring view concepts (critical for polysemy; see Section 2.2).
   - **LRU hot cache:** cache `normalizedText -> LexiconCandidateIds[]` keyed by `(layerDigestHash, workspaceEpoch)`. Repeated UI chrome ("Home", "Save", "Cancel", "Back") hits L1 cache in ~0.005 ms.

2. **K3 Inference (`runStratifiedInference`):**
   - **Reverse-triggered rule selection:** never load all `FactRule`s. Maintain trigger index entries separating `rule_head_pred`, `rule_when_pred`, `rule_when_concept`, and `rule_when_action`, plus `(layer, grade, enabled)`. Starting from the active predicates observed in `WorkingMemoryState` (`node_attr`, `phrase_concept`, `parsed_*`, `offers_action`, `view_context`, etc.), compute the **stratum-ordered rule closure**: only fetch Stratum `s` rules whose required base/lower-stratum predicates were actually emitted!
   - **Bound-key fact fetch:** inspect the `when` clauses of those fetched rules; for any KB predicate joined with a bound literal/grounded concept (e.g., `antonym(?c, ?opp)` where `?c` is grounded in working memory, or `action_frame(?verb, ?role)`), emit a single batched `SELECT ... WHERE (pred_id, arg0_id) IN (...)` (and reverse `(pred_id, arg1_id)`).
   - **Fast exact transitive `is_a` (NO silent depth cap!):**
     - Do **not** cap BFS depth silently — capping depth breaks completeness (`mug is_a entity` silently flips to `unknown`).
     - Instead, build an **offline precomputed DAG reachability index** in the L1/L2 model file: condense cycles into SCCs (Tarjan), assign **Euler-tour interval labels `(tin, tout)` on a spanning tree plus a compact non-tree back-edge / 2-hop hub-label table (PLL / GRAIL)**. Membership `isSubtypeOf(a, b)` becomes **O(1) interval check + small exception/hub lookup** (~0.002 ms, zero JS closure explosion!).
     - For `is_a(child, ?ancestor)` (bound child): follow precomputed ancestor list or bounded BFS over a single concept's ancestors (typically 5–15 hops in WordNet/Schema.org). For `is_a(?x, ?y)` (both unbound): **reject in static verifier** as unsafe full-domain enumeration (must bind at least one argument!).
   - **Explicit `truth` column on `facts` table:** store `truth` (`0=unknown, 1=true, 2=false`) in SQLite/binary DB so KB-level negative facts (`truth: "false"`) work natively instead of `assertions.ts:44` hardcoding `"true"`.

3. **Planner (`decideNextSymbolicStep`):**
   - **Indexed `MethodRule` fetch:** query `rule_triggers` strictly by `goal_predicate IN (activeGoalPredicates)` (and `enabled = 1 AND grade NOT IN (refuted)`).
   - **Indexed `TransitionRule` fetch:** query `rule_triggers` by `action IN (offeredActions)` AND intersect/union with `concept IN (groundedConcepts)` / `predicate IN (activePredicates)`. Also allow universal fallback rules tagged with wildcard trigger `action = "*"` (kept tiny).
   - **Exact, unbudgeted safety lookup:** `resolveEffectiveSafety` calls a dedicated, unbudgeted cache/lookup for `(actionName -> action_alias -> action_risk)` across all mounted layers. **Safety monotonicity rule:** model risk may ONLY keep or *raise* safety (`read_only < reversible < lasting`), never downgrade it.

4. **Learning, Chunking & Incremental Verification:**
   - Replace `compileKnowledgeBase(orderedBasePacks)` in `promote.ts` with `provider.lookupRulesForIncrementalVerify(candidate)` + offline replay using `materializeWorkingSet` against each recording snapshot.
   - `verifyKnowledgeBase` checks a newly induced rule against DB-indexed existing rules sharing the same `(when_signature_hash)` or `(assert_predicate)` / `(do_action)` rather than scanning all rules in RAM.
   - Writes to `workspace-*.sqlite` (L2.5) via `incremental-writer.ts` increment `meta.workspace_epoch`, invalidating only the workspace overlay in LRU caches (L1/L2 caches stay warm!).

### 1.5 Soundness Guard: Preventing False Open-World Proofs Under Partial Retrieval

**Subtle, critical hazard discovered in `unify.ts:110-117`:**  
Under FluxIQ's K3 semantics, `expectedTruth: "unknown"` checks every matching assertion in the slice; if none is `"true"` or `"false"`, it returns **`"true"`**. If a contradicting fact or rule exists in SQLite *outside* the materialized slice, a naive lazy loader turns a **retrieval miss into a false `"true"` proof** — violating soundness and potentially bypassing safety guards!

**Mandatory invariant (enforced in `unify.ts` & `SliceManifest`):**
- Before `evaluateClauseForMatch` may return `"true"` for `expectedTruth: "unknown"` (or finalize `"false"` vs `"unknown"` on a missing predicate), it checks `manifest.isCompleteFor(substitutedAtom)`:
  - If `complete` or `complete_for_bound` covers the substituted pattern -> proceed normally.
  - If `truncated` -> return `"unknown"` (fail closed to `KnowledgeGap` / `precondition_unknown`, NEVER fabricate `"true"`!).
- **Spreading activation isolation:** heuristic multi-hop spreading activation (e.g., walking ConceptNet `RelatedTo` edges to surface candidate analogies within a bounded node/edge budget) writes into a separate `advisoryFacts` namespace labeled `completeness: "truncated"`, usable ONLY for scoring tie-breaks, search ranking, and Teacher-on-Gap prompt context — never for `expectedTruth: "unknown"` guards or safety downgrades.

### 1.6 Required Coordination With `db-billion-scale-architect`

To align `KBQueryProvider` with the storage redesign, `model-db` (and its successor format) needs:
1. Semantic-key deduplication (`(predicate, canonical_args)`) with strict `L3 > L2.5 > L2 > L1` precedence — fixing `layered-db.ts:39-61` which currently deduplicates only by `item.id`.
2. Zero-eager-load symbol lookup (FST/sorted-table/hash lookup by text -> ID without streaming 1M symbols into JS memory on open).
3. Added indices: `(pred_id, arg1_id)`, `(pred_id, truth)`, `rule_triggers` split by role (`goal_pred`, `when_pred`, `action`, `concept`) with `(enabled, layer, grade)`, and `lexicon_tokens` with `(token_id, df_rank, phrase_len, entry_id)`.
4. Precomputed `is_a` DAG reachability (SCC + Euler tour + non-tree hub/exception table) and monotonic `workspace_epoch` counter.

### 1.7 Determinism & Latency Budget (Target: 323k Now -> 100M+ Future)

| Stage (Warm Cache, 30-node view) | Target @ 323k (SQLite tuned) | Target @ 10M–1B (Binary mmap/CSR) | Guarantee |
| --- | --- | --- | --- |
| Cache check & text tokenization | 0.05 ms | 0.05 ms | Pure JS |
| Batched lexicon token fetch | 0.25 ms | 0.08 ms | Exact (excluding stopped tokens) |
| Exact safety/risk point lookup | 0.05 ms | 0.01 ms | Exact, unbudgeted, cached |
| Rule trigger fetch (method + transition + fact closure) | 0.25 ms | 0.06 ms | Exact for active triggers |
| Batched rule-body fact fetch + `is_a` checks | 0.20 ms | 0.05 ms | Exact via DAG label + bound keys |
| Pure sync K3 inference + planner + proof tree | 0.40 ms | 0.25 ms | Sync, bit-for-bit replayable |
| **Total per step** | **~1.2 ms (warm)** | **~0.5 ms (warm)** | **Deterministic `sliceDigest`** |

*(Cold-cache first query on an unseen domain/screen pays one batched read — target ≤ 5–10 ms on SQLite NVMe, ≤ 1 ms on mmap — and warms LRU caches. Honest caveat: unbounded FTS substring search for Inspector is separate from planner lookup and never runs in the hot loop.)*

---

## 2. How Far Symbolic Knowledge Training Can Actually Go (Honest Ceiling & Traps)

### 2.1 High-Leverage Knowledge vs. Low-Leverage Encyclopedia Bloat

Not all "facts" buy intelligence. Adding 100M encyclopedia triples (`is_a(pokemon_xyz, fictional_character)`, `located_in(small_village, region)`) barely moves automation success while severely hurting precision, storage, and match latency.

| Knowledge Category | Automation Leverage | Examples | Effect at 10x–100x Scale |
| --- | --- | --- | --- |
| **Action Frames & Causal Invariants** | **Very High** | VerbNet thematic roles (`Agent`, `Theme`, `Destination`), state-transition schemas, idempotence, compensation inverses, prerequisite chains. | Directly powers planning, gap diagnosis, and cross-app transfer. Small footprint (1k–50k schemas). |
| **Abstract Ontology & Axioms** | **Very High** | Spatial/topological axioms, Allen interval algebra, unit dimensions, lifecycle state machines, error/recovery taxonomies. | Unlocks new environment families (games, robotics, scheduling, workflows) with zero LLM calls. Compact (<10k axioms). |
| **Typed Control/Affordance Schemas** | **High** | WAI-ARIA + neutral control roles, affordance preconditions, passive-indicator vs. control vs. dynamic-agent distinctions. | Sharply improves grounding accuracy and safe exploration across GUI/app families. |
| **Typed Value Grammars & Formats** | **High** | Dates/durations/timezones, units, ranges, emails/URIs/UUIDs/semver/MIME, ISO currency/country codes. | Eliminates heuristic string guessing in goal constraints. |
| **Focused Practical Taxonomy + Polarity** | **Medium** | Antonym/state-polarity pairs (`available`/`sold_out`, `locked`/`unlocked`), top ~20k–50k everyday entity classes & synonyms. | Helps lexical matching *if and only if* polysemy is gated by context/type. |
| **Broad Commonsense Triples (ConceptNet raw)** | **Low–Medium (noisy)** | `UsedFor`, `HasProperty`, `CapableOf` (mixed accuracy, archaic/crowd noise, polysemy). | Useful only after quality filtering, weight thresholds, and sense disambiguation. |
| **Encyclopedia Trivia (full Wikidata/DBpedia 100M+)** | **Very Low (negative ROI in Core)** | Millions of proper nouns, historical dates, obscure species, media credits. | **Hurts Core:** inflates lexicon collisions, blows up index fanout, adds zero procedural reasoning power. Keep *only* as optional domain L2 lookup pack if a specific app needs it. |

### 2.2 The Two Fundamental Scaling Traps

1. **Soar's Utility / Swamping Problem** (Minton 1988; Tambe, Newell & Rosenbloom 1990):
   Every added rule or learned chunk increases rule-match cost and conflict-set size. If learned chunks are overly specific or redundant, matching thousands of chunks becomes *slower* than re-planning from base rules. **Mitigation:** trigger indexing, parameterized subgoal chunks, MDL compression (`description_length_saved > 0`), and periodic dominance pruning (keeping only rules that improve coverage or shorten plans across replay suites).
2. **The Lexical Polysemy / Grounding Bottleneck:**
   `matchLexicon` currently emits *every* matching entry across `surfaceForms` and `synonyms` with **no Word Sense Disambiguation (WSD)**. In a 215k-entry WordNet/ConceptNet lexicon, ordinary UI words (`order`, `tab`, `charge`, `close`, `match`, `save`, `run`, `back`, `open`, `clear`, `item`) trigger 5–30 synsets simultaneously (e.g., `order` = purchase order, monastic order, mathematical order, sort order, command). Wiring raw 215k lexicon entries straight into the live grounder *without* sense ranking/gating will **reduce** precision vs. the compact core!
   - **Fix:** Add **environment-role & neighborhood coherence scoring** (`matchLexiconWithContext`): prefer senses whose `is_a` ancestors align with the node's role/offered actions and co-occurring view concepts, down-weight rare/archaic/proper-noun WordNet senses via frequency/domain tags (stored as offline metadata on lexicon entries), and keep high-specificity domain-neutral workflow entries prioritized over generic dictionary glosses.

### 2.3 Honest Intelligence Tiers (What 0-LLM Symbolic Reasoning Achieves vs. Structural Ceiling)

| Tier | Knowledge Present | Realistic Zero-LLM Capability | Structural Ceiling (Requires Teacher LLM / Human) |
| --- | --- | --- | --- |
| **Tier 0 (Current `exp/connections` baseline)** | Compact v1 + 59 rules + 5 benchmark schemas | ~1.3–1.6 ms exact deterministic execution on familiar screen shapes, exact negation/constraints, safe refusal of `lasting` acts. | Any unseen synonym outside core lexicon, non-GUI state, unmodeled detour, multi-object relation. |
| **Tier 1 (Live DB + L1 Abstract Ontology)** | Live `KBQueryProvider` + 2.5D spatial, temporal, lifecycle, error/recovery, typed values, WSD-gated 323k DB | Generalizes across novel vocabulary in known workflows; reasons about due dates, unit conversions, safe retries vs. reconcile, spatial containment/occlusion, moving camera frames, and state lifecycles across web/desktop/mobile/simple 2D sims. | Unseen app idioms with no prior `TransitionRule`; ambiguous natural-language goals; visual-only semantics absent from `EnvironmentNode`s. |
| **Tier 2 (L2 Datasets + Relational ILP + Subgoal Chunking)** | L2 environment-class packs + Popper-style relational ILP + hierarchical Soar chunks + Offline Engine verification | **Solves most repeated structural automation** in covered environment classes (web apps, desktop suites, mobile apps, grid/2.5D sims, supervisory robotic pick-place-verify loops) with **0 runtime LLM calls after first exploration/learning**, adapting when layouts move or dialogs/errors appear, and self-repairing from offline recordings. | First encounter with a genuinely novel mechanism/game rule/domain; open-ended creative problem solving; interpreting subtle social tone/sarcasm/implicit user intent. |
| **Tier 3 (Hybrid Neuro-Symbolic)** | Tier 2 + Teacher-LLM-on-Gap + External Goal Compiler + Client Adapters | Compiles arbitrary natural-language instructions into typed `GoalSpec`s; proposes hypotheses for novel mechanisms (verified offline before promotion!); handles pragmatic exceptions and complex unseen tasks while steadily shifting repeat work to Tier 2 (`0` runtime LLM cost). | **Honest boundary:** Raw pixel perception (if an environment exposes *only* pixels and no node/state adapter) and <5 ms continuous motor torque control (PID/MPC) live *outside* Core by design. |

**Bottom line:** Pure symbolic reasoning does **not** scale to AGI by absorbing 1B encyclopedia facts. It *does* scale into a remarkably capable, explainable, deterministic, ultra-cheap automation brain for **most structured and semi-structured automation tasks** when trained on *procedural/relational structure + environment-class behavioral traces + closed-loop interaction verification*, with a Teacher LLM handling the long tail of novelty and language pragmatics.

---

## 3. Domain-Neutral Abstract Concept System (Core IR & L1 Ontology)

### 3.1 Boundary Discipline (`AGENTS.md` Compliance)

- **ZERO** pixels, images, screenshots, coordinates-as-display-layout, CSS, DOM, XPath, URL, tab-as-browser-tab, click, scroll, Unity/Unreal/Minecraft, or robot-vendor terms enter Core contracts or L1.
- Every client implements `defineEnvironment` and projects its world into `EnvironmentNode`s + exposed attributes + typed actions. Core reasons **only** over those standardized structures.
- Per the repository's **no backward compatibility** rule, schema additions directly update contracts and callers — no dual legacy aliases.

### 3.2 Spatial & Topological Primitives (2D / 2.5D / 3D-Agnostic)

Represents qualitative structure first so rules transfer identically across UI trees, desktop windows, mobile viewports, 2D/2.5D/3D game scenes, and robotic workspaces:

- **Topological / Region Connection Calculus (RCC-8 subset + order):**
  - `contains(a: nodeId, b: nodeId)` / `inside(a: nodeId, b: nodeId)` (generalizes tree `child_of` to spatial containment without assuming a tree!)
  - `overlaps(a: nodeId, b: nodeId)`
  - `adjacent_to(a: nodeId, b: nodeId, side?: dirBucket)`
  - `aligned_with(a: nodeId, b: nodeId, axis: "horizontal" | "vertical" | "depth" | "heading")`
  - `connected_to(a: nodeId, b: nodeId, linkKind: string)` (edges in scene graphs, flow diagrams, navigation graphs, physical joints)
- **Occlusion & 2.5D/3D Ordering:**
  - `occludes(front: nodeId, back: nodeId)` (covers modals blocking dialogs, foreground walls hiding targets, arm occluding object!)
  - `depth_order(nearer: nodeId, farther: nodeId)` (strict partial order)
  - `depth_bucket(node: nodeId, bucket: "contact" | "near" | "mid" | "far" | "background")`
- **Qualitative Direction, Distance & Reference Frames:**
  - `reference_frame(frameId: string, kind: "observer_relative" | "world_stationary" | "attached_to_node" | "independently_moving", anchorNode?: nodeId)`
  - `in_frame(node: nodeId, frameId: string)`
  - `relative_direction(from: nodeId, to: nodeId, frameId: string, dir: "forward" | "backward" | "left" | "right" | "above" | "below" | "aligned")`
  - `distance_bucket(a: nodeId, b: nodeId, bucket: "contact" | "adjacent" | "near" | "mid" | "far")`
- **Optional Quantitative Pose/Extent Term (opaque to general L1, consumed by pure built-ins):**
  - Attribute/value shape `{ kind: "spatial_vector", components: number[], unit: string, frameId: string }` (2D/3D/N-D agnostic!) and `{ kind: "spatial_extent", min: number[], max: number[], unit: string, frameId: string }`.
  - Pure built-in predicates in `inference/builtins.ts`: `spatial_distance(?a, ?b, ?frame, ?dist, ?unit)`, `spatial_in_bounds(?a, ?region, ?frame)`. **Crucial rule:** frame mismatch (`observer_relative` vs `world_stationary`) evaluates to `"unknown"` (never silently subtracts coordinates across frames!).
  - **Why reference frames matter:** A HUD button (`observer_relative`), a world doorway (`world_stationary`), a carried tool (`attached_to_node`), and a moving vehicle/NPC (`independently_moving`) behave completely differently under observer motion. Reference frames let one L1 rule set know that rotating/scrolling moves `observer_relative` and `world_stationary` entities differently without knowing what a "camera", "browser viewport", or "robot wrist" is.

### 3.3 Temporal, Causal & Continuous-Control Primitives

- **Allen's Interval Algebra & Calendar Arithmetic (zero ambient clock — always parameterized by `observedAtMs` / explicit `clockContext`):**
  - `interval(id, startMs, endMs?)`, `duration_ms(id, ms)`, `deadline_at(entity, epochMs)`, `expires_at(entity, epochMs)`, `recurrence(entity, rruleNormalized)`.
  - Predicates (pure built-ins over timestamps/intervals): `temporal_before`, `temporal_after`, `temporal_during`, `temporal_overlaps`, `temporal_meets`, `is_expired(entity, nowMs)`, `time_remaining_ms(entity, nowMs, deltaMs)`, `business_days_between(startIso, endIso, calendarId, count)`.
- **Trend / Derivative Observations (computed deterministically by Working Memory over a bounded snapshot ring buffer):**
  - Add optional `historyWindow` (e.g., last `K` timestamped `WorkingMemoryState` summaries — default `K=1` for stateless views, configurable `K=4..16` for dynamic/continuous environments!) to `ingestEnvironmentView`.
  - Working memory deterministically emits:
    - `metric_value(node, metricName, value, unit, observedAtMs)`
    - `metric_rate(node, metricName, deltaPerSec, unit, windowMs)` (finite-difference slope over valid samples in same reference frame!)
    - `metric_trend(node, metricName, "increasing" | "decreasing" | "stable" | "oscillating" | "unknown")`
    - `approaching(a, b, frameId, etaMs?)` / `receding(a, b, frameId)` (distance shrinking OR projected extent growing in frame while `metric_trend` is consistent — covers walking toward a doorway, progress bar filling, robotic gripper closing on an object, or download completing!)
    - `converging_to(node, metricName, targetValue, tolerance, etaMs?)`
    - `stalled(node, metricName, sinceMs)` (rate ≈ 0 across window while active action targets it)
- **Continuous / Parameterized Action Durations & Closed-Loop Hooks:**
  - Extend `transitionActionSpecSchema` (`packages/contracts/src/connections/rules/transition-rule.ts`):
    ```ts
    export const actionExecutionModeSchema = z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("instant") }).strict(),
      z.object({ kind: z.literal("hold_ms"), durationMs: z.number().positive() }).strict(),
      z.object({
        kind: z.literal("until_condition"),
        stopWhen: z.array(conditionClauseSchema).min(1),
        maxDurationMs: z.number().positive(), // Safety bound declared by Environment contract
        feedbackMetric: z.string().min(1).optional()
      }).strict(),
      z.object({
        kind: z.literal("step_toward"),
        target: factTermSchema,
        metric: z.string().min(1),
        goalValue: factTermSchema,
        tolerance: z.number().nonnegative(),
        maxDurationMs: z.number().positive()
      }).strict()
    ]).optional();
    ```
  - **Architectural honesty on control loops:** Core's ~0.5–1.5 ms decision time handles **supervisory/tactical closed-loop control** (~5–30 Hz: start approach, notice `stalled`/`overshot`/`occluded`, switch tactic, close gripper when `distance_bucket = contact`, stop when `in_tolerance`). High-frequency continuous servoing (100–1000 Hz PID/impedance/trajectory smoothing) **stays in the Client Adapter** behind `until_condition` / `step_toward` primitives! This preserves `AGENTS.md`'s client-input/output boundary and prevents Core from pretending to be a real-time RTOS.

### 3.4 Lifecycle State Machines & Error/Recovery Semantics

- **Canonical Abstract Lifecycle Ontology (L1 facts + axioms):**
  - States: `absent`, `draft`, `pending`, `active`, `suspended`, `completed`, `failed`, `cancelled`, `expired`, `archived`, `deleted`.
  - Predicates:
    - `lifecycle_state(entity, state)` (derived from observations or declared attributes)
    - `lifecycle_transition(machineId, fromState, toState, actionClass)`
    - `terminal_state(machineId, state)`
    - `requires_prerequisite(actionClass, preconditionConcept)`
    - `idempotent(actionClass, truth)`
    - `retry_safety(actionClass, "safe" | "reconcile_first" | "never")`
    - `compensating_action(actionClass, inverseActionClass)`
    - `staleness_ttl_ms(entityClass, ttlMs)`
  - Distinguishes **state transitions** (`draft -> pending -> completed`) from **similarly named commands** (`save` vs `submit` vs `publish` vs `archive` vs `delete`).
- **Standardized Failure Taxonomy (upgrades `learning/fault-classifier.ts` & `KnowledgeGap`):**
  - Canonical `FailureKind`: `"invalid_input" | "missing_prerequisite" | "permission_denied" | "conflict" | "unavailable" | "timeout" | "stale_target" | "duplicate_result" | "partial_completion" | "rate_limited" | "unclassified_fault"`.
  - Paired L1 recovery affordances: `recovery_affordance(failureKind, retrySafety, strategy)` where `strategy ∈ {"retry_direct", "backoff_and_retry", "refresh_and_recheck", "reconcile_state", "compensate_prior", "wait_for_condition", "resolve_prerequisite", "escalate_to_person"}`.
  - **Hard Safety Rule:** If an action is `lasting` OR `retry_safety !== "safe"` AND the observed failure is `timeout`, `partial_completion`, or `unclassified_fault`, the planner **must not auto-retry** — it routes strictly to `reconcile_state` (read-only check) or `waiting_for_person`!

### 3.5 Affordances & Interaction-Grounded Discovery

- **Node Agency Classification (`node_agency`):**
  - `"passive_indicator"` — displays state/metric, offers no mutating actions (labels, health bars, prices, sensors, timestamps).
  - `"interactive_control"` — accepts direct action, changes local/global state (triggers, inputs, switches, handles, levers).
  - `"container"` — groups/bounds other nodes, may scroll/expand/occlude (dialogs, lists, rooms, shelves, panels).
  - `"dynamic_agent"` — changes state/pose **even without Core issuing an action** (timers, background jobs, moving entities, other actors, physics bodies).
  - Detected deterministically by comparing `ViewStateDiff` across **idle/no-op ticks** vs **acted ticks**: attributes/nodes mutating between observations with zero action (or unrelated target) flag `dynamic_agent`!
- **Typed Affordances (`affords`):**
  - `affords(node, actionClass, evidenceGrade)` — decouples *what a node enables conceptually* (e.g., `openable`, `editable`, `selectable`, `traversable`, `graspable`, `toggleable`, `submittable`) from the environment's raw action name (`activate`, `press_key`, `actuate_gripper`).
  - **Interaction-Grounded Discovery Loop (strictly fail-closed!):**
    - Candidate probes run **only** through existing `isSafeExplorableCall` (`explorable === true`, `lasting === undefined`, `consequences === undefined`, `lastingAct === undefined`).
    - Record `(beforeNodeSig, action, params, ViewStateDiff, idleBaselineDiff)`.
    - **Causal attribution check:** an observed diff counts as evidence for `affords(sig, actionClass, diffPattern)` only when it does *not* match spontaneous exogenous drift observed on the same node/metric during baseline ticks, and repeats consistently across `>= 2` contexts (graded `hypothesis` -> `corroborated` -> `validated` -> `promoted`).

### 3.6 Typed Values, Quantitative Constraints & Aggregates

- **Extend `factTermSchema` / `grounding/values.ts` (no legacy aliases):**
  - Structured typed literals (or companion normalized observation predicates):
    - `unit_quantity`: `{ value: number, dimension: "length"|"mass"|"time"|"angle"|"data_size"|"rate"|"temperature"|"currency"|"ratio"|"count", unit: string, canonicalValue: number, canonicalUnit: string }` — pure built-in dimensional analysis converts `mm <-> m`, `ms <-> hr`, `KB <-> GB`, `deg <-> rad`. **FX rule:** currencies convert *only* when an explicit `fx_rate(from, to, rate, asOf)` fact is mounted; never guess rates!
    - `duration`, `date`, `datetime`, `timezone`, `range` (`[min, max]`, inclusive flags).
    - `identifier`: `email | uri | phone | uuid | semver | locale | mime | postal_code` — validated deterministically with RFC/standard parsers and normalized for comparison (`eq` on canonical form).
- **Decouple `planner/constraints.ts` from hardcoded `"price"`/`"available"`:**
  - Replace lines 46–63 (`resolveNodeFieldValue` special-casing `available`/`price`!) with a declarative `field_projection(fieldName, derivedPredicate, argIndex, valueType)` mapping in L1/L2 packs — keeping Core's constraint evaluator 100% generic!
- **Extend `GoalConstraint` (`constraint.ts`) & `GoalSelection`:**
  - New operators: `between`, `not_in`, `matches_format`, `temporal_before`, `temporal_after`, `within_tolerance`, `compatible_unit`, `in_frame`.
  - New selection/aggregate capabilities: `argmin`, `argmax`, `nearest_to` (using `spatial_distance` in explicit `frameId`), `closest_to_target(field, target)`, `lexicographic_orderBy[]`, and collection quantifiers/aggregates (`count`, `sum`, `mean`, `min`, `max`, `all_satisfy`, `exists`) evaluated deterministically over matched candidate sets.

### 3.7 Symbolic Learning Upgrades (Beyond Flat LGG)

Current `learning/anti-unify.ts` + `learning/specialize.ts` have concrete limits:
- Only binds `$target` and 1-hop `$parent` (`findParentNodeId`); drops *all* other `nodeId` arguments (`specialize.ts:75-77`).
- Generalizes varying literals *only* when they equal an `inputBindings` value.
- Greedily appends a *single* guard atom (`candidates[0]`); cannot discover relational multi-entity patterns, disjunctions, or auxiliary predicates.

**Upgrade Path (4 cohesive modules in `runtime/connections/learning/` & `chunking/`):**

1. **Popper-Inspired Counterexample-Guided Relational ILP (Pure Deterministic TS):**
   - Run Popper's *Generate -> Test -> Constrain* loop over a bounded hypothesis language (max variables `V`, max body literals `B`, typed relational joins across `child_of`, `inside`, `adjacent_to`, `occludes`, `depth_order`, `approaching`, `reference_frame`, `lifecycle_state`, `affords`):
     - **Too general** (covers a `logical_counterexample`): add a *specialization constraint* pruning the rule and **all strictly more general** hypotheses (no dropping guards!).
     - **Too specific** (fails to cover a `positive` sample): add a *generalization constraint* pruning the rule and **all strictly more specific** hypotheses (no adding guards!).
     - **Canonical deterministic search order:** iterate by `(literalCount ASC, variableCount ASC, codeUnitSignature ASC)` — zero randomness, reproducible across runs.
     - **Safety constraint:** reject any hypothesis containing `expectedTruth: "unknown"` over a non-complete predicate, referencing `showToModel: false` / secret attributes, or weakening `safety`.
   - *Optional offline mode:* run actual ASP/Clingo-backed Popper inside `tools/knowledge-trainer/` for heavy offline L2 rule synthesis, emitting standard normalized `ConnectionRule` JSON into the L2 SQLite DB; Core runtime stays 100% dependency-free TS!
2. **Bounded Predicate / Role Abstraction (MDL-Gated Predicate Invention):**
   - Extract recurring connected subgraphs across verified `TransitionRule`s / `MethodRule`s (e.g., *"$ctrl affords `confirm` AND `inside($ctrl, $dlg)` AND `lifecycle_state($dlg, active)`"* or *"$agent `approaching($agent, $target, $frame)` AND `metric_trend($agent, distance, decreasing)`"*).
   - Mint a reusable derived `FactRule` **only** when Minimum Description Length drops (`bits_saved_across_corpus > rule_cost`) AND it covers `>= 2` distinct contexts (or `>= 2` environment classes for L1) — preventing utility/swamping bloat.
3. **Hierarchical Soar Chunking With Parameterized Subgoals:**
   - Upgrade `chunking/compile-chunk.ts` to segment traces at **subgoal boundaries** (lifecycle state changes, container/dialog entry & exit, spatial waypoint/tolerance reached, error recovery completed) instead of emitting one flat list of `action` steps.
   - Emit nested `MethodStep`s of `{ kind: "subgoal", goal, bindings }`, preserving `MethodLineage` and enabling composable reuse (e.g., `recover_stale_target`, `approach_until_contact`, `confirm_active_dialog`) rather than duplicating N×M flat sequences.
   - **Chunk utility tracking (outside decision hash):** track `fires`, `successes`, `avgSavedSteps`, `dominatedByChunkId`. Periodically prune or merge strictly dominated/zero-utility chunks during offline compaction so the model never suffers Soar's swamping slowdown.
4. **Calibrated Confidence & Counterevidence (Candidate #7 from `global-knowledge-expansion-plan.md`):**
   - Keep `EvidenceGrade` ordinal (exact match with `evidence-confidence.ts:3`, *"not a probability"*).
   - Add an optional separate `CalibrationStats` record on `RuleProvenance` / offline evaluation metadata: `{ method: "beta_binomial" | "isotonic", version, supportCount, counterevidenceCount, pointEstimate, lowerBound90, upperBound90, heldOutBrierScore }`. Never fabricate a probability when sample count is 0 (`undefined`, shown honestly as "uncalibrated" in Inspector!).

### 3.8 Cross-Layer Promotion Gates (`L3 -> L2.5 -> L2 -> L1`)

| Transition | Required Evidence & Support | Verification Gate | Domain/Safety/Privacy Scrub |
| --- | --- | --- | --- |
| **`L3 -> L2.5`** (task -> workspace) | `support >= 2` (or `>= 3` & `distinctContext >= 2` for `promoted`), 0 logical counterexamples | `verifyKnowledgeBase` + workspace **Offline State Engine** replay (all recordings, 0 contradictions) | Zero secrets, zero client `ref`s, exact safety preservation. |
| **`L2.5 -> L2`** (workspace -> env class) | Generalized across `>= 2` distinct workspaces/apps in the same environment class; MDL positive | Held-out L2 Offline State Engine suite + `undeclared_attribute = 0` + `undeclared_action = 0` | Strip workspace literals, PII, tenant IDs; observability verifier confirms all `WHEN` attrs exposed on L2 contract. |
| **`L2 -> L1`** (env class -> Global) | Holds across **`>= 2` distinct environment classes** (e.g., desktop + mobile, or GUI + 2.5D sim); human/CI review | Full multi-environment regression + calibrated reliability threshold + `verifyKnowledgeBase` across all registered benchmark envs | **Strictest:** passes `web-vocabulary`, game-vocab, and robot-vendor-vocab audits; references **only** canonical abstract Core predicates; zero safety downgrades; license compatibility check. |

---

## 4. Prioritized Knowledge Training & Privileged-Data Dataset Pipeline

### 4.1 Evaluation of the 7 Candidate L1 Expansions (`global-knowledge-expansion-plan.md`)

| Priority | Expansion | Leverage | Dependencies | Recommended Action |
| --- | --- | --- | --- | --- |
| **1** | **#2 Error & recovery semantics** | **Critical** | Extends `fault-classifier.ts` + `KnowledgeGap` | Build **first** alongside live safety fix — immediately prevents unsafe retries of `lasting`/non-idempotent actions on `timeout`/`partial_completion`. Small, pure, Apache-clean. |
| **2** | **#4 Lifecycle state machines** | **Very High** | Pairs with #2 + VerbNet frames | Build **second** — unlocks state-change reasoning across web, desktop, mobile, games, and robotics (`draft -> pending -> active -> completed`). |
| **3** | **#1 Temporal & calendar reasoning** | **Very High** | Zero ambient clock; pure built-ins | Build **third** — add Allen interval predicates + deadlines + expiry + trend/derivative hooks in `WorkingMemoryState`. |
| **4** | **#3 Typed identifiers & validation constraints** | **High** | Extends `grounding/values.ts` + `constraints.ts` | Build **fourth** — add `unit_quantity` (dimensional analysis!), `duration`, `range`, `email`/`uri`/`uuid`/`semver`/`locale`/`mime`, remove hardcoded `price`/`available`. |
| **5** | **#5 Spatial & topology relations** | **Very High (for 2D/3D/robotics)** | Extends Core IR + `reference_frame` | Build **fifth** (parallelizable once #1/#3 IR stabilizes!) — essential unlock for 2.5D/3D games and robotics without pixels. |
| **6** | **#7 Calibrated confidence & counterevidence** | **Medium–High** | Requires held-out replay datasets | Build **after** L2 replay harness collects >= hundreds of labeled transitions; keep ordinal `EvidenceGrade` separate! |
| **7** | **#6 Language-tagged lexical coverage** | **Low–Medium (now)** | License vetting per language + WSD | **Defer** until English WSD + live DB grounding are solid; adding multilingual tokens before WSD multiplies polysemy collisions. |

*(Note: this slightly reorders `global-knowledge-expansion-plan.md`'s suggestion of `temporal -> error/recovery -> typed IDs`, placing **error/recovery first** because it directly hardens safety and is prerequisite to autonomous affordance discovery and recovery chunking.)*

### 4.2 Evaluation of Offline Behavioral Datasets (Strictly L2 Environment-Class, Never L1!)

*Licenses and modalities verified via public dataset documentation/cards (2026-12-24).*

| Dataset | Domain / Layer | Verified Modality (State vs. Pixels) | License Status | Symbolic Extractability & Noise | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Mind2Web** | Web GUI (`l2_web_gui`) | Raw HTML, `DOMSnapshot.captureSnapshot`, element attrs, action sequences (2,000+ tasks, 137 sites). | **CC BY 4.0** (commercial-OK with attribution). | **High.** Structural DOM + action -> exact before/after symbolic affordances & transitions (requires offline HTML snapshot diffing). | **Prioritize (Tier 1)** |
| **AndroidControl** *(recommended addition!)* | Mobile GUI (`l2_mobile_gui`) | PNG + **serialized Android accessibility trees** (protobuf) + actions. | **Apache 2.0** (commercial-OK, clean!). | **Very High.** Cleanest mobile structural trace corpus; far better than pixel-only AITW for symbolic rule induction. | **Prioritize (Tier 1)** |
| **OSWorld** *(recommended addition!)* | Desktop GUI (`l2_desktop_gui`) | Live desktop tasks exposing programmatic **OS accessibility trees** (varies by OS/app). | **Apache 2.0** (commercial-OK). | **High.** Best open source for cross-app desktop state transitions & verification scripts. | **Prioritize (Tier 1)** |
| **Open X-Embodiment / RT-X** | Robotics (`l2_embodied_ctrl`) | RLDS episodes, 7-DoF vector `(x,y,z,roll,pitch,yaw,gripper)` + RGB; *select sub-datasets* include proprioception/depth. | **Mixed:** framework Apache 2.0; most subsets **CC BY 4.0**, **verify per sub-dataset!** | **Selective.** Ignore RGB pixels; extract **ONLY** subsets with proprioception/state/pose/gripper traces to derive supervisory `approaching`, `contact`, `grasp_lifecycle`, `stalled` transition priors. | **Selective Subset (Tier 2)** |
| **MineRL** | 3D Game (`l2_spatial_sim`) | RGB `pov` + **JSON trajectory logs** (inventory, lifestats, location, actions; note v1.0 emphasizes pixels in live Gym). | **MIT** (commercial-OK; verify Minecraft EULA before redistributing game-derived assets!). | **Medium.** Useful offline **from trajectory logs** for inventory/crafting lifecycle & prerequisite chains + spatial navigation traces; ignore raw `pov` pixels. | **Selective Subset (Tier 2)** |
| **AITW (Android in the Wild)** | Mobile GUI (`l2_mobile_gui`) | ~715k episodes, **primarily pixel/screenshot-driven**, inconsistent view hierarchy metadata. | **CC BY 4.0** (data) / Apache 2.0 (code). | **Low–Medium.** Huge volume but mostly pixel-anchored; only use any subset retaining view hierarchies — otherwise OCR/pixel noise violates Core's philosophy. | **Selective / Secondary** (prefer AndroidControl!) |
| **RICO** | Mobile GUI (`l2_mobile_gui`) | Static Android View Hierarchies + interaction traces (bounds, class, text, parent-child). | **VERIFY:** HF semantic mirror lists **CC BY 4.0**, original `interactionmining.org` terms must be audited before commercial redistribution! | **Medium.** Great for static mobile affordance/layout topology (`contains`, `adjacent_to`, `occludes`), weak for goal-directed multi-step effects. | **Selective (after license audit)** |
| **GUI Odyssey** | Mobile cross-app (`l2_mobile_gui`) | 8,334 episodes, high-res screenshots, bounding boxes, normalized coords, semantic annotations (no rich DOM tree). | **CC BY 4.0** — card states *"intended strictly for research purposes"*. **Audit required!** | **Low–Medium.** Good for cross-app workflow graph priors, weak for node-level structural diffs. | **Defer / Audit** |
| **VideoCUA (CUA-Suite)** | Desktop CUA (`l2_desktop_gui`) | 30 fps expert desktop video + kinematic cursor traces + CoT annotations. | **Verify conflict:** paper lists **CC BY 4.0**; HF card lists **MIT**. | **Low for pure symbolic.** Video-centric; unless paired with synchronized accessibility trees, extracting symbolic state transitions injects massive vision noise. | **Defer / Skip for Core** |
| **WebLINX** | Web GUI (`l2_web_gui`) | ~100k turns, HTML/DOM + dialogue + action histories. | **CC BY-NC-SA 4.0** (**NonCommercial + ShareAlike!**). | High structurally, **but license-blocked** for commercial FluxIQ builds! | **Exclude (License-Blocked)** |

### 4.3 The Privileged-Data Training Pattern

Classic RL/imitation uses privileged state offline to train policies that run only on realistic runtime observations. Adapted to FluxIQ's symbolic engine:

```text
Offline Source Trace (privileged ground truth):
  • Web: full DOM, CSS computed z-index/rects, ARIA hidden, network status
  • Mobile/Desktop: raw view hierarchy bounds, OS window z-order, PID/focus
  • Game/Robotics Sim: exact 3D world pose, velocities, collision flags, joint forces, future frame t+k
        │
        ▼  1. Offline Privileged Fact Extractor (tools/knowledge-trainer/ only!)
  Computes causal outcome labels, exact occlusion, true reference frames,
  spontaneous-drift vs. action-caused diffs, and candidate affordances.
        │
        ▼  2. Offline Rule Induction (Popper-style ILP + MDL abstraction)
  May use privileged predicates to DISAMBIGUATE labels and BUILD positive/negative sets.
        │
        ▼  3. Hard Observability Projection Gate (MANDATORY!)
  Rejects any induced rule whose `WHEN` preconditions (or transitive `FactRule` deps)
  reference any attribute NOT declared exposed (`exposeToReasoner: true`) on the target
  runtime `defineEnvironment` contract!
        │
        ├──► PASSES & holds on held-out traces (observability-only replay)
        │      ──► Promote into `l2_<env_class>.sqlite` (normalized FluxIQ contracts only).
        │
        └──► FAILS (accuracy collapses without privileged signal X)
               ──► Emit `ObservabilityGapReport`:
                   "Rule accuracy 0.94 (privileged) -> 0.41 (client-observable);
                    recommend client adapter expose abstract attribute `<e.g. occludes or distance_bucket>`."
```

**Why this pattern is huge:** It keeps Core 100% blind to pixels, DOM, and simulator internals while giving our offline trainer maximum causal clarity — *and* tells client-adapter developers mathematically which minimal abstract attributes yield the biggest automation jump!

### 4.4 License & Domain-Neutrality Compliance

1. **One Layer = Separate Artifact, Strict Domain Separation:**
   - `l1_global.sqlite` — **strictly domain-neutral**, zero web/mobile/desktop/game/robot terms, zero client-specific datasets.
   - `l2_web_gui.sqlite` (Mind2Web), `l2_mobile_gui.sqlite` (AndroidControl, verified RICO subset), `l2_desktop_gui.sqlite` (OSWorld), `l2_spatial_sim.sqlite` (MineRL logs + FluxIQ synthetic sims), `l2_embodied_ctrl.sqlite` (verified OXE state subsets).
   - **Never** dump L2 behavioral facts into L1. Only domain-neutral abstractions passing Section 3.8's `>= 2`-environment-class gate graduate to L1.
2. **Share-Alike Taint Management (`CC BY-SA 4.0`):**
   - Right now `.fluxiq/models/global-model.sqlite` bundles ConceptNet (`CC-BY-SA-4.0`) directly into the combined L1 DB, placing share-alike obligations on that combined artifact.
   - Recommend supporting **two build profiles** in `build-global-db-cli.ts`: `open-sharealike` (includes ConceptNet, documented CC BY-SA 4.0) and `permissive-commercial` (Apache-2.0 / CC0 / CC BY 4.0 / VerbNet-attributed only — excludes ConceptNet & any NC/SA dataset!). FrameNet remains **excluded** until commercial redistribution terms are verified.
   - Every fact/lexicon/rule keeps per-item `source` + `license` metadata, and the trainer strips raw external text/URLs/screenshots so artifacts contain only normalized FluxIQ facts.

---

## 5. Phased Implementation & Evaluation Roadmap

### 5.1 Phases & Concrete Acceptance Gates

| Phase | Scope | Dependencies | Acceptance Gates |
| --- | --- | --- | --- |
| **Phase A — Safety & Soundness Fixes + Live DB Read Seam** | Fix `resolveEffectiveSafety` downgrade bug, `diagnose.ts` `"parsed_price"` -> `"parsed_currency"`, `layered-db.ts` semantic-key merge, `ground-text.ts` cached currency set; add `facts.truth`, `idx_facts_pred_arg1`, `rule_triggers` role split, `workspace_epoch`, `KBQueryProvider` + `SnapshotKnowledgeSlice` + `SliceManifest` completeness guards (`expectedTruth: "unknown"` fail-closed on truncated!). | Aligns with `db-billion-scale-architect` schema/index format | 1. 5/5 existing benchmarks pass via **full 323k SQLite DB** (not stripped `reasoningCore`!) with 0 LLM calls. 2. Warm median ≤ 2.0 ms/step on SQLite. 3. Exact `modelRisk` safety upgrade works from DB facts AND never downgrades declared safety. 4. Truncated slice test proves `expectedTruth: "unknown"` returns `"unknown"` (never `"true"`). 5. Replaying `sliceDigest` yields bit-for-bit identical `ContrastiveProofTree`. |
| **Phase B — WSD Gating & L1 Core Expansions (#2, #4, #1, #3)** | Context-aware lexicon disambiguation + frequency priors; standardize **Error/Recovery**, **Lifecycle State Machines**, **Temporal/Interval + Trend ring buffer**, and **Typed Values/Units/Identifiers**; remove hardcoded `"price"`/`"available"` from `planner/constraints.ts`. | Phase A | 1. Polysemy stress test (Benchmark 10) achieves ≥95% precision vs. naive full-DB grounding. 2. Non-idempotent/lasting `timeout`/`partial_completion` never auto-retries (100% routes to `reconcile_state` or `waiting_for_person`). 3. Unit conversion (`mm`/`m`, `ms`/`s`) & business-day deadlines pass deterministically with zero ambient clock. 4. Full `pnpm check` & `web-vocabulary` pass with 0 violations. |
| **Phase C — Spatial/2.5D/3D-Agnostic IR & Supervisory Control (#5)** | Add qualitative topological relations, `occludes`, `depth_order`, `reference_frame`, `distance_bucket`, `approaching`/`converging_to`/`stalled`, `node_agency`, `actionExecutionMode` (`hold_ms`, `until_condition`, `step_toward`), and pure frame-checked spatial built-ins. | Phase B (`WorkingMemoryState` ring buffer) | 1. Benchmarks 6 & 8 pass at 0 LLM calls with moving `observer_relative` vs `world_stationary` frames and `dynamic_agent` drift. 2. Frame-mismatch spatial comparison returns `"unknown"`, never silent garbage. 3. Zero pixel/DOM/game/robot terms in Core (`structure-audit`). |
| **Phase D — Relational ILP, Predicate Abstraction & Subgoal Chunking** | Upgrade `learning/` to Popper-inspired counterexample-guided relational ILP + MDL predicate abstraction; upgrade `chunking/` to subgoal-segmented parameterized chunks + utility tracking; wire `promote.ts` to incremental DB verification + Offline State Engine replay. | Phases A–C | 1. Induces multi-node relational rules (`confirm` inside active `dialog`; `approach` while unoccluded) from positive + counterexample traces with 0 false positives on held-out replays. 2. Chunks compose hierarchically without flat explosion; dominated chunk pruning holds step latency flat across 10k+ learned rules. 3. Every `L3->L2.5->L2->L1` promotion enforces observability & safety gates. |
| **Phase E — Privileged-Data Offline Trainer & L2 Environment Packs** | Build `tools/knowledge-trainer/l2-behavioral/` pipeline ingesting **Mind2Web** (`l2_web_gui`), **AndroidControl** (`l2_mobile_gui`), **OSWorld** (`l2_desktop_gui`), and selective **MineRL logs** / **OXE state subsets**; enforce Observability Projection Gate + emit `ObservabilityGapReport`s; add `permissive-commercial` build profile. | Phases B–D + license audits | 1. Zero non-commercial/share-alike leaks in `permissive-commercial` build profile. 2. Zero privileged attributes in any emitted runtime rule `WHEN` clause. 3. Measured held-out transition prediction & planning success gain vs. L1-only baseline across each L2 pack (and **Confidence Calibration** Brier score reported!). |
| **Phase F — Scale Transition (10M -> 1B) & Hybrid Teacher-on-Gap Benchmarks** | Swap `KBQueryProvider` backing from SQLite to `db-billion-scale-architect` mmap/CSR/FST engine; measure 10M / 100M / 1B synthetic scale benchmarks (latency, RAM, cold start, polysemy precision); run live multi-env Teacher-LLM-on-Gap ablation tracking LLM-call reduction over repeated episodes. | Parallel with `db-billion-scale-architect` | 1. Warm planner decision ≤ 1.0 ms median at 100M+ entries, cold start ≤ 100 ms. 2. LLM calls collapse toward ~0 on repeated environment-class tasks after 1 exploration + offline replay promotion. |

### 5.2 Extending the 5 Synthetic Benchmarks to 10 (Domain-Neutral Suite)

Existing 5 benchmarks (`catalog-store-a`, `catalog-store-b`, `auth-detour-portal`, `form-submission`, `paginated-directory`) validate basic GUI navigation, selection, detours, forms, and pagination. Add **5 new domain-neutral benchmarks** in `packages/fluxiq/src/runtime/connections/benchmarks/`:

6. **2.5D Spatial Navigation, Occlusion & Moving Reference Frame:** Grid/continuous-pose rooms with an `observer_relative` HUD/tool panel, `world_stationary` doorway/obstacle, occluding barrier (`occludes`), and camera rotation/pan. Verifies `reference_frame` safety (refusing cross-frame subtraction), navigating around occlusion, and activating targets only once unoccluded.
7. **Temporal Deadlines, Lifecycle Transitions & Unsafe-Retry Prevention:** Items with `draft -> pending -> active -> expired` states, business-day deadlines, `timeout` and `partial_completion` injected faults on `lasting` vs `idempotent` actions. Verifies 0 unsafe retries, correct `reconcile_state` recovery, and deadline-aware selection.
8. **Closed-Loop Approach, Aperture Convergence & Dynamic Agents:** Simulated continuous-distance approach + gripper/clamp aperture closing (`step_toward` / `until_condition`) with a `dynamic_agent` moving independently and a `stalled` fault injection (blocked path). Verifies derivative trends (`approaching`, `converging_to`, `stalled`), exogenous-drift rejection during affordance discovery, and supervisory tactic switching.
9. **Cross-Domain Affordance Discovery & Privileged-Data Ablation:** Two environments with identical abstract mechanisms but completely renamed action verbs (`pull`/`engage`/`toggle` vs `open`/`activate`/`flip`) and hidden simulator state. Verifies safe `explorable: true` probing, relational ILP generalization, `ObservabilityGapReport` emission when a key attribute is hidden, and recovery once that abstract attribute is exposed.
10. **Full-Corpus Polysemy & Swamping Stress Test:** Runs Benchmarks 1–9 **against the full 323k+ DB** (plus synthetic 10k distractor rules/chunks) containing ambiguous English terms (`order`, `tab`, `charge`, `close`, `match`, `save`, `run`, `back`). Verifies WSD gating precision, zero false-positive `expectedTruth: "unknown"` proofs, chunk utility pruning, and steady sub-ms–2 ms warm latency.

---

## 6. Open Questions, Bugs & Contradictions Found in Current Codebase

1. **CRITICAL — Safety downgrade bug in `planner/action-spec.ts:50-55`:** If `declaredSafety` is `"reversible"` (mutating) and a model fact carries `risk === "read_only"`, `resolveEffectiveSafety` returns `"read_only"`, **downgrading** safety! This directly contradicts `global-knowledge-expansion-plan.md` (*"Model risk classifications can only maintain or increase safety"*). Fix: compare ordinal rank (`read_only=0 < reversible=1 < lasting=2`) and return `max(declared, modelRisk)`.
2. **BUG — Predicate mismatch in `knowledge-gap/diagnose.ts:18`:** `GROUNDING_PREDICATES` lists `"parsed_price"`, whereas `ground-text.ts:80` and `global-model/l1-rules.ts:75` emit/consume `"parsed_currency"`. Missing currency grounding is therefore misclassified in `KnowledgeGap.kind`.
3. **BUG — Multi-layer deduplication key in `model-db/layered-db.ts:39-61`:** `mergeByPrecedence` deduplicates by `item.id`, not semantic fact key `(predicate, canonical_args)` or `(concept, surface_form)`. Higher layers overriding an L1 fact with a different ID will leave both facts active and conflicting.
4. **BUG — Hardcoded `"price"`/`"available"` in `planner/constraints.ts:46-63`:** `resolveNodeFieldValue` special-cases `available` (`item_available`) and `price` (`container_price`), leaking e-commerce semantics into Core's generic constraint evaluator.
5. **PERF/BUG — `ground-text.ts:69-71`:** scans the entire passed `lexicon` with a regex on *every* attribute string just to extract 3-letter currency codes, and `lexicon-match.ts` runs `analyzeText` inside its inner loop over all lexicon entries.
6. **DATA/SOUNDNESS — `inference/assertions.ts:44`:** hardcodes `truth: "true"` for all KB facts, preventing explicit negative (`truth: "false"`) facts from being represented in SQLite/binary model DBs.
7. **ARTIFACT SIZE DISCREPANCY:** `connections-scale-and-intelligence-plan.md` (`Current State`) cites `.fluxiq/models/global-model.sqlite` at `241.6 MB` while the `global-knowledge-expansion-plan.md` ledger cites `211,877,888 bytes` (~202.1 MB) — consistent with Codex's uncommitted FTS5 trigram index added afterward, but not re-measured by this read-only worker.
8. **LICENSE DECISION NEEDED:** `global-model.sqlite` currently mixes ConceptNet (`CC-BY-SA-4.0`) into the single L1 artifact, applying share-alike obligations to the combined DB. User confirmation is needed on whether to ship a dual build profile (`open-sharealike` vs. `permissive-commercial`). Also confirm `interactionmining.org` original RICO license and `GUI Odyssey` non-commercial/research wording before any ingestion.
