# Symbolic Connections Engine (Experimental)

Status: Active
Status detail: Architecture plan and design pushbacks authored on `exp/connections` (branched from `dev` `3116b3266`); awaiting user sign-off on open design decisions before Phase 0 implementation.
Created: 2026-12-23
Last updated: 2026-12-23
Owner: Senior supervisor agent
Scope: Experimental zero-LLM, explainable symbolic reasoning, knowledge-gap acquisition, rule induction, and chunking engine inside FluxIQ Core (`exp/connections`), strictly isolated from `dev`/`main` until explicit human sign-off.
Paired document: none
Related: [AGENTS.md](../../AGENTS.md), [environments.md](../architecture/environments.md), [fluxnode-only-plan.md](./fluxnode-only-plan.md), [environment-definition-plan.md](./environment-definition-plan.md)

---

## Current State

**Planning complete on `exp/connections`; awaiting user sign-off before coding.**

- **Git isolation:** Cloned from `https://github.com/aidens113/FluxIQ` into `d:\FluxIQ_Connections_Experimental`. Local `dev` tracks `origin/dev` (`3116b3266`). Experimental branch `exp/connections` is branched from `dev` (`3116b3266`) with `git config merit.auto false`. Nothing has been pushed or merged to `dev` or `main`.
- **Codebase findings confirmed:**
  - Core already provides the hard symbolic substrate: `defineEnvironment` + typed `EnvironmentNode` graphs with weighted identity scoring and continuity (`packages/contracts/src/environment-nodes/`, `runtime/environment-nodes/`), deterministic `ExecutableFlow` execution (`engine/automation/`), Flow recordings + zero-LLM Offline State Engine (`framework/environments/offline/`, `service/answer-first/offline-engine/`), and fail-closed `lasting` / `lastingAct` permission & anti-double-act gates (`actTargets`).
  - All production LLM calls funnel through a single harness (`runAutomationStudioLlmHarness` at `service.ts:1373` -> `ModelProvider.runTask`), and `runAutomationStudioLlmEvidenceLoop` already takes a pluggable `decide(request)` callback plus a non-LLM speculative transition cache (`runtime/next-action-prediction/`).
- **Done:** Full architecture audit, explicit pushbacks against the consultant proposal, formal symbolic IR and engine design, and a 7-phase implementation plan (Phases 0–6).
- **Not done:** No runtime code written yet.
- **Next steps:**
  1. Review the 8 pushbacks and open decisions below with the user.
  2. Lock decisions in this document and begin Phase 0 (contracts, `connections-zero-llm` audit rule, and multi-environment synthetic benchmark harness).
- **Blockers:** Awaiting explicit user sign-off on the proposed pushbacks/changes before starting implementation.

---

## Design Pushbacks & Proposed Changes (Consultant Proposal vs. FluxIQ Vision)

Every deviation from the consultant's conversation is surfaced explicitly below for review rather than changed silently.

### 1. Domain-Neutral Core vs. "Website Knowledge Inside Core" (Hard Vision Conflict)
- **Consultant proposed:** Putting Level 2 "Website" knowledge (links navigate, forms accept inputs, buttons, DOM elements, product pages) inside FluxIQ Core.
- **Pushback:** Violates FluxIQ's binding rule (`AGENTS.md`, 2026-11-30): Core knows nothing of the web, DOM, browser, page, or click (enforced by `scripts/structure-audit.mjs` `web-vocabulary`).
- **Proposed change:** Keep the consultant's idea that Level 2 covers an *entire class of environment* ("websites in general", not one site), **but make Level 2 pluggable `KnowledgePack`s registered alongside `defineEnvironment`** (e.g. a downstream web-general pack, Android-general pack, desktop-general pack). Core owns only **Level 1 (Universal)** rules and the generic reasoning/learning engine. Also split persistent target-family learned rules into **Level 2.5 (Workspace / Scope-Family Learned Knowledge)** so app-specific discoveries neither pollute universal Level 2 packs nor vanish at task end.

