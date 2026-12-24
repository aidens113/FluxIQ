# Symbolic Connections Engine (Experimental)

Status: Active
Status detail: Phases 0–6 plus \$0.00 trained Global Model v1 (`FLUXIQ_GLOBAL_MODEL_V1`, 571 facts / 123 lexicon entries / 25 L1 rules) and 3D Interactive Web Debug Viewer with Plain-English Predicate Glossary complete and verified on `exp/connections` (`dev`/`main` untouched pending human sign-off).
Created: 2026-12-23
Last updated: 2026-12-23
Owner: Senior supervisor agent
Scope: Experimental explainable symbolic reasoning, layered Global + Client knowledge models, knowledge-gap acquisition, rule induction, chunking, and teacher-LLM-assisted training/gap-resolution inside FluxIQ Core (`exp/connections`), strictly isolated from `dev`/`main` until explicit human sign-off.
Paired document: none
Related: [AGENTS.md](../../AGENTS.md), [environments.md](../architecture/environments.md), [fluxnode-only-plan.md](./fluxnode-only-plan.md), [environment-definition-plan.md](./environment-definition-plan.md)

---

## Current State

**Final architecture locked on `exp/connections`; ready for Phase 0.**

- **Git isolation:** Cloned from `https://github.com/aidens113/FluxIQ` into `d:\FluxIQ_Connections_Experimental`. Local `dev` tracks `origin/dev` (`3116b3266`). Branch `exp/connections` is off `dev` (`3116b3266`) with `git config merit.auto false`. Per user request (2026-12-23), `exp/connections` is pushed periodically to `origin/exp/connections` after validated phases, while `dev` and `main` remain strictly untouched until explicit human sign-off.
- **Approved design decisions (2026-12-23):**
  1. **Layered Symbolic Model (domain-neutral Core):** Compact, pre-trained, domain-neutral **FluxIQ Global Model** (`@fluxiq/global-model`) + client-dependent pluggable **Environment-Class Packs** (e.g., general websites, Android, desktop) registered via `defineEnvironment` and fine-tunable per client through `@fluxiq/sdk` + persistent **Workspace L2.5** learned layer + ephemeral **Task L3** working memory.
  2. **License-clean grounding & Fact/Rule/Observation split:** Strict 3-way separation of timeless **Facts/Taxonomy** (curated Schema.org Apache 2.0 + pruned Open English WordNet CC BY 4.0 — no raw ConceptNet CC-BY-SA or giant Wikidata dumps), deterministic **Rules**, and transient **Observations** (produced via a fast deterministic UI-text, negation/polarity, verb+object, and typed value/unit Grounder).
  3. **3 constrained rule kinds + multi-dimensional transparent scoring:** `FactRule` (stratified acyclic layers), `TransitionRule` (STRIPS `WHEN / DO / EXPECT`, learned via typed LGG anti-unification), and `MethodRule` (HTN/Soar-style chunks). Discrete evidence grades combined with explicit, inspectable numeric dimensions (`supportCount`, `distinctContextCount`, `specificity`, `recency`, `linguisticMatch`, `logicalCounterexampleCount`) via a deterministic formula printed in every decision trace.
  4. **Contrastive Proof Trees & Static Knowledge Verifier:** Every decision emits a snapshot-replayable proof tree showing both *why the winner fired* and *why runner-ups did not*; the Static Verifier rejects invalid refs, cycles, conflicts, shadowed dead rules, and safety/secret violations before load or promotion.
  5. **Symbolic-First + Teacher-LLM-on-Gap + Cached Goal Translation:** Zero LLM imports inside `runtime/connections/` (enforced mechanically by `connections-zero-llm` audit rule). At the FluxNode orchestrator boundary: one-time cached NL `goal` -> `GoalSpec` compilation (skipped when native `goalSpec` is supplied), symbolic execution at CPU speed (\$0.00), and optional Teacher-LLM escalation *only* on `KnowledgeGap`s — compiling new deterministic rules validated in Core's Offline State Engine so cost drops exponentially over time.
  6. **All battle-tested FluxIQ runtime safeguards preserved unchanged:** FluxNode-only entry, `defineEnvironment`, `repeatPolicy`, `actTargets` anti-double-act, intent-driven lasting-act permissions, lost-answer reconciliation, secrets stripping, Flow recordings, Offline State Engine, `@fluxiq/ui-components`, and `runtime/next-action-prediction` (kept intact on the `reasoner: "llm"` path for A/B benchmarking).
  7. **Attribute visibility:** Symbolic rules read all declared non-secret attributes by default (`exposeToReasoner?: false` opt-out); `ref` and `secret` values remain strictly stripped.
  8. **Web-Based Symbolic Model Debug Viewer:** Interactive web explorer in `apps/web/src/features/connections-inspector/` backed by read-only Core inspector APIs: multi-dimensional graph canvas (slice/color/size/filter across X dimensions: layer, evidence grade, supportCount, distinctContextCount, specificity, recency, counterexamples, priority score), clickable **individual Fact / Concept / Lexicon / Rule / Chunk detail pages** showing incoming/outgoing connections and full provenance, plus a step-by-step **Contrastive Proof Tree** replay drawer.
- **Done:**
  - Codebase audit, two rounds of consultant critique/pushback, and locked final plan (including Web-Based Symbolic Model Debug Viewer).
  - **Phase 0 complete (2026-12-23):**
    - `@fluxiq/contracts/connections` browser-safe symbolic IR (`truth`, `facts`, `observations`, `lexicon`, `scoring`, `rules`, `goals`, `packs` + SHA-256 digest, `proof`, `gaps`, `inspector`) + 24 tests.
    - `reasoner` (`"llm" | "symbolic"`, default `"llm"`) and `teacherOnGap` (`"auto" | "off"`, default `"auto"`) settings wired into the 7-layer settings registry and `fluxNodeOptionsSchema`.
    - `exposeToReasoner?: boolean` (default `true`) on `EnvironmentNodeAttributeDeclaration` and fail-closed `explorable?: boolean` (refused if `lasting` is set) on `EnvironmentAction`.
    - Mechanical `connections-zero-llm` reach boundary + browser bundle check in `scripts/structure-audit/config.mjs`.
    - 5 diverse domain-neutral synthetic benchmark environments + deterministic simulator in `packages/fluxiq/src/runtime/connections/benchmarks/` (7/7 tests).
  - **Phase 1 complete (2026-12-23):**
    - Deterministic UI-text/negation/value grounder (`runtime/connections/grounding/`: lemmatization, polarity flipping, lexicon phrase matching, currency/rating/percent/count/date extractors) + seed domain-neutral Global Model v0 (`runtime/connections/global-model/`: curated Schema.org taxonomy, core UI/action lexicon, stratified L1 rules, canonical SHA-256 digest; kept as a module inside `runtime/connections/global-model/` during experimental iteration before Phase 6 package extraction).
    - Reasoner-safe `working-memory/` (`EnvironmentView` ingestion with `ref`/`secret` stripping, `exposeToReasoner` filtering, `ViewStateDiff`, deterministic `stateSignature`) + `knowledge-base/` (layered KB compiler, transitive `is_a` taxonomy, Static Knowledge Verifier catching undeclared attrs/actions, `FactRule` cycles/invalid strata, transition conflicts, shadowed rules, and secret/lasting safety violations, plus `InspectorGraphSnapshot`/`InspectorItemDetail` projector).
    - Stratified K3 `inference/` + transparent 8-dimension `planner/` (HTN/STRIPS goal resolver with `constraints`/`select`, cycle detection, safety gates, Contrastive Proof Trees, `KnowledgeGap` emitter) solving ALL 5 synthetic environments with 1 shared L2 pack + `FLUXIQ_GLOBAL_MODEL_V0` at 0 LLM calls, <10 ms median latency, and bit-for-bit identical snapshot replay (61/61 tests).
  - **Phase 2 complete (2026-12-23):**
    - `goal-compiler/` (SHA-256 cached pre-runtime `GoalSpec` compiler supporting native `goalSpec`, deterministic grammar, and injected external translator port) + optional `goalSpec` on `fluxNodeSpecSchema` and `fluxNodeSpecIdentity`.
    - `flow-compiler/` (compiles verified symbolic traces into declarative `AutomationStudioFlowDefinition` stripping raw refs/secrets, offline recording verification, and native-speed 0-decision replay).
    - `adapter/` (`runSymbolicFluxNode` enforcing replay-first, `repeatPolicy` anti-repeat guard, fail-closed `lasting`/`actTargets` permission gate, trace recording capture, and mandatory `offlineEngine: true` failure gate).
    - **Web-Based Symbolic Model Debug Viewer:** read-only `fluxiq/connections/inspector` service (`inspector-api/`), Next.js API routes (`/api/connections/{graph,items/[itemId],proofs}`), and interactive panel UI (`apps/web/src/features/connections-inspector/`, `/connections`, `/connections/[itemId]`) with Web Graph & 2D Multi-Dimensional axis projection across X dimensions, clickable individual Fact/Concept/Lexicon/Rule/Chunk detail pages, and Contrastive Proof Tree panel.
  - **Phase 3 complete (2026-12-23):**
    - `knowledge-gap/` (open-world gap diagnosis, offline-recording lookup first, fail-closed `explorable: true` non-lasting safe prober, ref/secret-free injected Teacher-LLM-on-Gap bridge, and clean `waiting_for_person` fallback when `teacherOnGap: "off"` — 7/7 tests).
  - **Phase 4 complete (2026-12-23):**
    - `learning/` (strict separation of transport faults vs. logical counterexamples, typed LGG anti-unification over 3+ positive samples, counterexample-driven `WHEN`-guard specialization, Static Verifier + Offline Engine held-out recording promotion gate — 8/8 tests) + `framework/persistence/automation/connections/` (L2.5 SQLite workspace store with `// @fluxiq-test-group real-sql` tests — 2/2 tests).
  - **Phase 5 complete (2026-12-23):**
    - `chunking/` (Soar-style trace-to-`MethodRule` chunk compiler, input generalization, full recursive derivation expansion with cycle protection, proving Store A -> unseen Store B transfer at 17 vs. 42 evaluations and 0 LLM calls — 4/4 tests).
  - **Phase 6 complete (2026-12-23):**
    - `@fluxiq/sdk` browser-safe Client Knowledge Pack & Teacher-LLM Fine-Tuning API (`packages/sdk/src/knowledge/`: `defineKnowledgePack`, `diffKnowledgePacks`, `fineTuneKnowledgePack`, exported from `.` and `./client` — 11/11 tests + 2/2 browser bundle tests + full `@fluxiq/sdk` parity tests).
    - External offline knowledge trainer & reproducible A/B benchmark suite (`tools/knowledge-trainer/`, strictly outside `packages/`): curated Apache-2.0 Schema.org / CC-BY-4.0 OEWN source packs, Static-Verifier-gated `runOfflineKnowledgeTrainer`, and `runSymbolicAbBenchmark` / `cli.ts` proving 5/5 environments PASS at 0.845 ms median decision latency, 0 LLM calls, 100% proof coverage, -57.1% rule evaluations on Store A -> unseen Store B chunk transfer (18 vs. 42), 0-decision compiled Flow replay, and 1 -> 0 -> 0 Teacher-on-Gap cost decay.
  - **Zero-LLM Global Model v1 & 3D Web Debug Viewer Upgrade (2026-12-23):**
    - Deterministic \$0.00 dataset assembly pipeline (`tools/knowledge-trainer/dataset-assembly/`, `assemble-cli.ts`) fetching official **Schema.org JSON-LD** (Apache 2.0) + **Open English WordNet YAML** (CC BY 4.0) with strict domain-neutral filtering -> compiled `FLUXIQ_GLOBAL_MODEL_V1` (`trained-v1.json`, 333.9 KB, **571 facts**, **123 lexicon entries**, **25 L1 rules**, SHA-256 `d61b60178621...`, Static Verifier `ok: true` with 0 errors, 5/5 synthetic environments + unseen WordNet synonym tests PASS at 0.99–1.34 ms median latency, 0 LLM calls).
    - Upgraded `/connections` Web Debug Viewer (`apps/web/src/features/connections-inspector/`) to a zero-dependency **interactive 3D perspective graph** (`3D Constellation` + `3D Dimension Cube` + `2D Dimension Projection`, distinct node shapes, crisp readable floating labels, click-any-node & click-any-edge `DiscoveryDrawer` with 1-hop/2-hop neighborhood focus) + **Plain-English Predicate Translator & collapsible Syntax & Predicate Guide**, now wired directly to `FLUXIQ_GLOBAL_MODEL_V1`.
  - **Full-scale Global Model v2 database (2026-12-23):** `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` builds `.fluxiq/models/global-model.sqlite` (gitignored, 68.8 MB) from Open English WordNet 2026, Schema.org, units and UI/L1 rules: 101,365 facts, 80,843 lexicon entries, 59 rules, Static Verifier ok, sub-millisecond indexed lookups. `/connections` serves landmarks, neighborhoods, search and item pages from it when present. The planner does not yet query it live (next step).