### 2. "Zero Black Boxes" vs. The Semantic Grounding & Natural-Language Gap
- **Consultant proposed:** Zero LLMs at runtime, treating natural-language-to-goal translation as an optional minor footnote and assuming rules like `element.text matches "Coffee Mug"` will work broadly.
- **Pushback:** In symbolic AI (Soar, HTN, Cyc), the real bottleneck is **symbol grounding**: UI labels vary wildly (`"Add to Cart"`, `"Add to Bag"`, `"Buy Now"`, icon-only controls), and free-form English prose (`FluxNodeSpec.goal`) cannot be parsed reliably by brittle ad-hoc regexes.
- **Proposed change:**
  - Make a typed, formal **`GoalSpec`** (symbolic predicates, constraints, data extraction schemas, verifiable postconditions bound to `FluxNodeSpec.inputs`) the native input to the Connections Engine.
  - Keep natural-language-to-`GoalSpec` compilation strictly **outside** the symbolic runtime as an inspectable, cached pre-runtime compiler (developer-authored `GoalSpec`, deterministic grammar, or one-time offline LLM compile saved as static symbolic data).
  - Add an explicit, inspectable **`ConceptLexicon`** layer inside Knowledge Packs (e.g., deterministic normalized token/phrase/role tables mapping UI text/attributes to symbolic concepts like `concept:add_to_cart`), which external LLMs can bulk-generate offline and humans can audit—zero neural embeddings at runtime.

### 3. "Safe Experiments" & "Execution Budgets" vs. FluxIQ's Safety & No-Symptom-Cap Rules
- **Consultant proposed:** Letting the Knowledge Acquisition Engine run "permitted, reversible experiments" on unknown buttons and bounding exploration with execution budgets.
- **Pushback:**
  - Core cannot guess whether an unknown UI control is reversible (`"Submit"`, `"Confirm"` can mutate state, send messages, or spend money). FluxIQ's `environments.md` already establishes fail-closed `lasting` / `lastingAct` and `actTargets` safety.
  - `AGENTS.md` (t1056) forbids ending runs on arbitrary call/round counters ("no count of calls or rounds ends a run").
- **Proposed change:**
  - **Fail-closed probing:** Autonomous knowledge acquisition may ONLY probe actions declared non-lasting and explicitly `explorable: true` (or `returns: "data"` with `mutates: false`) on `defineEnvironment`. Any lasting or unknown-effect action requires offline recording replay, a sandboxed training harness, or `waiting_for_person` permission/demonstration.
  - **Offline-first hypothesis testing:** Always test candidate rules against Core's existing **Offline State Engine** and stored recordings *before* touching a live environment.
  - **Structural termination:** Stop exploration on state-space exhaustion (no unexplored safe actions or unvisited canonical state+goal pairs), cycle detection, clock `timeoutMs`, or user Stop—never an arbitrary hidden step cap.

### 4. "Avoid Numerical Confidence" vs. Noisy Real-World Environments
- **Consultant proposed:** Confidence-free discrete evidence grades only, avoiding numerical confidence.
- **Pushback:** Discrete evidence grades (`observed_fact`, `hypothesis`, `corroborated`, `validated`, `promoted`, `needs_refinement`, `refuted`) are vastly more explainable than black-box weights, **but** purely monotonic boolean logic collapses on real-world noise (one transient timeout or A/B-tested page would permanently refute a rule that worked 49 times, and without support counts you cannot distinguish 1 observation from 50 across 20 sites).
- **Proposed change:** Keep **discrete evidence grades** as the primary decision and promotion gate, backed by **explicit rational provenance counts** (`supportCount`, `distinctContextCount`, `logicalCounterexampleCount`, `environmentErrorCount`). Crucially, separate *environment/transport faults* (unsettled view, timeout, lost answer) from *logical counterexamples* (clean action execution yielding an unexpected post-state), and trigger rule specialization before refutation.

### 5. Build *Inside* FluxNodes, `defineEnvironment`, and the Offline Engine (Not Beside Them)
- **Consultant missed:** The conversation referenced "processing visual input" and spoke loosely of a parallel runtime beside FluxNodes.
- **Pushback:**
  - **Hard Rule (`AGENTS.md`):** *"FLUXNODES ARE THE ONLY WAY TO USE FLUXIQ CORE PERIOD."*
  - **Hard Rule (`AGENTS.md`):** *"the offline engine is never left out."*
  - **Hard Rule (`AGENTS.md`):** Clients handle inputs/outputs and send structured `EnvironmentNode` views; Core does no pixel/screenshot/vision perception.
- **Proposed change:**
  - Wire the Connections Engine directly inside **FluxNode runs** via the unified 7-layer settings registry (`reasoner: "symbolic" | "llm"`), sharing FluxNode specs, scopes, secrets, `actTargets`, permission prompts, Flow recordings, and `ExecutableFlow` output.
  - Feed structured `EnvironmentNode` graphs directly into Working Memory (bypassing LLM text-line rendering while still strictly stripping `ref` and `secret` values; clarify attribute visibility via an explicit `exposeToReasoner` or existing attribute declarations).
  - Keep **compiled `ExecutableFlow`s** as the fast replay artifact: Connections solves, generalizes, repairs, and compiles verified traces into Flows and reusable `MethodRule` chunks.

### 6. Tame Hypothesis-Space Explosion With a Constrained, Stratified Rule IR
- **Consultant proposed:** General ILP + Soar chunking + HTN planning + Knowledge Acquisition + 10,000 LLM-generated rules all at once.
- **Pushback:** Unrestricted First-Order Logic / unconstrained ILP suffers catastrophic search blowup and undecidable termination.
- **Proposed change:** Restrict Core's IR to a **typed, stratified Datalog/Production + STRIPS/HTN subset** with three crisp rule kinds (`FactRule`, `TransitionRule`, `MethodRule`) plus `ConceptLexicon`. Stratified `FactRule`s guarantee polynomial evaluation and termination; typed `TransitionRule`s make Plotkin's Least General Generalization (anti-unification) tractable and fast. Stage delivery in 7 verifiable phases instead of a big-bang rewrite.

### 7. Contrastive Explainability + Static Knowledge Verifier
- **Consultant noted:** Thousands of interacting rules can still become hard to understand.
- **Proposed change:** Add two first-class components from Phase 1:
  - **Contrastive `ProofTree`:** Every decision records not just *why* the winning rule fired (rule ID, tier, bindings, facts, provenance grade), but *why competing candidate rules did not fire* (failed precondition, lower precedence, refuted/blocked).
  - **Static Knowledge Verifier:** Runs on every `KnowledgePack` load and before any learned rule promotion—checks type validity against `EnvironmentDefinition`, `FactRule` dependency acyclicity (stratification), overlapping conflicting `TransitionRule`s, and dead/subsumed rules.

### 8. Coexistence on `exp/connections` vs. Immediate Rip-Out of `runtime/llm/`
- **Decision to confirm:** Keep `runtime/llm/` intact on `exp/connections` behind `reasoner: "llm"` while enforcing a strict **`connections-zero-llm` structure-audit rule** forbidding any file under `runtime/connections/` or `@fluxiq/contracts/connections` from transitively importing `runtime/llm` or `runtime/models`.
- **Why recommended:** Enables direct apples-to-apples A/B benchmarks on identical FluxNodes and environments (symbolic speed/\$0 cost/generalization/explainability vs. LLM baseline) without breaking the monorepo, while mechanically proving zero LLM usage in the symbolic runtime. Existing `runtime/next-action-prediction` stays untouched on the LLM side while its pure signature/template/safety lessons inform `runtime/connections/`.

---

## Target Architecture

### Non-Negotiable Invariants (Mechanically Enforced)

1. **Zero black-box execution (`connections-zero-llm` audit rule):** `packages/contracts/src/connections/` and `packages/fluxiq/src/runtime/connections/` have zero static or dynamic imports of `runtime/llm`, `runtime/models`, or external model SDKs.
2. **Domain-neutral Core (`web-vocabulary` audit rule):** Zero web/DOM/browser/selector vocabulary in Core's connections contracts, engine, or tests. Website-general knowledge ships as an external/downstream `KnowledgePack`.
3. **FluxNode-only entry (`engine-entry` audit rule):** Symbolic runs start exclusively through FluxNode runs (`service/fluxnode/`), honoring scope, secrets, lasting-act gates, and settings overrides.
4. **Offline engine always engaged:** Every symbolic exploration or repair run records `EnvironmentView` + action transitions and validates compiled Flows / candidate rules through Core's Offline State Engine unless explicitly disabled by user setting.
5. **Deterministic snapshot replay:** Given identical `(WorkingMemorySnapshot, KnowledgeBaseVersion, GoalStack, History)`, the engine returns the exact same `(Decision, ProofTree)` bit-for-bit.