- **Not done:** Downstream official web-extension L2 general-website pack validation (owned by the downstream repository), wiring the planner to query the model database live, and human merge sign-off before anything touches `dev`/`main`.
- **Relationship confidence (2026-12-24):** Inspector graph edges now expose an optional generic `confidence` field, separate from lexical `weight`. Both the in-memory and full SQLite graph projectors attach a shared deterministic evidence-grade score (observed 1.0, corroborated 0.9, validated 0.8, promoted 0.7, hypothesis 0.5, linguistic hypothesis 0.4, needs refinement 0.2, refuted 0.0); the inspector labels this as an ordinal heuristic, not a calibrated probability. Scores appear on highlighted graph edges and in incoming/outgoing detail lists; edges without an evidence-grade source remain explicitly unscored.
- **Next step:** Present complete Phase 0–6 summary, Web Debug Viewer instructions (`/connections`), and A/B benchmark report to user for interactive testing and explicit merge decision.
- **Blockers:** None.

---

## Non-Negotiable Invariants (Mechanically Enforced)

1. **Zero black-box execution inside the symbolic core (`connections-zero-llm` audit rule):** `packages/contracts/src/connections/`, `packages/fluxiq/src/runtime/connections/`, and `@fluxiq/global-model` have zero static or dynamic imports of `runtime/llm`, `runtime/models`, or any LLM SDK.
2. **Domain-neutral Core (`web-vocabulary` audit rule):** Zero web/DOM/browser/selector vocabulary in Core's connections contracts, Global Model, engine, or tests. General-website knowledge ships as an official client/downstream `KnowledgePack`.
3. **FluxNode-only entry (`engine-entry` audit rule):** Symbolic runs enter exclusively through FluxNode runs (`service/fluxnode/`), preserving scope, secrets, `repeatPolicy`, `actTargets`, intent-driven permissions, and layered settings.
4. **Offline engine always engaged:** Every exploration or repair run records `EnvironmentView` + action transitions and validates compiled Flows and candidate induced rules through Core's existing Offline State Engine unless explicitly turned off by setting.
5. **Advisory linguistics, verified execution:** Linguistic/taxonomy inferences carry grade `linguistic_hypothesis` and can propose/rank candidates, never bypass capability checks, lasting-act permission gates, or post-action `StateDiff` verification.
6. **Bit-for-bit reproducible decisions:** Given identical `(WorkingMemorySnapshot, ModelVersion, GoalStack, History)`, the symbolic engine returns the exact same `(Decision, ContrastiveProofTree)` every time.

---

## Unified Layered Symbolic Model (`FluxIQKnowledgeModel`)

Every layer shares the **exact same Knowledge IR, Static Verifier, and Multi-Dimensional Scoring format**, allowing rules to be pre-trained, fine-tuned, specialized, chunked, and promoted seamlessly across layers.

| Layer | Scope | Owner / Storage | Contains |
| --- | --- | --- | --- |
| **L1 — Global Model** (`@fluxiq/global-model`) | Universal, domain-neutral (~1–5 MB compiled index) | Pre-trained & shipped with Core | Curated Schema.org (Apache 2.0) taxonomy & relations (`is_a`, `part_of`, `contains`, `indicates`, `negates`, `has_property`), pruned Open English WordNet (CC BY 4.0) task/action lexicon, deterministic UI-text/negation/value grounder, universal L1 `FactRule`/`TransitionRule`/`MethodRule` primitives |
| **L2 — Environment-Class Pack** | One category of environment (e.g., all websites, all Android apps, all desktop GUIs, custom app class) | Client / official environment repos (`defineEnvironment` + `@fluxiq/sdk` fine-tuning) | Domain-class concepts, UI/interaction patterns (navigation, forms, lists, dialogs, auth gates), domain lexicons, and client-specific fine-tuned rules |
| **L2.5 — Workspace / Scope-Family Learned Layer** | Learned across runs in one project / app family | Persisted in `.fluxiq/domains/<domainId>/connections/` (SQLite) | Induced `TransitionRule`s, counterexample-refined constraints, compiled `MethodRule` chunks; promotable upward after cross-environment validation |
| **L3 — Task & Run Working Memory** | Single FluxNode run | Ephemeral per-run memory | Structured `GoalSpec` + bound inputs, live `EnvironmentView` Observations, `StateDiff`, active subgoal stack, action history, run-local hypotheses |

### Strict Three-Way Knowledge Separation

1. **Facts & Taxonomy (Timeless, Read-Only Shared Index):** Loaded once in memory and shared across concurrent FluxNode runs (e.g., `is_a(mug, drinkware)`, `is_a(drinkware, product)`, `negates("out of stock", available)`). Never mutated by transient run state.
2. **Observations (Transient Per-Run State):** Produced by ingesting `EnvironmentView` (all declared non-secret attributes, `ref` and `secret` stripped) through the deterministic **Linguistic & Value Grounder** (`parsed_price(n42, 12.50, USD)`, `phrase_concept(n42, add_to_cart, polarity: positive)`, `node_attr(n42, role, "button")`) plus exact `StateDiff`s (`node_added`, `node_removed`, `attr_changed`, `context_changed`, `data_returned`).
3. **Rules (Executable Logic — Three Constrained Types):**
   - **`FactRule` (Stratified, Acyclic Forward Chaining):** `WHEN <observations/facts/relations> -> ASSERT <derived fact>`. Strictly layered so cycles are impossible and evaluation is polynomial/millisecond-fast.
   - **`TransitionRule` (STRIPS Operator):** `WHEN <preconditions> DO <action(targetVar, paramBindings)> EXPECT <postStateDelta>` with explicit `safety: "read_only" | "reversible" | "lasting"`.
   - **`MethodRule` (HTN Decomposition / Soar Chunk):** `GOAL <goalPattern> WHEN <guard> -> STEPS [<subgoal | action>...] VERIFY <postcondition>`, retaining full lineage (`derivedFromRules[]`, `derivedFromObservationIds[]`, `compiledFlowId?`) so any chunk expands back to primitive rules.