### Four-Tier Knowledge Hierarchy

| Tier | Scope | Owner / Storage | Examples |
| --- | --- | --- | --- |
| **L1 — Universal** | Every environment | Built into `packages/fluxiq/src/runtime/connections/l1/` | Tree relations (`parent`, `child`, `sibling`), state diffs (`node_added`, `attr_changed`, `context_changed`), affordance checking, goal satisfaction, cycle detection, knowledge-gap triggers |
| **L2 — Environment Class** | Category of environment (e.g., all websites, all Android apps, all desktop GUIs) | Pluggable `KnowledgePack` registered with `defineEnvironment` (authored or offline-trained) | Interactive control concepts, navigation transitions, form-entry patterns, list/pagination patterns, auth-gate patterns, `ConceptLexicon` synonym tables |
| **L2.5 — Workspace / Scope Family** | Learned across runs in one project / app family | Persisted in `.fluxiq/domains/<domainId>/connections/` (SQLite) | Validated app-specific `TransitionRule`s, refined constraints, compiled `MethodRule` chunks; promotable to L2 after cross-environment validation |
| **L3 — Task & Run** | Single FluxNode run | Ephemeral per-run `WorkingMemory` | Current `EnvironmentView` facts, `GoalSpec` bindings & inputs, active subgoal stack, action history, run-local hypotheses |

Precedence order (deterministic): `L3 > L2.5 > L2 > L1`, then evidence grade (`observed_fact > promoted > validated > corroborated > hypothesis`), then precondition specificity (count of bound constraints), then stable lexicographic rule ID.

### Symbolic Representation (`@fluxiq/contracts/connections`)

- **Three-Valued Truth (`TruthValue`):** `"true" | "false" | "unknown"` under Kleene strong K3 logic (`AND`, `OR`, `NOT`). Absence of a fact yields `"unknown"`, never `"false"`.
- **Fact (`SymbolicFact`):** `{ predicate: string; args: readonly FactTerm[]; truth: TruthValue; source: FactSource; provenance: FactProvenance }`, where `FactTerm` is a typed literal, Core `EnvironmentNode` ID, or variable (`$var`).
- **Concept Lexicon (`ConceptLexiconEntry`):** Declarative, inspectable mapping from normalized attribute/role patterns to symbolic concepts (e.g. `concept("confirm_action")` matched via normalized label tokens + role + offered actions). Zero embeddings or opaque scorers.
- **Three Rule Kinds:**
  1. **`FactRule` (Stratified Inference):** `WHEN <fact/attr/relation patterns> -> ASSERT <derived fact>` (strictly acyclic dependency graph across strata).
  2. **`TransitionRule` (Action Effect / STRIPS Operator):** `WHEN <preconditions> DO <action(targetVar, paramBindings)> EXPECT <postStateDelta>` with explicit `safety: "read_only" | "reversible" | "lasting"`.
  3. **`MethodRule` (HTN Decomposition / Soar Chunk):** `GOAL <goalPattern> WHEN <guard> -> STEPS [<subgoal | action>...] VERIFY <postcondition>` retaining `derivedFromRules[]`, `derivedFromObservationIds[]`, `compiledFlowId?`, and expandable back to primitive proof steps.
- **Evidence Grade & Provenance (`RuleEvidence`):**
  - `grade`: `"observed_fact" | "hypothesis" | "corroborated" | "validated" | "promoted" | "needs_refinement" | "refuted"`.
  - `provenance`: `{ origin: "l1_builtin" | "pack" | "induced" | "chunked" | "human"; packId?; supportIds[]; distinctContextKeys[]; logicalCounterexampleIds[]; environmentFaultCount; lastValidatedAtMs }`.
- **Formal Goal (`GoalSpec`):** Typed symbolic target (`achieve_facts`, `extract_data`, `sequence`, `any_of`) bound to `FluxNodeSpec.inputs`, plus optional verifiable `postconditions`.

### Runtime Loop Inside a FluxNode Run

```text
FluxNode Run (reasoner: "symbolic")
  ├─ 1. Replay fast path: if valid saved ExecutableFlow exists and runs cleanly -> Done
  ├─ 2. Compile / bind GoalSpec (pre-runtime; no LLM inside loop)
  └─ 3. Symbolic Solve / Repair Loop (zero LLM calls):
        a. Working Memory ingests settled EnvironmentView (refs & secrets stripped) + computes StateDiff
        b. Stratified Forward Chainer evaluates FactRules (L1 -> L2 -> L2.5 -> L3) -> derived facts + ProofTree
        c. Goal Satisfaction Check:
             - "true"  -> Compile trace to ExecutableFlow + validate in Offline State Engine -> Done
             - "false" -> Record logical failure / trigger refinement
             - "unknown" -> Continue
        d. HTN / STRIPS Goal Resolver selects next Action or MethodRule decomposition (cycle-checked)
        e. If applicable action found:
             - Enforce FluxIQ lasting-act / scope / actTargets permission gate
             - Dispatch action through client gateway -> observe new EnvironmentView + StateDiff
             - Compare observed StateDiff vs. TransitionRule EXPECT:
                 * Match -> Record positive observation (update provenance)
                 * Mismatch -> Record logical Counterexample -> trigger Constraint Discovery
        f. If NO applicable action found (Knowledge Gap):
             - Knowledge Acquisition Engine classifies exact KnowledgeGap
             - Step 1: Query stored Flow recordings via Offline State Engine
             - Step 2: Run fail-closed safe read/navigation probe ONLY if environment marks action non-lasting & explorable
             - Step 3: Otherwise pause with `waiting_for_person` + explainable gap summary
        g. Post-run Learning & Chunking (offline, deterministic):
             - Run incremental LGG induction / constraint refinement on new observations
             - Validate every candidate rule against ALL stored recordings in Offline State Engine
             - Promote validated rules to L2.5; compile multi-step successes into MethodRule chunks
```

### Module Placement (Following `docs/architecture/code-structure.md`)

- `packages/contracts/src/connections/`: browser-safe schemas & parsers (`truth/`, `facts/`, `rules/`, `lexicon/`, `goals/`, `evidence/`, `packs/`, `proof/`, `gaps/`).
- `packages/contracts/src/settings/registry/`: add `reasoner` setting (`"llm" | "symbolic"`, default `"llm"` on `exp/connections` until promoted).
- `packages/fluxiq/src/runtime/connections/`:
  - `working-memory/`: `EnvironmentView` ingestion, indexed fact tables, `StateDiff` calculator.
  - `knowledge-base/`: L1 builtins, `KnowledgePack` loader, Static Verifier (types, stratification, conflicts, subsumption), rule indexer.
  - `inference/`: stratified K3 forward chainer with delta evaluation and `ProofTree` construction.
  - `planner/`: HTN/STRIPS goal resolver, precedence comparator, cycle detector, contrastive explanation builder.
  - `knowledge-gap/`: gap classifier, offline-recording lookup, fail-closed safe prober, person-question formatter.
  - `learning/`: typed anti-unification (LGG), counterexample-driven `WHEN`-guard specializer, offline-engine rule validator, Soar-style `MethodRule` chunker.
  - `flow-compiler/`: compiles verified symbolic action traces into `ExecutableFlow` graphs.
  - `adapter/`: bridges `runFluxNode` / `attempt/round.ts` into the symbolic loop without loading LLM harness/purse machinery.
- `packages/fluxiq/src/framework/persistence/automation/connections/`: SQLite store for L2.5 learned rules, observations, counterexamples, and chunks (tests marked `// @fluxiq-test-group real-sql`).
- `tools/knowledge-trainer/` (strictly outside `packages/`): external offline CLI using LLMs + synthetic environments to synthesize & statically validate L2 `KnowledgePack`s.

---

## Implementation Phases & Acceptance Gates