### Three-Valued Open-World Logic & Multi-Dimensional Transparent Scoring

- **Truth values (`K3`):** `"true" | "false" | "unknown"`. Missing evidence evaluates to `"unknown"` (opening a `KnowledgeGap`), never silently `"false"`.
- **Evidence Grades (Primary Gate):** `"observed_fact" | "promoted" | "validated" | "corroborated" | "hypothesis" | "linguistic_hypothesis" | "needs_refinement" | "refuted"`.
- **Auditable Numeric Dimensions:** Every rule carries explicit, inspectable metadata:
  - `supportCount`, `distinctContextCount`, `logicalCounterexampleCount`, `environmentFaultCount` (transport/timeout/unsettled errors kept strictly separate from logical counterexamples!), `specificity` (bound constraints), `recencyMs`, and `linguisticMatchStrength` (for grounded text matches).
- **Transparent Deterministic Ranking:** Layer tier + evidence grade + explicit named scoring formula over those dimensions + stable lexicographic rule ID tie-breaker. Every term and exact computed score is emitted in the decision's **Contrastive Proof Tree**.

### Contrastive Proof Trees & Static Knowledge Verifier

- **Contrastive `ProofTree`:** Attached to every symbolic decision (and replayable offline from any recorded `EnvironmentView` snapshot):
  - **Winner:** rule ID, layer, evidence grade, exact numeric score breakdown, bound node IDs/variables, and supporting observation/fact derivation chain.
  - **Contrastive runner-ups:** why competing rules did not fire (`outranked`, `precondition_unknown`, `precondition_false`, `needs_refinement`, `blocked_by_safety`, `cycle_detected`).
- **Static Knowledge Verifier:** Runs automatically on every Global Model build, Environment Pack load, SDK fine-tune export, and learning promotion. Rejects:
  1. Undeclared attribute or action references against `EnvironmentDefinition`.
  2. Cycles in `FactRule` dependencies (violating stratification).
  3. Unresolved conflicts between same-layer/same-priority overlapping `TransitionRule`s.
  4. Dead/shadowed rules permanently eclipsed by a higher-priority rule.
  5. Safety violations (referencing `secret` attributes, or marking a `lasting` action as `read_only` / auto-explorable).

---

## How LLMs Are Used: Runtime Guidance vs. Pre-Training & Client Fine-Tuning

The symbolic engine (`runtime/connections/`) contains **zero** LLMs or neural black boxes. External LLMs act purely as **compilers, teachers, and knowledge generators** at clearly fenced boundaries so runtime speed stays at CPU speeds and cost drops exponentially over time.

### A. In Runtime (FluxNode Orchestrator Boundary — Shrinking Toward \$0.00)

```text
FluxNode Run (reasoner: "symbolic", teacherOnGap: "auto" | "off")
  ├─ 1. Saved ExecutableFlow fast path -> native replay ($0.00, 0 reasoning decisions)
  ├─ 2. Pre-runtime Goal Compilation -> native GoalSpec ($0.00) OR one-time cached LLM NL -> GoalSpec
  └─ 3. Symbolic-First Solve / Repair Loop:
        ├─ Symbolic Core runs all known steps deterministically (ms latency, $0.00)
        ├─ Every action passes existing FluxIQ guards (repeatPolicy, actTargets, lasting-act permissions)
        ├─ On KnowledgeGap ("unknown" or unexpected StateDiff):
        │    1. Check stored Flow recordings via Offline State Engine ($0.00, safe)
        │    2. Fail-closed safe probe ONLY on non-lasting `explorable: true` actions ($0.00)
        │    3. If still unresolved AND `teacherOnGap: "auto"` within run purse:
        │         - Send ONLY the narrow KnowledgeGap + current view + contrastive summary to Teacher LLM
        │         - Execute teacher's proposed action through the SAME safety/permission/repeat guards
        │         - Capture observation + StateDiff -> run Learning Engine (LGG / specialization)
        │         - Validate candidate rule via Static Verifier + Offline State Engine -> promote to L2.5
        │         - Hand control immediately back to Symbolic Core
        │    4. If `teacherOnGap: "off"` or purse empty -> pause cleanly as `waiting_for_person`
        └─ On Goal achieved -> compile verified trace to ExecutableFlow + validate in Offline Engine
```

- **Economic curve:** First encounter with a brand-new UI pattern may spend a small targeted teacher call (within FluxIQ's \$0.25 task purse). The resulting generalized `TransitionRule` / `MethodRule` chunk + compiled `ExecutableFlow` make all subsequent similar runs (including across other sites/apps in the same environment class) cost **\$0.00**, paying LLM cost again only if content changes break a rule and need a targeted repair.

### B. In Offline Pre-Training & Client Fine-Tuning (Core + Official Clients + Third-Party SDK)

1. **Core Global Model Pre-Training (`tools/knowledge-trainer/` — outside `packages/`):**
   - Ingests license-clean **Schema.org** (Apache 2.0) + curated **Open English WordNet** (CC BY 4.0) + teacher-LLM-synthesized universal action/state/polarity concepts and L1 rules.
   - Runs the **Static Knowledge Verifier** + multi-environment synthetic **Offline State Engine** benchmark suite to prune noisy, cyclic, conflicting, or unused rules.
   - Publishes `@fluxiq/global-model` as a compact, versioned, auditable pure-data artifact.
2. **Official Client Pre-Trained Environment Models (e.g., Official Web Extension, Android, Desktop):**
   - Maintained in each official client's repository (never inside Core) using the same training pipeline.
   - Teacher LLMs generate broad **environment-class** knowledge (e.g., *all websites in general*: navigation, search, forms, checkout, dialogs, pagination, login redirects) plus adversarial counterexamples.
   - Validated statically and against multi-site / multi-app recorded traces in the Offline Engine, then shipped as official versioned `KnowledgePack`s layered on top of `@fluxiq/global-model`.
3. **Custom Client Fine-Tuning via `@fluxiq/sdk`:**
   - Developers using FluxIQ load `@fluxiq/global-model` + an official Environment Pack (or start blank), supply their own custom examples, domain vocabulary, and recorded traces, and run `@fluxiq/sdk`'s teacher-LLM fine-tuning workflow.
   - The SDK outputs a human-readable diff of proposed lexicon entries, facts, and rules, enforces Static Verifier + Offline Engine gates, and exports a signed/versioned fine-tuned client `KnowledgePack` that executes with zero runtime LLM calls.

---

## Module Layout (Following `docs/architecture/code-structure.md`)

- `packages/contracts/src/connections/`: browser-safe IR, Zod schemas & canonical hashing (`truth/`, `facts/`, `observations/`, `lexicon/`, `rules/`, `scoring/`, `goals/`, `packs/`, `proof/`, `gaps/`).
- `packages/contracts/src/settings/registry/`: add `reasoner` (`"llm" | "symbolic"`, default `"llm"` on `exp/connections`) and `teacherOnGap` (`"auto" | "off"`, default `"auto"`).
- `packages/contracts/src/environment-nodes/`: add optional `exposeToReasoner?: boolean` (default `true`) on attribute declarations and optional `explorable?: boolean` on action declarations.
- `packages/global-model/` (`@fluxiq/global-model`): compact pre-trained domain-neutral Global Model pack + loader + curated Schema.org/OEWN/L1 build artifacts.
- `packages/fluxiq/src/runtime/connections/`:
  - `grounding/`: deterministic UI-text lemmatizer, negation/polarity detector, verb+object phrase matcher, typed value/unit extractors.
  - `working-memory/`: `EnvironmentView` ingestion, indexed Observation store, `StateDiff` calculator.
  - `knowledge-base/`: layered model loader (Global + Env Pack + L2.5 + L3), shared read-only Fact/Taxonomy index, **Static Knowledge Verifier**, rule indexer.
  - `inference/`: stratified K3 forward chainer with delta evaluation and derivation tracking.
  - `planner/`: multi-dimensional transparent scorer, HTN/STRIPS goal resolver, cycle detector, **Contrastive Proof Tree** builder.
  - `knowledge-gap/`: gap classifier, offline-recording lookup, fail-closed safe prober, teacher-gap request formatter, person-question formatter.
  - `learning/`: typed anti-unification (LGG), counterexample-driven `WHEN`-guard specializer, fault-vs-counterexample classifier, Offline Engine promotion validator, Soar-style `MethodRule` chunker.
  - `flow-compiler/`: compiles verified symbolic traces into `ExecutableFlow` graphs.
  - `adapter/`: bridges `runFluxNode` / `attempt/round.ts` (including optional Teacher-LLM-on-Gap escalation outside `runtime/connections/`).
- `packages/fluxiq/src/framework/persistence/automation/connections/`: SQLite store for L2.5 learned rules, observations, counterexamples, and chunks (tests marked `// @fluxiq-test-group real-sql`).
- `packages/sdk/src/knowledge/`: client `KnowledgePack` registration, custom example/trace ingestion, teacher-LLM fine-tuning runner, pack diff/export APIs.
- `apps/web/src/features/connections-inspector/` + `packages/fluxiq/src/server/connections-inspector-api/`: read-only model graph projection & individual item API + interactive web debug viewer (multi-dimensional graph explorer, clickable fact/concept/rule/chunk detail pages, and contrastive proof-tree snapshot viewer).
- `tools/knowledge-trainer/` (outside `packages/`): offline builder/trainer for `@fluxiq/global-model` and official Environment Packs.

---

## Implementation Phases & Acceptance Gates

### Phase 0 — Guardrails, Unified IR & Synthetic Benchmark Suite
- Add `connections-zero-llm` import-boundary rule in `scripts/structure-audit/config.mjs`.
- Create `@fluxiq/contracts/connections`, settings entries (`reasoner`, `teacherOnGap`), and additive `defineEnvironment` flags (`exposeToReasoner`, `explorable`).
- Build 5 diverse domain-neutral synthetic environments using `createTestEnvironmentClient` (storefront/catalog/checkout, form entry, auth redirect detour, paginated directory extraction, multi-step triage) with deliberately varied labels and layouts.
- **Acceptance:** `pnpm structure:check`, `node scripts/typecheck-changed.mjs`, and contract/benchmark tests pass; any import of `runtime/llm` or `runtime/models` from `runtime/connections` fails the audit.

### Phase 1 — Seed Global Model v0 + Deterministic Symbolic Engine
- Build `@fluxiq/global-model` v0 (curated Schema.org core taxonomy, deterministic Linguistic/Negation/Value Grounder, core UI/action lexicon, universal L1 rules).
- Implement `grounding/`, `working-memory/`, `knowledge-base/` (with Static Knowledge Verifier), `inference/` (stratified K3), and `planner/` (multi-dimensional transparent scoring + Contrastive Proof Trees).
- **Acceptance:** Using 1 shared L2 pack, the engine solves multi-step goals across all 5 synthetic environments with 0 LLM calls, median decision latency < 10 ms, bit-for-bit snapshot replay, complete contrastive proof trees with score math, and Static Verifier rejecting cycles, conflicts, dead rules, and safety violations.

### Phase 2 — FluxNode Integration, Offline Engine, Flow Compilation, Cached Goal Compiler & Web Model Debug Viewer
- Wire `reasoner: "symbolic"` into `runFluxNode` / `attempt/round.ts`, preserving `repeatPolicy`, `actTargets`, lasting-act permissions, secrets stripping, Flow recordings, and Offline State Engine validation.
- Implement `flow-compiler/` to emit `ExecutableFlow`s validated in the Offline State Engine and replayed at native speed on repeat runs.
- Add the pre-runtime cached NL `goal` -> `GoalSpec` compiler seam (and native `FluxNodeSpec.goalSpec` support).
- Build the **Web-Based Symbolic Model Debug Viewer** (`apps/web/src/features/connections-inspector/` + Core read-only inspector projection API): multi-dimensional interactive graph explorer (slicing/filtering/projecting facts, concepts, lexicon entries, rules, and chunks across any chosen dimensions), individual clickable **Fact / Rule / Chunk detail pages** with incoming/outgoing connections and provenance metrics, and a **Contrastive Proof Tree** inspector for live & recorded runs.
- **Acceptance:** End-to-end FluxNode runs pass offline validation, save Flows at `nodes/<name>`, replay on attempt 2 with 0 reasoning decisions, refuse unpermitted lasting acts, and the web debug viewer renders the live/loaded model graph, dimension lenses, individual fact/rule pages, and proof trees cleanly.

### Phase 3 — Knowledge-Gap Engine & Symbolic-First / Teacher-LLM-on-Gap Bridge
- Implement `knowledge-gap/` (open-world `"unknown"` diagnosis, offline-recording lookup first, fail-closed safe probing on non-lasting `explorable: true` actions only).
- Wire the orchestrator-level Teacher-LLM-on-Gap bridge (using a scripted teacher in provider-free tests and Haiku in live tests) plus pure-symbolic `teacherOnGap: "off"` -> `waiting_for_person` fallback.
- **Acceptance:** Removing a rule or adding an unexpected auth/dialog detour triggers exact gap diagnosis, resolves via teacher (or pauses cleanly in `teacherOnGap: "off"`), never probes a lasting/unannotated action, and preserves all existing permission/repeat guards.

### Phase 4 — Explainable Rule Induction & Counterexample Specialization
- Implement `learning/` incremental typed LGG anti-unification, counterexample-driven `WHEN`-guard specialization, transport-fault vs. logical-counterexample separation, Offline State Engine validation gate, and L2.5 SQLite persistence.
- **Acceptance:** Induces a generalized `TransitionRule` from 3 positive examples (or teacher-resolved gaps), specializes its guard on 1 logical counterexample (e.g., login redirect), ignores 1 transient transport fault without false refutation, rejects over-generalizations on held-out offline recordings, and drops repeat-variant teacher calls to 0.

### Phase 5 — Soar-Style Chunking & Emergent Hierarchical Composition
- Implement trace-to-`MethodRule` chunk compilation, input parameterization, chunk reuse in the planner, and full proof-tree drill-down expanding any chunk back to its primitive rules and observations.
- **Acceptance:** Multi-step workflow compresses into 1 reusable `MethodRule` chunk that transfers to an unseen environment variant with reduced evaluations and complete expandable derivation traces.

### Phase 6 — `@fluxiq/sdk` Fine-Tuning API, Expanded Global Model & Cross-Website A/B Proof
- Build `@fluxiq/sdk` client Knowledge Pack registration and teacher-LLM fine-tuning workflow + `tools/knowledge-trainer/` (Schema.org + pruned Open English WordNet + teacher LLM + Static Verifier).
- Validate an official general-web L2 pack downstream across multiple website fixtures and deliver a full A/B benchmark report (`reasoner: "symbolic"` vs. `reasoner: "llm"` on speed, cost decay curve, generalization, and explainability) for human merge sign-off.
- **Acceptance:** Complete A/B report reviewed by user; zero automatic merge or push to `dev`/`main`.

---

## Risks & Failure Modes

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| **Symbol grounding brittleness** on novel UI wording | High | Deterministic Linguistic/Negation/Value Grounder + Schema.org/OEWN lexicon + Teacher-LLM-on-Gap learning new rules on first encounter |
| **Knowledge bloat slowing lookup** | Medium | Curated domain-neutral Global Model (~1–5 MB), no raw Wikidata/ConceptNet dumps, read-only shared Fact index, modular client L2 packs |
| **Hypothesis-space explosion** during induction | Medium | Constrained 3-rule IR, typed LGG over changed/common attributes, registered complexity bounds, Offline State Engine counterexample pruning |
| **Bad LLM-generated rules** during pre-training or client fine-tuning | High if unguarded | Mandatory Static Knowledge Verifier (types, cycles, conflicts, dead rules, safety) + Offline State Engine validation before pack export or promotion |
| **Unsafe probing or regression of existing safety guards** | High if unguarded | Fail-closed `explorable: true` non-lasting gate; ALL existing `repeatPolicy`, `actTargets`, lasting-act permissions, and secret stripping preserved untouched |
| **Accidental merge/push to `dev`/`main`** | Low | Isolated `exp/connections` branch + `git config merit.auto false` + explicit human sign-off required |

---

## Worker Briefs

### Brief: p0-contracts-ir
- Repository: this repository
- Task: Create `@fluxiq/contracts/connections` browser-safe symbolic IR (K3 truth, Facts, Observations/StateDiff, ConceptLexicon, multi-dimensional Scoring/Provenance, FactRule/TransitionRule/MethodRule, GoalSpec, KnowledgePack + SHA-256 digest, ContrastiveProofTree, KnowledgeGap, InspectorGraphSnapshot/Detail) with Zod schemas and unit tests.
- Required reads: this document's Current State; `packages/contracts/package.json`; `tsconfig.base.json`.
- Owns (may edit): `packages/contracts/src/connections/**`, `packages/contracts/src/connections.ts`, `packages/contracts/package.json`.
- Must not touch: `packages/contracts/src/settings/`, `packages/contracts/src/fluxnode/`, `packages/contracts/src/environment-nodes/`, `packages/fluxiq/`, `scripts/`.
- Definition of done: All subdirs have `index.ts` barrels and `tests/*.test.ts`, zero web/DOM vocabulary, browser-safe imports only, tests and `node scripts/typecheck-changed.mjs` pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p0-contracts-ir.md`

### Brief: p0-settings-env-audit
- Repository: this repository
- Task: Add `reasoner` (`"llm" | "symbolic"`, default `"llm"`) and `teacherOnGap` (`"auto" | "off"`, default `"auto"`) to settings registry + `fluxNodeOptionsSchema`; add `exposeToReasoner?: boolean` on `EnvironmentNodeAttributeDeclaration` and fail-closed `explorable?: boolean` on `EnvironmentAction` (refused if `lasting` is set); add `packages/fluxiq/src/runtime/connections/index.ts` stub and `"connections-zero-llm"` reachBoundary + browserBundles entry in `scripts/structure-audit/config.mjs`.
- Required reads: this document's Current State; `packages/contracts/src/settings/registry/behaviour-registry.ts`; `packages/contracts/src/fluxnode/spec/options.ts`; `packages/contracts/src/environment-nodes/definition/validate/actions.ts`; `scripts/structure-audit/config.mjs`.
- Owns (may edit): `packages/contracts/src/settings/registry/option-values/{reasoner-modes,teacher-on-gap-modes,index}.ts`, `packages/contracts/src/settings/registry/option-values/tests/`, `packages/contracts/src/settings/registry/entries/{reasoner,teacher-on-gap,index}.ts`, `packages/contracts/src/settings/registry/behaviour-registry.ts`, `packages/contracts/src/settings/tests/registry.test.ts`, `packages/contracts/src/fluxnode/spec/options.ts`, `packages/contracts/src/fluxnode/spec/tests/options-registry.test.ts`, `packages/contracts/src/environment-nodes/attributes/{declaration,is-attribute-exposed-to-reasoner,index}.ts`, `packages/contracts/src/environment-nodes/attributes/tests/`, `packages/contracts/src/environment-nodes/definition/action/type.ts`, `packages/contracts/src/environment-nodes/definition/validate/{attributes,actions}.ts`, `packages/contracts/src/environment-nodes/definition/tests/reasoner-flags.test.ts`, `packages/fluxiq/src/runtime/connections/index.ts`, `scripts/structure-audit/config.mjs`.
- Must not touch: `packages/contracts/src/connections/**`, `packages/contracts/package.json`, `packages/fluxiq/src/runtime/connections/benchmarks/**`.
- Definition of done: Targeted contract tests pass; `node scripts/typecheck-changed.mjs` passes.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p0-settings-env-audit.md`

### Brief: p0-synthetic-benchmarks
- Repository: this repository
- Task: Build 5 diverse domain-neutral synthetic benchmark environments and a deterministic in-memory simulator under `packages/fluxiq/src/runtime/connections/benchmarks/` using `@fluxiq/contracts/environment-nodes` (storefront/catalog/checkout, multi-field form entry, auth-gate detour, paginated directory data extraction, multi-step list triage) with deliberately varied labels/structures, secret attributes, and lasting acts.
- Required reads: this document's Current State; `packages/contracts/src/environment-nodes/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/benchmarks/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/index.ts`, `packages/contracts/`, `scripts/`.
- Definition of done: All 5 environments validate via `defineEnvironment`, simulator enforces action/node/secret/lasting rules, tests in `benchmarks/tests/` pass with zero web/DOM vocabulary and zero LLM imports.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p0-synthetic-benchmarks.md`

### Brief: p1-grounding-global
- Repository: this repository
- Task: Implement deterministic UI-text/negation/value grounder (`runtime/connections/grounding/`) and seed domain-neutral Global Model v0 (`runtime/connections/global-model/`).
- Required reads: this document's Current State; `packages/contracts/src/connections/{lexicon,facts,observations,rules,packs}/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/grounding/**`, `packages/fluxiq/src/runtime/connections/global-model/**`.
- Must not touch: `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{index.ts,benchmarks,working-memory,knowledge-base}/**`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Grounder handles normalization/lemmatization, negation/polarity flipping, lexicon phrase matching, and currency/rating/percent/count/date extraction; `FLUXIQ_GLOBAL_MODEL_V0` parses via `knowledgePackSchema` with valid SHA-256 digest; tests pass with zero web/DOM words and zero LLM imports.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p1-grounding-global.md`

### Brief: p1-memory-kb-verifier
- Repository: this repository
- Task: Implement `working-memory/` (`EnvironmentView` ingestion with ref/secret stripping + `exposeToReasoner` filtering + `ViewStateDiff`) and `knowledge-base/` (layered KB compiler with transitive `is_a` taxonomy, Static Knowledge Verifier, and `InspectorGraphSnapshot`/`InspectorItemDetail` projector).
- Required reads: this document's Current State; `packages/contracts/src/connections/index.ts`; `packages/contracts/src/environment-nodes/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/working-memory/**`, `packages/fluxiq/src/runtime/connections/knowledge-base/**`.
- Must not touch: `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{index.ts,benchmarks,grounding,global-model}/**`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Static Verifier catches undeclared attrs/actions, `FactRule` cycles, conflicting `TransitionRule`s, shadowed dead rules, and secret/lasting safety violations; inspector projector builds graph & detail pages cleanly; tests pass with zero web/DOM words and zero LLM imports.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p1-memory-kb-verifier.md`

### Brief: p1-inference-planner
- Repository: this repository
- Task: Implement stratified K3 forward chainer (`runtime/connections/inference/`), multi-dimensional transparent goal resolver + Contrastive Proof Tree + KnowledgeGap emitter (`runtime/connections/planner/`), and an end-to-end Phase 1 proof solving ALL 5 synthetic benchmark environments with ONE shared L2 pack + `FLUXIQ_GLOBAL_MODEL_V0` at 0 LLM calls, <10 ms median decision latency, and bit-for-bit identical snapshot replay.
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/{grounding,global-model,working-memory,knowledge-base,benchmarks}/index.ts`; `packages/contracts/src/connections/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/inference/**`, `packages/fluxiq/src/runtime/connections/planner/**`, `packages/fluxiq/src/runtime/connections/index.ts`.
- Must not touch: `packages/contracts/`, `packages/fluxiq/src/runtime/connections/{grounding,global-model,working-memory,knowledge-base,benchmarks}/**`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Stratified K3 inference derives facts with `DerivationStep[]`; planner solves all 5 synthetic environments with 1 shared L2 pack, 0 LLM calls, <10 ms median latency, bit-for-bit replay, contrastive proof trees with exact score math, and `KnowledgeGap` when blocked; `typecheck-changed`, targeted vitest, and `structure-audit` pass with 0 violations.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p1-inference-planner.md`

### Brief: p2-flow-goal-compiler
- Repository: this repository
- Task: Implement `runtime/connections/flow-compiler/` (compile verified symbolic traces into `AutomationStudioFlowDefinition` + offline recording replay verifier), `runtime/connections/goal-compiler/` (deterministic cached `GoalSpec` compiler supporting native `goalSpec`, deterministic grammar, and injected external translator port), and add optional `goalSpec` on `fluxNodeSpecSchema`.
- Required reads: this document's Current State; `packages/contracts/src/fluxnode/spec/definition.ts`; `packages/fluxiq/src/flows/authoring/dsl/contracts.ts`; `packages/fluxiq/src/runtime/connections/planner/types.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/flow-compiler/**`, `packages/fluxiq/src/runtime/connections/goal-compiler/**`, `packages/contracts/src/fluxnode/spec/definition.ts`, `packages/contracts/src/fluxnode/spec/tests/goal-spec.test.ts`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,adapter,inspector-api}/**`, `packages/fluxiq/package.json`, `apps/web/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Compiled Flows strip raw refs/secrets, pass offline recording verification, replay deterministically with 0 reasoning calls, cached goal compiler invokes external translator at most once per goal hash; tests, `typecheck-changed`, and audit pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p2-flow-goal-compiler.md`

### Brief: p2-fluxnode-adapter
- Repository: this repository
- Task: Implement `runtime/connections/adapter/` (`createSymbolicFluxNodeDriver` bridging FluxNode runs into the symbolic engine with replay-first, anti-repeat guard, lasting-act permission gate, recording capture, and fail-closed Offline Engine check when `offlineEngine: true`).
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/{index.ts,planner/index.ts,benchmarks/index.ts}`; `packages/contracts/src/fluxnode/spec/options.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/adapter/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,flow-compiler,goal-compiler,inspector-api}/**`, `packages/contracts/`, `apps/web/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: End-to-end symbolic FluxNode driver enforces `repeatPolicy`, refuses unpermitted lasting acts, fails closed if `offlineEngine: true` fails, records transitions & proof trees, and replays saved plans at 0 reasoning decisions; tests, `typecheck-changed`, and audit pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p2-fluxnode-adapter.md`

### Brief: p2-web-debug-viewer
- Repository: this repository
- Task: Build the read-only `runtime/connections/inspector-api/` service + Next.js API routes (`/api/connections/graph`, `/api/connections/items/[itemId]`, `/api/connections/proofs`) + Web-Based Symbolic Model Debug Viewer (`apps/web/src/features/connections-inspector/`, `/connections` & `/connections/[itemId]`): interactive web-graph & 2D multi-dimensional axis projection across X dimensions, clickable individual Fact/Concept/Lexicon/Rule/Chunk detail pages, and Contrastive Proof Tree panel.
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/knowledge-base/inspector.ts`; `packages/contracts/src/connections/inspector/index.ts`; `apps/web/src/app/(panel)/settings/page.tsx`; `apps/web/src/app/api/ready/route.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/inspector-api/**`, `packages/fluxiq/package.json`, `tsconfig.base.json`, `apps/web/src/app/api/connections/**`, `apps/web/src/app/(panel)/connections/**`, `apps/web/src/features/connections-inspector/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,flow-compiler,goal-compiler,adapter}/**`, `packages/contracts/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: `apps/web` imports ONLY via `fluxiq/connections/inspector` (never `@fluxiq/contracts` directly!), server-client boundaries clean, multi-dimensional graph & scatter lenses + individual item pages + proof trees tested and passing `typecheck-changed`, vitest, and `structure-audit`.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p2-web-debug-viewer.md`

### Brief: p3-knowledge-gap-teacher
- Repository: this repository
- Task: Implement `runtime/connections/knowledge-gap/` (open-world gap diagnosis, offline-recording lookup first, fail-closed `explorable: true` safe prober, injected Teacher-LLM-on-Gap bridge with ref/secret stripping, and `waiting_for_person` fallback).
- Required reads: this document's Current State; `packages/contracts/src/connections/gaps/index.ts`; `packages/fluxiq/src/runtime/connections/{working-memory,planner,adapter}/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/knowledge-gap/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,learning,chunking,adapter}/**`, `packages/contracts/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Offline-recording lookup, fail-closed probing (never probes lasting/unannotated actions), teacher gap bridge (zero LLM imports inside core), and `teacherOnGap: "off"` person fallback all tested and passing `vitest`, `typecheck-changed`, and `structure-audit`.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p3-knowledge-gap-teacher.md`

### Brief: p4-learning-induction
- Repository: this repository
- Task: Implement `runtime/connections/learning/` (fault vs. counterexample classifier, typed LGG anti-unification, counterexample `WHEN`-guard specialization, Static-Verifier + Offline-Engine promotion gate) and `framework/persistence/automation/connections/` (L2.5 SQLite workspace store with `// @fluxiq-test-group real-sql` tests).
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/{knowledge-base,flow-compiler,benchmarks}/index.ts`; `docs/architecture/code-structure.md` (Test groups).
- Owns (may edit): `packages/fluxiq/src/runtime/connections/learning/**`, `packages/fluxiq/src/framework/persistence/automation/connections/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,knowledge-gap,chunking}/**`, `packages/contracts/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Induces generalized `TransitionRule` from 3 positive examples, specializes `WHEN`-guard on 1 logical counterexample, ignores transient transport fault, validates candidates via Static Verifier + offline recordings before promotion, persists L2.5 pack to SQLite; tests, `typecheck-changed`, and `structure-audit` pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p4-learning-induction.md`

### Brief: p5-chunking-hierarchy
- Repository: this repository
- Task: Implement `runtime/connections/chunking/` (Soar-style trace-to-`MethodRule` chunk compiler, full primitive derivation expansion, and Store A -> unseen Store B transfer benchmark proof).
- Required reads: this document's Current State; `packages/contracts/src/connections/rules/method-rule.ts`; `packages/fluxiq/src/runtime/connections/{planner,knowledge-base,benchmarks}/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/chunking/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/{index.ts,knowledge-gap,learning}/**`, `packages/contracts/`, `packages/fluxiq/src/runtime/{llm,models}/**`.
- Definition of done: Compiles verified Store A trace into 1 reusable `MethodRule` chunk, passes Static Verifier, transfers to unseen Store B with fewer rule evaluations and expandable primitive proof tree; tests, `typecheck-changed`, and `structure-audit` pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p5-chunking-hierarchy.md`

### Brief: p6-sdk-knowledge-api
- Repository: this repository
- Task: Implement `@fluxiq/sdk` client Knowledge Pack & Teacher-LLM fine-tuning API under `packages/sdk/src/knowledge/` (`defineKnowledgePack`, `diffKnowledgePacks`, `fineTuneKnowledgePack`) and export it from `packages/sdk/src/index.ts` and browser-safe `packages/sdk/src/client.ts`.
- Required reads: this document's Current State; `packages/sdk/package.json`; `packages/sdk/src/index.ts`; `packages/sdk/src/client.ts`; `packages/contracts/src/connections/packs/index.ts`.
- Owns (may edit): `packages/sdk/src/knowledge/**`, `packages/sdk/src/index.ts`, `packages/sdk/src/client.ts`.
- Must not touch: `packages/contracts/`, `packages/fluxiq/`, `tools/`, `apps/web/`.
- Definition of done: Pack definition, canonical diffing, teacher-driven fine-tuning with schema & verifier rejection tracking, and browser-safe client bundle checks pass `vitest`, `typecheck-changed`, and `structure-audit`.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p6-sdk-knowledge-api.md`

### Brief: p6-offline-trainer-benchmark
- Repository: this repository
- Task: Build external offline knowledge trainer & reproducible A/B benchmark runner under `tools/knowledge-trainer/` (strictly outside `packages/`) combining curated Schema.org/OEWN source ingestion, Core's Static Verifier gate, and a full 5-environment A/B benchmark comparing Symbolic Connections (cold L2, chunked Store A->B transfer, compiled Flow replay, teacher-on-gap cost decay) vs. per-step LLM baseline.
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/index.ts`; `packages/fluxiq/src/runtime/connections/benchmarks/index.ts`; `packages/fluxiq/src/runtime/connections/planner/tests/shared-l2-pack.ts`.
- Owns (may edit): `tools/knowledge-trainer/**`.
- Must not touch: `packages/`, `apps/`, `scripts/`.
- Definition of done: Trainer rejects invalid/cyclic/unsafe teacher proposals via Core's Static Verifier, A/B benchmark runs all 5 environments and prints real measured latency/evaluations/cost-decay markdown table, tests pass cleanly.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/p6-offline-trainer-benchmark.md`

### Brief: zero-llm-global-trainer
- Repository: this repository
- Task: Build deterministic zero-LLM scripts (`tools/knowledge-trainer/dataset-assembly/` + `tools/knowledge-trainer/assemble-cli.ts`) fetching official Schema.org JSON-LD (Apache 2.0) and Open English WordNet YAML (CC BY 4.0), filtering out web/DOM/browser terms and noise, compiling a verified rich `FLUXIQ_GLOBAL_MODEL_V1` pack into `packages/fluxiq/src/runtime/connections/global-model/trained-v1.json` + `global-model-v1.ts`, and running tests/benchmarks proving 0 verifier issues and unseen-synonym generalization at $0.00.
- Required reads: this document's Current State; `packages/fluxiq/src/runtime/connections/global-model/{global-model,taxonomy-facts,core-lexicon,l1-rules}.ts`; `tools/knowledge-trainer/{sources,train-pack,benchmark-ab}.ts`.
- Owns (may edit): `tools/knowledge-trainer/dataset-assembly/**`, `tools/knowledge-trainer/assemble-cli.ts`, `packages/fluxiq/src/runtime/connections/global-model/trained-v1.json`, `packages/fluxiq/src/runtime/connections/global-model/global-model-v1.ts`, `packages/fluxiq/src/runtime/connections/global-model/tests/global-model-v1.test.ts`.
- Must not touch: `packages/fluxiq/src/runtime/connections/global-model/index.ts`, `packages/fluxiq/src/runtime/connections/inspector-api/`, `apps/web/`, `packages/contracts/`.
- Definition of done: `assemble-cli.ts` builds real verified `trained-v1.json` (hundreds+ real Schema.org & OEWN facts/lexicon entries + L1 rules) with 0 LLM calls, 0 Static Verifier issues, 0 `web-vocabulary`/`bounds-register` audit violations, and `global-model-v1.test.ts` proves all 5 benchmarks + unseen WordNet synonym generalization pass.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/zero-llm-global-trainer.md`

### Brief: upgrade-3d-web-viewer
- Repository: this repository
- Task: Upgrade `apps/web/src/features/connections-inspector/` from flat nondescript dots into an interactive **3D perspective graph** (orbit drag, zoom, pan, 3D Constellation + 3D X/Y/Z Multi-Dimensional Axis Cube, distinct shapes per node kind, crisp readable floating labels, hit-testing on BOTH nodes AND edges) with a **Discovery Drawer** supporting 1-hop/2-hop neighborhood focus, edge connection inspection, click-to-jump neighbor traversal, and direct links to `/connections/[itemId]` Fact Pages.
- Required reads: this document's Current State; `apps/web/src/features/connections-inspector/index.ts`; `apps/web/src/features/connections-inspector/components/ConnectionsInspectorWorkspace.tsx`; `apps/web/src/features/connections-inspector/model/{dimensions,layout}.ts`.
- Owns (may edit): `apps/web/src/features/connections-inspector/**`, `apps/web/src/app/(panel)/connections/**`, `apps/web/src/app/api/connections/**`.
- Must not touch: `packages/`, `tools/`, `scripts/`.
- Definition of done: Interactive 3D canvas renders distinct shapes, readable labels, 3D axes/constellation modes, node + edge click discovery with 1-hop/2-hop exploration and Fact Page links; `@fluxiq/web` tests, `typecheck-changed`, and `structure-audit` (`bounds-register`, `server-client-boundary`, `imports`, `file-lines`) pass with 0 violations.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/upgrade-3d-web-viewer.md`

### Brief: sqlite-binary-model-db
- Repository: this repository
- Task: Implement zero-dependency binary `.fxb` codec (`packages/fluxiq/src/runtime/connections/binary-codec/`) and 3-layer binary-indexed SQLite Model Database engine (`packages/fluxiq/src/framework/persistence/automation/connections/model-db/`: `global-model.sqlite` read-only + `env-*.sqlite` read-only + `workspace-*.sqlite` read-write WAL) storing packed binary BLOBs + interned uint32 symbol table + covering B-tree & trigger indexes (zero JSON text in SQLite).
- Required reads: this document's Current State; `packages/fluxiq/src/framework/persistence/automation/connections/store.ts`; `packages/contracts/src/connections/index.ts`.
- Owns (may edit): `packages/fluxiq/src/runtime/connections/binary-codec/**`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/**`.
- Must not touch: `packages/fluxiq/src/runtime/connections/index.ts`, `packages/fluxiq/src/framework/persistence/automation/connections/index.ts`, `tools/`, `apps/web/`, `packages/contracts/`.
- Definition of done: Binary codec round-trips facts/lexicon/rules/packs with 0 JSON text; SQLite model DB writes bulk batches fast and answers indexed fact/lexicon/rule-trigger/search/neighborhood queries across 3 separate `.sqlite` files in <2 ms; `// @fluxiq-test-group real-sql` tests, `typecheck-changed`, and `structure-audit` pass with 0 violations.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/sqlite-binary-model-db.md`

### Brief: full-oewn-units-sources
- Repository: this repository
- Task: Build full-scale $0.00 deterministic extractors under `tools/knowledge-trainer/full-global/` for Open English WordNet 2026 (`english-wordnet-2026-json.zip`, CC BY 4.0 — ~100k+ words, synsets, `is_a`, `part_of`, `negates` antonyms), full domain-neutral Schema.org (Apache 2.0), comprehensive Units/Measurements/Conversions, and expanded UI/Workflow concepts + L1 rules.
- Required reads: this document's Current State; `tools/knowledge-trainer/dataset-assembly/{domain-filter,schema-org,assemble}.ts`; `packages/fluxiq/src/runtime/connections/global-model/{core-lexicon,l1-rules}.ts`.
- Owns (may edit): `tools/knowledge-trainer/full-global/**`.
- Must not touch: `packages/`, `apps/`, `scripts/`, `tools/knowledge-trainer/dataset-assembly/**`.
- Definition of done: Zero-dependency zip/JSON extractor downloads & parses full OEWN 2026 into domain-neutral facts/lexicon; full Schema.org, Units/Conversions, and UI/L1 modules pass unit tests, `typecheck-changed`, and `structure-audit` with 0 violations.
- Report to: `docs/working/symbolic-connections-engine-plan/reports/full-oewn-units-sources.md`

---

## Work Ledger

### 2026-12-24 — Relationship confidence across in-memory and SQLite inspector graphs
- Agent: supervisor
- Changed: shared evidence-grade score in `packages/contracts/src/connections/scoring/`; edge projection in `packages/fluxiq/src/runtime/connections/knowledge-base/inspector.ts` and `packages/fluxiq/src/framework/persistence/automation/connections/model-db/projection.ts`; visible edge confidence in `apps/web/src/features/connections-inspector/`.
- Why: the small in-memory inspector was scored, but the full SQLite-backed neighborhoods and the node connection lists omitted the score.
- Validation: `pnpm --filter @fluxiq/contracts build` -> exit 0; `pnpm --filter fluxiq build` -> final attempt exit 0 (first attempt found and fixed a value/type import error; second attempt exited `3221225477` while the dev server ran, then passed after stopping the server); `pnpm exec vitest run packages/contracts/src/connections/scoring/tests/scoring.test.ts packages/fluxiq/src/runtime/connections/knowledge-base/tests/inspector.test.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/model-db.test.ts --maxWorkers=1 --minWorkers=1` -> 3 files / 8 tests passed; `node scripts/typecheck-changed.mjs -- packages/contracts/src/connections/scoring/evidence-confidence.ts packages/contracts/src/connections/scoring/tests/scoring.test.ts packages/fluxiq/src/runtime/connections/knowledge-base/inspector.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/projection.ts packages/fluxiq/src/framework/persistence/automation/connections/model-db/tests/model-db.test.ts apps/web/src/features/connections-inspector/components/DiscoveryDrawer.tsx apps/web/src/features/connections-inspector/components/ItemDetailView.tsx apps/web/src/features/connections-inspector/components/renderGraph3D.ts` -> 8 files / 3 projects / 0 errors; `pnpm structure:check --rule working-docs` -> passed; live `Invoke-RestMethod` neighborhood + `Invoke-WebRequest /connections` -> HTTP 200, SQLite neighborhood `concept:product` returned 159/159 scored edges, sampled `is_a=0.7`.
- Outcome: Accepted
- Follow-up: none.

### 2026-12-23 — Full-scale Global Model v2 as a binary-indexed SQLite model database
- Agent: supervisor (finished `sqlite-binary-model-db` after its worker hit a quota limit) + worker `full-oewn-units-sources`
- Changed: `packages/fluxiq/src/runtime/connections/binary-codec/**`, `packages/fluxiq/src/framework/persistence/automation/connections/model-db/**`, `tools/knowledge-trainer/{full-global/**,build-global-db-cli.ts,assemble-cli.ts}`, `packages/fluxiq/src/runtime/connections/knowledge-base/{compile,types}.ts`, `packages/fluxiq/src/runtime/connections/inference/builtins.ts`, `packages/fluxiq/src/runtime/connections/inspector-api/{model-db-source,index}.ts`, `apps/web/src/app/api/connections/{neighborhood,search}/route.ts`, `apps/web/src/app/(panel)/connections/**`, `apps/web/src/features/connections-inspector/**`.
- Why: The user asked for million-rule scale in a proper binary database instead of JSON text. Layers are separate files (`global-model.sqlite` read-only, `env-*.sqlite`, `workspace-*.sqlite` read-write WAL) behind one layered reader; payloads are binary BLOBs over a uint32 symbol table. Built from full Open English WordNet 2026 + domain-neutral Schema.org + units + UI/L1 rules at $0.00.
- Root cause fixed: the first build ran out of memory (4 GB). The step log showed download, parse, verify and SQLite write all under 750 MB; the in-memory planner's `compileKnowledgeBase` eagerly built every concept's transitive `is_a` closure. It is now computed on demand and memoized (`ancestorsOf`, `descendantsOf`), and the `is_a` built-in uses a reverse index instead of scanning every concept. No heap limit was raised.
- Validation: `node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts` -> `101365 facts, 80843 lexicon entries, 59 rules`, `68.8 MB`, `Static Verifier: ok (0 errors)`, lookup medians over 200 runs `factsForConcept=0.227 lexiconByTokens=0.144 isAByArg0=0.066 rulesByTriggers=0.322` ms, `5/5 PASS, median decision 1.617 ms, 0 LLM calls`; connections suites `114/114` parallel + `5/5` real-sql after the lazy-closure change.
- Known limits: the in-memory planner still reasons over rules plus core/UI/units knowledge; it does not yet query the SQLite database live for WordNet/Schema.org taxonomy (next integration step). Text search over the database is a `LIKE` scan (about 350 ms) and the first lookup after open loads the symbol table (about 0.5 s).
- Outcome: Accepted
- Follow-up: wire the planner's taxonomy and lexicon lookups to the layered database; add an indexed text search.

### 2026-12-23 — Zero-LLM Global Model v1 trained (Schema.org + OEWN) & 3D Web Debug Viewer + Plain-English Glossary shipped
- Agent: supervisor + workers `zero-llm-global-trainer`, `upgrade-3d-web-viewer`
- Changed: `tools/knowledge-trainer/{assemble-cli.ts,dataset-assembly/**}`, `packages/fluxiq/src/runtime/connections/global-model/{trained-v1.json,global-model-v1.ts,index.ts,tests/global-model-v1.test.ts}`, `packages/fluxiq/src/runtime/connections/inspector-api/default-model.ts`, `apps/web/src/features/connections-inspector/**`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 2 worker reports.
- Why: Built deterministic \$0.00 training scripts assembling official Schema.org + Open English WordNet into verified `FLUXIQ_GLOBAL_MODEL_V1` (571 facts, 123 lexicon entries, 25 L1 rules), wired it into the default Web Debug Viewer, upgraded `/connections` to an interactive 3D graph with node/edge discovery, and added Plain-English Predicate Translations + Syntax & Predicate Guide.
- Validation: `node --experimental-transform-types tools/knowledge-trainer/assemble-cli.ts` -> exit 0 (`571 facts, 123 lexicon, 25 L1 rules, 0 errors, 5/5 PASS`); `node scripts/structure-audit.mjs` -> `passed (0 violations)`; `node scripts/typecheck-changed.mjs` -> `0 errors`; Vitest across `global-model`, `inspector-api`, `dataset-assembly`, and `@fluxiq/web` (`connections-inspector` + API routes) -> all passing; pushed `exp/connections` to `origin/exp/connections` (`dev`/`main` untouched).
- Outcome: Accepted
- Follow-up: Await user interactive testing of the 3D `/connections` viewer and direction on next steps (no merge to `dev`/`main` without sign-off).

### 2026-12-23 — Phase 6 complete (`@fluxiq/sdk` fine-tuning API, external offline trainer & A/B benchmark suite)
- Agent: supervisor + workers `p6-sdk-knowledge-api`, `p6-offline-trainer-benchmark`
- Changed: `packages/sdk/src/{index,client}.ts`, `packages/sdk/src/knowledge/**`, `packages/sdk/src/{define/tests/define-fluxnode,client/tests/run-overrides,connection/tests/checked-client-settings}.test.ts`, `tools/knowledge-trainer/**`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 2 worker reports under `docs/working/symbolic-connections-engine-plan/reports/`.
- Why: Delivered client SDK knowledge-pack definition/diffing/teacher fine-tuning, external license-clean offline training gated by Core's Static Verifier, and reproducible 5-environment A/B benchmarks (0.845 ms median latency, 0 LLM calls, -57.1% chunk transfer evaluations, 0-decision Flow replay, 1 -> 0 -> 0 teacher cost decay).
- Validation: `node scripts/structure-audit.mjs` -> `passed (0 violations)`; `node scripts/typecheck-changed.mjs` -> `0 errors`; `pnpm --filter @fluxiq/sdk test` -> all passing; `pnpm exec vitest run tools/knowledge-trainer/tests/trainer.test.ts` -> `3/3 passed`; `node --experimental-transform-types tools/knowledge-trainer/cli.ts` -> exit 0; pushed `exp/connections` to `origin/exp/connections` (`dev`/`main` untouched).
- Outcome: Accepted
- Follow-up: Present final summary, Web Model Debug Viewer routes, and A/B benchmark report to user; await explicit human sign-off before any merge to `dev`/`main`.

### 2026-12-23 — Phases 3, 4, and 5 complete (Knowledge-Gap, Rule Induction/SQLite L2.5, Soar Chunking)
- Agent: supervisor + workers `p3-knowledge-gap-teacher`, `p4-learning-induction`, `p5-chunking-hierarchy`
- Changed: `packages/fluxiq/src/runtime/connections/{index.ts,knowledge-gap/**,learning/**,chunking/**}`, `packages/fluxiq/src/framework/persistence/automation/{index.ts,connections/**}`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 3 worker reports under `docs/working/symbolic-connections-engine-plan/reports/`.
- Why: Completed open-world knowledge-gap resolution with fail-closed probing and ref/secret-free teacher bridge, explainable LGG induction + counterexample specialization + L2.5 SQLite persistence, and Soar-style `MethodRule` chunking transferring across unseen environments (17 vs. 42 evaluations on Store B).
- Validation: `node scripts/structure-audit.mjs` -> `passed (0 violations)`; `node scripts/typecheck-changed.mjs` -> `0 errors`; `node scripts/vitest-groups.mjs --groups=parallel,real-sql` over `src/runtime/connections` and `src/framework/persistence/automation/connections` -> all passing; pushed `exp/connections` to `origin/exp/connections` (`dev`/`main` untouched).
- Outcome: Accepted
- Follow-up: Start Phase 6 (`@fluxiq/sdk` fine-tuning API, external offline trainer, and A/B benchmark report).

### 2026-12-23 — Phase 2 complete (Flow/Goal compilers, Symbolic FluxNode driver, Web Model Debug Viewer)
- Agent: supervisor + workers `p2-flow-goal-compiler`, `p2-fluxnode-adapter`, `p2-web-debug-viewer`
- Changed: `packages/contracts/src/fluxnode/spec/{definition,hash,tests/goal-spec.test}.ts`, `packages/fluxiq/package.json`, `tsconfig.base.json`, `packages/fluxiq/src/runtime/connections/{index.ts,goal-compiler/**,flow-compiler/**,adapter/**,inspector-api/**}`, `apps/web/src/app/api/connections/**`, `apps/web/src/app/(panel)/connections/**`, `apps/web/src/features/connections-inspector/**`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 3 worker reports under `docs/working/symbolic-connections-engine-plan/reports/`.
- Why: Completed FluxNode integration (replay-first, repeat/permission guards, Flow compilation, offline verification, cached `GoalSpec` compilation) and built the requested Web-Based Symbolic Model Debug Viewer with multi-dimensional graph/scatter views, individual fact/rule/chunk detail pages, and contrastive proof-tree inspection.
- Validation: `node scripts/structure-audit.mjs` -> `passed (0 violations)`; `node scripts/typecheck-changed.mjs` -> `0 errors`; Vitest across `@fluxiq/contracts` (`src/fluxnode/spec`), `fluxiq` (`src/runtime/connections`), and `@fluxiq/web` (`src/features/connections-inspector`, `src/app/api/connections/tests/routes.test.ts`, `src/tests/panel-tokens.test.ts`) -> all passing; pushed `exp/connections` to `origin/exp/connections` (`dev`/`main` untouched).
- Outcome: Accepted
- Follow-up: Start Phase 3 (Knowledge-Gap Engine & Symbolic-First / Teacher-LLM-on-Gap Bridge).

### 2026-12-23 — Phase 1 complete (Global Model v0, Grounder, Working Memory, Static Verifier, K3 Inference, Planner & 5-environment proof)
- Agent: supervisor + workers `p1-grounding-global`, `p1-memory-kb-verifier`, `p1-inference-planner`
- Changed: `packages/fluxiq/src/runtime/connections/{grounding,global-model,working-memory,knowledge-base,inference,planner}/**`, `packages/fluxiq/src/runtime/connections/index.ts`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 3 worker reports under `docs/working/symbolic-connections-engine-plan/reports/`.
- Why: Built the complete deterministic, zero-LLM symbolic reasoning stack (grounding, facts/observations/rules separation, Static Verifier, inspector graph projection, stratified K3 forward chainer, 8-dimension transparent scoring, Contrastive Proof Trees, and KnowledgeGap emission) and proved cross-environment generalization across all 5 synthetic environments using a single shared L2 pack.
- Validation: `pnpm --filter fluxiq exec vitest run src/runtime/connections` -> `15 passed (61/61 tests)`; `node scripts/typecheck-changed.mjs` -> `0 errors`; `node scripts/structure-audit.mjs` -> `passed (0 violations)` (verified independently by lead after aligning `l1-rules.ts` `child_of` and refreshing `docs/working/README.md`).
- Outcome: Accepted
- Follow-up: Start Phase 2 (FluxNode integration, Offline Engine + Flow compilation, cached NL->GoalSpec compiler, and Web-Based Symbolic Model Debug Viewer).

### 2026-12-23 — Phase 0 complete (guardrails, symbolic IR, settings/env flags, synthetic benchmarks)
- Agent: supervisor + workers `p0-contracts-ir`, `p0-settings-env-audit`, `p0-synthetic-benchmarks`
- Changed: `packages/contracts/src/connections/**`, `packages/contracts/src/connections.ts`, `packages/contracts/package.json`, `packages/contracts/src/index.ts`, `packages/contracts/src/settings/registry/**`, `packages/contracts/src/fluxnode/spec/options.ts`, `packages/contracts/src/environment-nodes/{attributes,definition}/**`, `packages/fluxiq/src/runtime/connections/{index.ts,benchmarks/**}`, `scripts/structure-audit/config.mjs`, `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`, and 3 worker reports under `docs/working/symbolic-connections-engine-plan/reports/`.
- Why: Established mechanically enforced zero-LLM boundary (`connections-zero-llm`), browser-safe symbolic IR + inspector contracts, layered settings/environment flags, and 5 diverse synthetic test environments for Phase 1–5 verification.
- Validation: `node scripts/typecheck-changed.mjs` -> `89 file(s) in 2 project(s), 0 error(s), 3.3 s`; `pnpm --filter @fluxiq/contracts exec vitest run src/connections src/settings src/fluxnode/spec src/environment-nodes` -> `44 passed (232/232 tests)`; `pnpm --filter fluxiq exec vitest run src/runtime/connections/benchmarks` -> `1 passed (7/7 tests)`; `node scripts/structure-audit.mjs` -> `0 violations` after refreshing `docs/working/README.md`.
- Outcome: Accepted
- Follow-up: Start Phase 1 (Global Model v0 + deterministic symbolic engine).

### 2026-12-23 — Final architecture locked after second consultant review
- Agent: supervisor
- Changed: `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`
- Why: Incorporated all user-approved updates: layered `@fluxiq/global-model` + client-dependent L2 packs, license-clean Schema.org/OEWN grounding + Facts/Rules/Observations split, multi-dimensional transparent scoring, Contrastive Proof Trees & Static Verifier, Symbolic-First + Teacher-LLM-on-Gap runtime economics, preserved existing runtime protections, and `@fluxiq/sdk` client fine-tuning support.
- Validation: `scripts/structure-audit/rules/working-docs.mjs` `update()` + `run()` -> 0 findings on `symbolic-connections-engine-plan.md` and `docs/working/README.md` (12 pre-existing baselined oversized docs elsewhere).
- Outcome: Accepted
- Follow-up: Present concise final plan and runtime/training LLM breakdown to user; await go-ahead to begin Phase 0.

### 2026-12-23 — Experimental branch setup & initial plan authored
- Agent: supervisor
- Changed: `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`
- Why: Cloned FluxIQ from `dev` (`3116b3266`), created isolated `exp/connections` branch (`merit.auto false`), audited Core architecture and LLM seams, formulated 8 initial design pushbacks, and authored the initial 7-phase plan.
- Validation: `scripts/structure-audit/rules/working-docs.mjs` `update()` + `run()` -> 0 findings on `symbolic-connections-engine-plan.md` and `docs/working/README.md`.
- Outcome: Accepted
- Follow-up: Completed second consultant review and locked final plan above.

---

## Open Questions

- None blocking Phase 0. Future phase-level tuning choices (exact numeric scoring formula weights, L2.5 promotion thresholds, and SDK fine-tuning CLI flags) will be proposed and validated with benchmarks in Phases 1, 4, and 6.