### Phase 0 — Guardrails, Contracts & Synthetic Benchmark Suite
- Add `connections-zero-llm` boundary rule in `scripts/structure-audit/config.mjs`.
- Create `@fluxiq/contracts/connections` (all core symbolic types, Zod parsers, canonical hashing) and add `reasoner` setting to the 7-layer settings registry.
- Build a provider-free multi-environment benchmark suite using `createTestEnvironmentClient` (5 distinct simulated environments sharing an abstract domain class—e.g. storefront/catalog/checkout, task board, settings panel, paginated directory, auth-gated portal—with deliberately varied labels, structures, and detours).
- **Acceptance:** `pnpm structure:check`, `node scripts/typecheck-changed.mjs`, and contract + benchmark fixture tests pass; importing `runtime/llm` from `runtime/connections` fails the audit.

### Phase 1 — Working Memory, Static Verifier, Inference & Goal Resolver
- Implement `working-memory/`, `knowledge-base/` (L1 universal rules + L2 pack loader + Static Verifier), `inference/` (stratified K3 forward chainer), and `planner/` (HTN/STRIPS resolver + cycle detection + contrastive `ProofTree`).
- **Acceptance:** Using ONE shared L2 pack (no per-app rules), the symbolic engine solves multi-step goals across all 5 synthetic environment variants with 0 LLM calls, median decision latency < 10 ms, bit-for-bit identical snapshot replay, and complete contrastive proof trees. Static Verifier rejects cyclic `FactRule`s, conflicting same-precedence `TransitionRule`s, and undeclared attribute references.

### Phase 2 — FluxNode Integration, Offline Engine & Flow Compilation
- Wire `reasoner: "symbolic"` into `runFluxNode` and `attempt/round.ts` so FluxNode runs execute symbolically with `budgetUsd: 0`, full secret/ref stripping, lasting-act permission gating, `actTargets`, and Flow recording capture.
- Implement `flow-compiler/` to emit `ExecutableFlow` drafts and validate them through Core's existing Offline State Engine (`offlineEngine: true`).
- **Acceptance:** End-to-end FluxNode runs pass offline validation, save Flows at `nodes/<name>`, replay on attempt 2 with 0 reasoning decisions, and refuse unpermitted lasting acts.

### Phase 3 — Knowledge-Gap Detection & Safe Knowledge Acquisition
- Implement `knowledge-gap/` (open-world `"unknown"` gap diagnosis, offline-recording search first, fail-closed safe probing strictly gated on non-lasting `explorable: true` actions, and `waiting_for_person` escalation for unknown/lasting controls).
- **Acceptance:** Removing a rule or introducing an unexpected dialog/auth screen triggers explicit `KnowledgeGap` detection and recovery; probes NEVER execute a lasting or unannotated action; cycle detection terminates cleanly when no safe evidence exists.

### Phase 4 — Explainable Rule Induction & Counterexample Specialization
- Implement `learning/` incremental typed anti-unification (LGG), counterexample-driven `WHEN`-guard refinement, environment-fault vs. logical-counterexample separation, offline-engine validation across all stored recordings, and L2.5 SQLite persistence.
- **Acceptance:** From 3 positive observations across distinct items, the engine induces a generalized `TransitionRule` with exact provenance; 1 logical counterexample (e.g. login redirect) refines its `WHEN` guard instead of thrashing; 1 transient transport error does NOT refute a validated rule; spurious over-generalizations are rejected by held-out offline recordings.

### Phase 5 — Soar-Style Chunking & Hierarchical Composition
- Implement `MethodRule` chunk compilation from verified multi-step traces, chunk generalization across inputs, chunk reuse in the planner, and full proof-tree drill-down expanding any chunk back to its primitive supporting rules and observations.
- **Acceptance:** A multi-step workflow (e.g. locate -> inspect -> add -> verify) compresses into 1 reusable `MethodRule` chunk that transfers to an unseen environment variant, reducing decision evaluations measurably while preserving complete expandable derivation traces.

### Phase 6 — External Offline Knowledge Trainer & Cross-Website A/B Proof
- Build `tools/knowledge-trainer/` (outside `packages/fluxiq`) to generate, statically verify, and offline-test L2 `KnowledgePack`s using external LLMs + synthetic environments.
- Validate a general web-browser L2 pack in the downstream web extension repository against multi-site fixtures, and produce an A/B report comparing `reasoner: "symbolic"` vs. `reasoner: "llm"` on latency, cost (\$0.00 runtime), generalization rate, failure diagnosability, and rule-base size.
- **Acceptance:** Complete A/B benchmark report ready for human merge review; zero automatic merge or push to `dev`/`main`.

---

## Risks & Failure Modes

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| **Symbol grounding brittleness** on unseen wording/UI layouts | High | `ConceptLexicon` synonym tables (offline-generated, auditable), structural/relational `FactRule`s (not just text matching), and explicit `KnowledgeGap` -> `waiting_for_person` fallback instead of silent wrong clicks |
| **Hypothesis-space explosion** during rule induction | Medium-High | Typed predicates only, incremental update scoped to affected action/node signatures, complexity bound (max literals per rule, registered in `bounds-register.json`), offline-engine counterexample pruning |
| **Rule-base sprawl & hidden interactions** at 1,000+ rules | Medium | Static Verifier (stratification + conflict + subsumption checks), strict deterministic precedence order, contrastive `ProofTree` showing why losers did not fire |
| **Unsafe autonomous probing** during knowledge acquisition | High if unguarded | Fail-closed gate requiring explicit non-lasting + `explorable: true` declaration from `defineEnvironment`; offline recordings searched before any live probe |
| **Accidental scope leak into `dev`/`main`** | Low | `exp/connections` branch + `git config merit.auto false` + human sign-off required before any merge or push to `dev`/`main` |

---

## Work Ledger

### 2026-12-23 — Experimental branch setup & architecture plan authored
- Agent: supervisor
- Changed: `docs/working/symbolic-connections-engine-plan.md`, `docs/working/README.md`
- Why: Cloned FluxIQ from `dev` (`3116b3266`), created isolated `exp/connections` branch (`merit.auto false`), audited Core architecture and LLM seams, formulated 8 explicit design pushbacks against the consultant proposal, and authored the 7-phase Symbolic Connections Engine plan.
- Validation: `scripts/structure-audit/rules/working-docs.mjs` `update()` + `run()` -> 0 findings on `symbolic-connections-engine-plan.md` and `docs/working/README.md` (12 pre-existing baselined oversized docs elsewhere; full `structure-audit.mjs` requires `pnpm install` for `typescript` in this fresh clone).
- Outcome: Accepted
- Follow-up: Present pushbacks, open decisions, and phased plan to user for sign-off before Phase 0 implementation.

---

## Open Questions

1. **Coexistence vs. hard rip-out of `runtime/llm/` on `exp/connections` (Pushback #8):** Approve Option A (recommended: keep `runtime/llm/` behind `reasoner: "llm"` for A/B benchmarking while mechanically enforcing zero LLM imports inside `runtime/connections/` via `connections-zero-llm` audit rule), or prefer Option B (immediate hard deletion of `runtime/llm/` on this branch)? Owner: user.
2. **Attribute visibility for the symbolic reasoner (`defineEnvironment`):** Should Core's symbolic engine read *all declared non-secret attributes* of `EnvironmentNode` (including structural ones marked `showToModel: false` that were only hidden to save LLM tokens, while still strictly hiding `ref` and `secret`), or should `EnvironmentNodeAttributeDeclaration` add an explicit `exposeToReasoner?: boolean`? Recommended: read all declared non-secret attributes by default (with `exposeToReasoner: false` opt-out) since symbolic rules benefit from clean structural attributes without token cost. Owner: user.
3. **Natural-language `FluxNodeSpec.goal` compilation boundary (Pushback #2):** Confirm whether `FluxNodeSpec` on `exp/connections` should add an optional native `goalSpec: GoalSpec` field (100% pure symbolic, zero LLM anywhere) alongside an explicit external/cached NL-to-`GoalSpec` pre-compiler for legacy string `goal`s. Owner: user.
4. **Relationship to `runtime/next-action-prediction`:** Confirm keeping `next-action-prediction` untouched on the LLM path for A/B testing while reusing its pure state-signature / template-binding patterns inside `runtime/connections/`. Owner: user.
5. **Initial benchmark domain for Phases 0–5:** Recommended: start with 5 domain-neutral synthetic environments via `createTestEnvironmentClient` (covering shopping/catalog, form submission, auth redirect detour, paginated data extraction, and multi-step list triage) before wiring a downstream general-web L2 pack in Phase 6. Confirm or specify preferred test scenarios. Owner: user.
