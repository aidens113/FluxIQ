# Consultant Brainstorming Critique & Unified Master Roadmap

- **Brief:** `consultant-critique-and-roadmap-architect`
- **Role / Track:** Gemini track, `worker-heavy` (Gemini 4 Neon, high effort)
- **Date:** 2026-12-24
- **Branch Context:** `exp/connections` (read-only analysis; no source, test, shared doc, DB, or git mutations)

## Outcome

**Done.** Completed a candid, code-grounded technical critique of Sections A–G of the external consultant brainstorming transcript against FluxIQ Core's binding rules and implemented architecture, plus a dependency-ordered unified master roadmap harmonizing all five active plans (`symbolic-connections-engine-plan.md`, `connections-search-performance-plan.md`, `global-knowledge-expansion-plan.md`, `environment-definition-plan.md`, and `fluxnode-only-plan.md`).

---

## Executive Summary

The consultant transcript mixes **genuinely strong architectural instincts** (change-driven perception, keeping transient entity state separate from learned knowledge, separating camera vs. object motion via sparse flow in 2.5D rather than jumping straight to full SLAM, studying Soar's swamping bottleneck and Popper's constraint-driven ILP, and staged offline-to-online knowledge layering) with **five direct violations or blind spots relative to FluxIQ Core's actual rules and built code**:

1. **Pixel/vision/perception leakage into Core** violates the binding user rule (2026-12-02) that clients own inputs/outputs and Core automates only standardized `EnvironmentNode`s.
2. **Duplicate identity engine** ignores FluxIQ Core's already-built generalized point-scoring `EnvironmentNodeIdentity` system and `working-memory` deterministic ID minter.
3. **Unconstrained hover/click affordance probing** conflicts with FluxIQ's fail-closed `explorable: true` non-lasting gate (`validateEnvironmentActions` + `isSafeExplorableCall`).
4. **"No Flow was generated"** directly contradicts the hard user rule (2026-11-30) requiring the Offline State Engine and FluxIQ's already-built `flow-compiler` (which turns verified symbolic traces into zero-decision `ExecutableFlow`s).
5. **3-layer knowledge model, naive continuous recording, and glossed-over symbolic AI bottlenecks** omit FluxIQ's already-built `l2_5_workspace` layer, underestimate PII/storage/self-poisoning risks and dataset noise/licensing, and leave unsolved Soar's utility/swamping problem, symbol grounding under ambiguity, and continuous 20–60 Hz control vs. discrete symbolic planning.

**Core architectural verdict:** Adopt the consultant's **perceptual, 2.5D, and dataset ideas strictly inside Client / Environment Adapters and external offline trainers**, never inside Core. Keep Core strictly domain-neutral over `EnvironmentNode`s, abstract spatial/2.5D/temporal/causal IR, macro-skill calls, layered symbolic reasoning (`L1 -> L2 -> L2.5 -> L3`), `ExecutableFlow` compilation, and the Offline State Engine.

---

## 1. Point-by-Point Verdict Table (Sections A–G)

Verdict vocabulary:
- **Adopt:** Fits FluxIQ's rules and fills a real gap cleanly (still placed in its proper owner layer).
- **Adapt:** Sound core idea, but must be reshaped to fit Core/Client boundaries, existing engines, or safety invariants.
- **Pushback / Reject:** Contradicts a binding user rule, duplicates built Core infrastructure with conflicting semantics, or is unrealistic/unsafe as proposed.

| Sec | Consultant Proposal | Verdict | Proper Owner | Engineering Reason & Existing FluxIQ Asset |
| --- | --- | --- | --- | --- |
| A | 3-layer visual perception engine (primitives → persistent visual entities → symbolic grounding) | **Adapt** | Layers 1–2: **Client Adapter**; Layer 3: **Core** | Core must not handle pixels, screenshots, or perception (user rule 2026-12-02). Layers 1–2 run in a pixel-based client adapter and emit `EnvironmentNode`s via `defineEnvironment`; Layer 3 is already FluxIQ's `grounding/` + `working-memory/` + `inference/`. |
| A | DXGI Desktop Duplication dirty/move rects + GPU tile diffs | **Adopt (Client-only)** | **OS/Desktop/Game Client Adapter** | Strong engineering optimization for Windows pixel-only capture (no wasted full-frame reprocessing). Zero place in Core or browser-safe contracts; emit only changed/stabilized node deltas across `@fluxiq/sdk`. |
| A | Color histograms, edge signatures, XFeat/ORB local descriptors, OCR inside a Core `VisualEntity` engine | **Pushback / Reject (in Core)**; **Adapt (Client-only)** | **Client Adapter** | Putting descriptors/OCR/histograms in Core violates the pixel/perception boundary and duplicates Core's identity engine. Valid *inside* a pixel-only adapter as internal tracking features, with raw descriptors never sent to Core (or marked `showToModel: false` + `exposeToReasoner: false` if ever summarized). |
| A | `<100 ms p95` incremental perception budget | **Adapt** | **Client Adapter** (Core stays `<2 ms`–`<10 ms`) | Reasonable budget for client-side visual diff/OCR/entity extraction on desktop apps (too slow for 3D games, which need 16–50 ms locally). Do *not* apply 100 ms to Core: FluxIQ's symbolic decision median is already `0.85–1.58 ms`, and indexed DB lookup target is `<2 ms`. |
| B | Autonomous safe hover/click probing on unknown visual entities to infer affordances | **Pushback / Reject** (as unconstrained); **Adapt** (fail-closed) | **Core `knowledge-gap/` + Client declarations** | Unknown clicks can delete data, charge cards, log out, or fire irreversible acts; even hovers can mutate state (mark read, telemetry, focus traps). Only actions explicitly declared `explorable: true` with no `lasting` and no `consequences` pass `isSafeExplorableCall`. |
| B | `BEFORE / ACTION / AFTER` experience records generalized across sites/apps | **Adopt** | **Core `learning/` + `adapter/` + Flow recordings** | Already aligned with FluxIQ's `ObservedTransitionSample`, `ViewStateDiff`, `SymbolicRecordedStep`, typed LGG anti-unification (`anti-unify.ts`), and Offline Engine Flow recordings. |
| C | Separate raw visual buffer (layer 1) & perception working memory (layer 2) | **Adapt** | **Client Adapter** | Ephemeral ring buffers and candidate-detection scratchpads belong inside the client adapter process (never serialized over `@fluxiq/sdk` or stored in Core). |
| C | Persistent visual entity graph updated in place (`Candidate → Tracked → Established → Archived`) with hard memory budgets | **Adapt (split timescales)** | Fast tracking: **Client Adapter**; Semantic identity & diff: **Core** | Frame-to-frame lifecycle/hysteresis at 30–60 Hz MUST stay in the client adapter to avoid flooding Core. Once emitted as `EnvironmentNode`s, Core already mints deterministic IDs, matches across visits via `EnvironmentNodeIdentity`, marks invisible nodes via `hidden?: true`, and computes `ViewStateDiff`. |
| C | Goal-directed perception (focus compute on goal-relevant regions) | **Adopt** | **Core emits hint; Client schedules compute** | Useful optimization for expensive OCR/VLM fallback in visual adapters. Core can pass read-only attention hints via the run context without taking ownership of perception — while honoring FluxIQ's rule that preview/attention limits never truncate complete required source reads. |
| C | Keep transient entity graph strictly separate from learned knowledge graph | **Adopt** | **Core (already built)** | Matches FluxIQ's already-implemented Three-Way Separation: ephemeral `WorkingMemoryState` Observations/`ViewStateDiff` (per run) vs. immutable shared `Facts/Taxonomy` + `Rules` (L1/L2/L2.5). |
| D | Avoid full 3D reconstruction / SLAM initially | **Adopt (for game/2.5D adapters)** | **3D Game / Camera Client Adapter** | Pragmatic engineering: full SLAM is brittle and overkill for many interactive 3D games and mobile AR views. |
| D | Sparse optical flow (Lucas-Kanade) separating camera motion from independent object motion | **Adopt (Client-only)** | **3D Game / Camera Client Adapter** | Classic, fast, low-cost computer vision signal for pixel-only 3D adapters. Client converts result into abstract node attributes (e.g., `motionFrame`, `relativeVelocityBucket`, `apparentScaleDelta`) — never raw flow vectors in Core. |
| D | 2.5D world state (screen pos, apparent size, ordinal depth `fg/mg/bg`, camera vs. world motion) | **Adapt** | Representation: **Client emits**; Abstract relations: **Core IR** | Drop pixel coordinates and "screen" terminology from Core. Adapt as domain-neutral qualitative spatial/kinematic predicates in Core's future ontology (`ordinal_depth`, `occludes`, `apparent_scale_trend`, `camera_relative` vs. `world_independent`) populated by any spatial client. |
| D | Closed-loop action transitions (`forward 150ms → target apparent size increased → closer`) | **Adapt** | Loop execution: **Client Macro-Skill**; Transition model: **Core** | Core cannot run 20–60 Hz motor loops directly (IPC + discrete planner mismatch). Core learns qualitative effect rules over **macro-skills** (e.g., `approach(target)` or bounded pulse actions declared in `defineEnvironment`), while the client executes closed-loop control. |
| E | Standardized episode format (`before / action / after / result`) | **Adopt** | **Core contracts + Offline Trainer** | Already matches `ObservedTransitionSample` and `OfflineFlowRecording` — extend additively for qualitative spatial/temporal deltas and macro-skill outcomes. |
| E | Public datasets: WebLINX, Mind2Web, AITW, GUI Odyssey, RICO, VideoCUA, MineRL, MineDojo | **Adapt (heavily filtered, offline L2 only)** | **`tools/knowledge-trainer/` (outside `packages/`)** | Never enter `l1_global` Core. Each is domain-specific, noisy, schema-incompatible, and has distinct commercial/academic licensing. MineDojo YouTube videos lack ground-truth action labels; treat strictly as external offline L2 adapter training/benchmark inputs after license audit. |
| E | Privileged ground-truth data (DOM, a11y, game coords) for offline training labels vs. screen-only runtime | **Adapt** | **Client-adapter offline training** | Good supervision trick for training *visual client detectors* offline. Push back on "screen-only runtime" as a universal mandate: whenever structured DOM/a11y/game-state APIs exist, use them natively — they are cheaper, cleaner, safer, and expose `secret` flags structurally. |
| E | Permanent opt-in human + bot recorder with PII redaction | **Pushback / Reject** (as Core/default feature) | Optional **separate external tooling repo** | Storage explosion, irreversible visual PII/compliance risk, noisy human jitter, and bot self-poisoning loops. FluxIQ intentionally records **per-Flow exploration/repair snapshots** with structural `secret` stripping and deletion on redesign (user rule 2026-11-30). |
| F | Study Soar (working/procedural/semantic/episodic memory, chunking/EBL) | **Adopt** | **Core `chunking/` + future `knowledge-base/`** | Already partly built: `MethodRule` trace-to-chunk compiler (`compile-chunk.ts`, `expand-chunk.ts`, `execute-chunk.ts`) proved `-57.1%` rule evaluations (`18 vs. 42`) on Store A → unseen Store B transfer. Missing piece: **Soar's utility/swamping control**. |
| F | Study Popper (ILP generate-test-constrain with negative examples) | **Adapt (bounded heuristic only)** | **Core `learning/`** | Full Popper assumes clean, deterministic, noise-free Horn logic and stalls under stochastic/partial observability. Keep FluxIQ's constrained 3-rule IR + typed LGG + fault/counterexample split; borrow Popper's *pruning constraints from failed hypotheses* to speed `specialize.ts`. |
| F | Neural-symbolic planning integration | **Adapt (strictly fenced)** | **FluxNode Orchestrator Boundary** | Zero neural/LLM imports inside `runtime/connections/` (mechanically enforced by `connections-zero-llm`). Neural models act only outside Core: client adapters (optional pixel-to-node), cached NL→`GoalSpec`, Teacher-LLM-on-Gap, and offline trainer. |
| G | Websites first, then expand to other environments | **Adopt (with neutrality check)** | **Downstream Web Extension repo** (L2) | Pragmatic validation order (Core's paired web extension already exists downstream), *provided* Core itself remains 100% web-free (`web-vocabulary` rule) and Core's synthetic suite continues testing non-web domains in parallel. |
| G | 3-layer knowledge architecture (`Global → Env/Client → Task/Flow`) with upward promotion | **Pushback / Adapt to 4-tier** | **Core (already built)** | FluxIQ already has a sharper **4-tier** stack (`l1_global → l2_environment → l2_5_workspace → l3_task`). Collapsing L2.5 loses workspace-learned rules when a run ends or pollutes universal L2 packs prematurely. |
| G | Unfamiliar store "Blue Ceramic Mug under $20" solved directly by runtime invoking FluxNode capability | **Adopt (the generalization path)** | **Core `planner/` + FluxNode** | Right goal for cold generalization on unseen apps using L1/L2 rules + `GoalSpec`. Already aligned with `reasoner: "symbolic"` entering through FluxNode runs. |
| G | Claim: *"No Flow was generated. No LLM needed."* | **Pushback / Reject** | **Core `flow-compiler/` + Offline Engine** | Directly contradicts the hard Offline Engine rule (2026-11-30) and throws away `reasoningDecisions: 0` deterministic replay and regression verification. Also overstates "no LLM needed" unless `GoalSpec` is native/cached and every UI pattern is already in L1/L2/L2.5. |

---

## 2. Major Pushbacks & Architectural Corrections

### 2.1 Boundary Violation Risk: Pixels, Web, and Games Stay Out of Core

Binding user rules in [AGENTS.md](../../../../AGENTS.md) are unambiguous:
- **2026-11-30:** Core knows nothing of pages, sites, browsers, DOM, selectors, clicks, or scrolls (`web-vocabulary` audit rule).
- **2026-12-02:** *"the point is that devs/official client handle tthe inputs and outputs (via client) and we handle that automation in core with what is presented via a standardized data structure (environment nodes for instance)"* — stated specifically while rejecting screenshot-based detection in Core.
- **2026-12-02:** No backward compatibility shims or legacy readers.

The consultant's visual perception engine (DXGI, GPU tile diffs, histograms, edge signatures, XFeat/ORB, OCR, Lucas-Kanade optical flow, 2.5D depth inference) blurs perception into Core. **The clean seam is non-negotiable:**

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ CLIENT / ENVIRONMENT ADAPTER (own repo, e.g. Web, Desktop, Mobile, Game)│
│  • Input perception: DOM/a11y OR DXGI + tile diffs + OCR + XFeat + LK   │
│  • High-frequency tracking (30–60 Hz): Candidate→Tracked→Established    │
│  • Private `ref` table + structural secret omission before leaving host │
│  • Low-latency motor/closed-loop controller for macro-skills (20–60 Hz) │
│  • Action executor + settled/data/view reporting                        │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ defineEnvironment + @fluxiq/sdk
                                │ EnvironmentView (sanitized nodes + attrs)
                                │ Action / Macro-Skill Calls (nodeId + params)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ FLUXIQ CORE (domain-neutral, zero LLM inside runtime/connections/)      │
│  • Generalized EnvironmentNode point-scoring identity engine            │
│  • WorkingMemory (ref WeakMap, secrets stripped, exposeToReasoner gate) │
│  • Grounder + Stratified K3 Inference + Layered KB (L1/L2/L2.5/L3)      │
│  • Abstract IR: spatial/topological, ordinal 2.5D, temporal, causal     │
│  • Planner + Contrastive Proof Trees + KnowledgeGap + fail-closed probe │
│  • Learning (LGG + fault/counterexample split) + Soar-style Chunking    │
│  • FlowCompiler → ExecutableFlow + mandatory Offline State Engine       │
│  • FluxNode-only entry, repeatPolicy, actTargets, lasting permissions   │
└─────────────────────────────────────────────────────────────────────────┘
```

**Secondary pushback on "screen-only runtime":** The consultant treats screen-only perception as the end goal even where structured interfaces exist. That is backwards for engineering economics and safety. Structured APIs (DOM, OS accessibility trees, mobile view hierarchies, game entity/telemetry APIs) provide exact labels, roles, states, and *structural* `secret` markings at a fraction of a millisecond with near-zero hallucination. Build visual perception adapters for **pixel-only environments** (canvas UIs, uninstrumented legacy desktop apps, remote desktops, black-box 3D games) — never downgrade structured environments to OCR just for philosophical purity.

---

### 2.2 Duplicate Identity Engine Conflict

The consultant proposes building a separate **Visual Entity Engine** that assigns and tracks persistent entity IDs across frames. **FluxIQ Core already owns node identity** (user rule 2026-11-30):
- [declaration.ts](../../../../packages/contracts/src/environment-nodes/attributes/declaration.ts) declares per-attribute `weight`, `compare`, `separators`, `showToModel` (default `true`), **`exposeToReasoner` (default `true` even when `showToModel: false`)**, `modelFormat`, and `state` (`true | "chosen"`).
- [compare.ts](../../../../packages/contracts/src/environment-nodes/compare.ts) already defines seven neutral comparators: `"exact" | "loose" | "text" | "path" | "set" | "pairs" | "bounds"`.
- [type.ts (identity)](../../../../packages/contracts/src/environment-nodes/identity/type.ts) defines `idFrom`, `sameNodeAt`, and `ambiguousWithin` (refuse rather than guess on close runner-ups).
- [node-id.ts](../../../../packages/fluxiq/src/runtime/connections/working-memory/node-id.ts) mints deterministic Core IDs (`n<short-hash>`) via `environmentNodeKeyDigest` solely from `environment.id` + non-secret, non-reference `identity.idFrom` attributes, and isolates client `ref` pointers in a `WeakMap` (`WORKING_MEMORY_REF_STORE`) so raw client handles never enter serialized state or observations.
- [node/type.ts](../../../../packages/contracts/src/environment-nodes/node/type.ts) already supports `hidden?: true` (kept internally, hidden from model view) and `secret?: readonly string[]`.

**How to reconcile without creating two competing identity engines:**
1. **High-frequency visual association stays 100% client-side:** XFeat/ORB descriptors, color histograms, optical-flow prediction, Kalman/SORT tracks, and `Candidate → Tracked → Established → Archived` hysteresis run at 30–60 Hz inside the client adapter so Core is never flooded at 60 FPS and never stores raw descriptors.
2. **Event-driven emission to Core:** When a node becomes `Established`, changes semantically, enters/exits visibility, or completes an action tick, the client emits a sanitized `EnvironmentView`.
3. **One identity ID space in Core:** Raw pixel descriptors are omitted (or if a client ever attaches a compact opaque tracking attribute like `trackKey`, declare it with `showToModel: false` — and `exposeToReasoner: false` if rules shouldn't branch on ephemeral track IDs). Core continues to own semantic `n<short-hash>` IDs and weighted cross-visit matching (`sameNodeAt` / `ambiguousWithin`). Never introduce a parallel `VisualEntity` ID namespace inside Core.
4. **Honest existing subtlety:** `working-memory/node-id.ts` uses `idFrom` + collision counter for deterministic in-run IDs, while `EnvironmentNodeIdentity`'s weighted scoring matches saved targets across visits (`flow-compiler` uses `EnvironmentNodeIdentityRecord`). Visual/game adapters should supply stable semantic attributes (label/OCR text, role, parent container, qualitative zone, `bounds` when appropriate) rather than volatile pixel coordinates in `idFrom`, or deterministic hashing will churn IDs on every camera pan!

---

### 2.3 Safety & Probing Pushback: Autonomous Hover/Click vs. Fail-Closed `explorable: true`

The consultant proposes probing unknown visual entities via autonomous `hover` and `click` experiments (`hover(entity_104) → appearance_change`, `click → navigation_transition`) as long as the run is "in an authorized context."

**In real software, games, and robotics, "authorized context" is far too coarse.** Clicking an unknown control in an authenticated app can delete records, send messages, submit payments, mutate settings, revoke tokens, or spend in-game currency. Even **hover** is not universally side-effect-free (it can mark notifications read, dismiss tooltips/menus, trigger focus loss, fire server telemetry, or in games initiate target-lock/aggro).

FluxIQ Core already enforces a strict **fail-closed** contract:
- [validate/actions.ts](../../../../packages/contracts/src/environment-nodes/definition/validate/actions.ts) throws `EnvironmentDefinitionError` at definition time if any action sets both `explorable: true` and `lasting !== undefined`.
- [action/type.ts](../../../../packages/contracts/src/environment-nodes/definition/action/type.ts) defaults `explorable` to `false` (and `speculative` to `false`).
- [safe-prober.ts](../../../../packages/fluxiq/src/runtime/connections/knowledge-gap/safe-prober.ts) (`isSafeExplorableCall`) allows an automatic probe **only** when all 6 checks pass:
  1. Action is declared in `environment.actions`.
  2. `explorable === true`.
  3. `lasting === undefined`.
  4. `consequences === undefined`.
  5. `environment.lastingAct` returns false without throwing.
  6. Params validate cleanly with no unprovided free-form arguments.
- Learned high-risk classifications (`global-knowledge-expansion-plan.md`, Phase 5) can only **maintain or raise** safety gates, never lower them.

**Correct adaptation:** Keep interaction-grounded discovery strictly inside FluxIQ's escalation ladder:
1. Check existing Flow recordings in the Offline State Engine first (`$0.00`, zero live side effects).
2. Run autonomous probes **only** via explicitly non-lasting, consequence-free `explorable: true` actions (e.g., an adapter-certified read-only inspect/query or guaranteed-benign hover on non-sensitive views).
3. For any unannotated, ambiguous, dynamic-consequence, or lasting action (such as an arbitrary unknown button click), **never auto-probe** — escalate to Teacher-LLM-on-Gap (still gated by lasting permissions) or pause as `waiting_for_person`.

---

### 2.4 "No Flow Was Generated" Pushback

The consultant's shopping example ("Blue Ceramic Mug under $20" on an unseen store) concludes: *"No Flow was generated. No LLM needed."*

**Push back directly on both halves of that claim:**
1. **"No Flow was generated" violates FluxIQ's design and hard rule.** Per [AGENTS.md](../../../../AGENTS.md) (user rule 2026-11-30), the Offline State Engine is *never* silently excluded: every FluxNode run that explores or repairs must record transitions and validate against the Offline State Engine (only a saved Flow running to completion with nothing to repair skips it). FluxIQ already built [flow-compiler](../../../../packages/fluxiq/src/runtime/connections/flow-compiler/index.ts) (`compileSymbolicTraceToFlow`, `verifyCompiledFlowOffline`, `replayCompiledSymbolicFlow` with `reasoningDecisions: 0`) and [adapter/driver.ts](../../../../packages/fluxiq/src/runtime/connections/adapter/driver.ts) (fail-closed `offlineEngine: true` gate + replay-first).
   - **What we should actually claim (strictly stronger!):** *First encounter* on an unseen store is solved directly by the symbolic planner invoking FluxNode actions via L1/L2/L2.5 rules (cold generalization, no pre-authored Flow required!). *Once verified*, Core **compiles that trace into a deterministic `ExecutableFlow`** (raw `ref`s and secrets stripped, targets stored as `EnvironmentNodeIdentityRecord`s) and validates it in the Offline State Engine so every subsequent run replays at native speed with **`reasoningDecisions: 0`**. When a site changes and breaks the Flow, symbolic reasoning repairs it, updates recordings (deleting replaced recordings with reason noted per user rule 2026-11-30), re-verifies offline, and recompiles. Throwing away Flow compilation throws away zero-decision replay, offline regression safety, inspectable diffs, and deterministic audits.
2. **"No LLM needed" requires an explicit caveat.** It holds **only** when:
   - `GoalSpec` is passed natively via `FluxNodeSpec.goalSpec` (otherwise a one-time cached NL→`GoalSpec` compiler runs at the orchestrator boundary), **and**
   - Every required UI/domain pattern on that unseen store is already covered by L1/L2/L2.5 rules and grounding vocabulary. Any novel pattern triggers a `KnowledgeGap` (and Teacher-LLM-on-Gap when `teacherOnGap: "auto"`).

---

### 2.5 3-Layer vs. 4-Layer Knowledge Architecture Alignment

The consultant presents a **3-layer knowledge hierarchy** (`Global → Environment/Client → Task/Flow`) plus a **4-layer memory stack** (`Raw Buffer → Perception Working Memory → Persistent Entity Graph → Learned Knowledge Graph`).

FluxIQ Core **already implemented** the sharper **4-tier knowledge stack** in [knowledge-layer.ts](../../../../packages/contracts/src/connections/scoring/knowledge-layer.ts) and [layered-db.ts](../../../../packages/fluxiq/src/framework/persistence/automation/connections/model-db/layered-db.ts) (strict precedence `L3 > L2.5 > L2 > L1`):

| Consultant Concept | FluxIQ Equivalent (Already Built) | Owner | Why FluxIQ's Split Is Better |
| --- | --- | --- | --- |
| Raw visual buffer | Client capture ring buffer | **Client Adapter** | Keeps pixels/frames completely out of Core. |
| Perception working memory | Client candidate tracker | **Client Adapter** | Keeps 30–60 Hz noise/flicker out of Core. |
| Persistent entity graph (session) | `WorkingMemoryState` + `ViewStateDiff` + `hidden?: true` | **Core (ephemeral `l3_task`)** | Avoids duplicate identity engines; keeps transient state cleanly separated from learned knowledge. |
| Task / Flow layer | `l3_task` + compiled `ExecutableFlow` | **Core (`l3_task` + Flow store)** | Run-local hypotheses stay isolated and discardable; verified runs compile to zero-decision Flows. |
| *(Missing in consultant model!)* | **`l2_5_workspace`** (`.sqlite`, read-write) | **Core persistence (`persistence/automation/connections/`)** | **Essential middle tier:** holds workspace/app-family induced `TransitionRule`s, counterexample-specialized guards, and `MethodRule` chunks. Without L2.5, task learnings either evaporate when `l3_task` ends or prematurely pollute shared `l2_environment` packs with tenant-specific quirks! |
| Environment / Client model | `l2_environment` (`KnowledgePack`, read-only) | **Client / Environment repo** | Domain-class patterns (websites, desktop, mobile, games) stay out of Core. |
| Global model | `l1_global` (`global-model.sqlite`, read-only) | **Core / `@fluxiq/global-model`** | Universal, domain-neutral taxonomy, lexicon, units, temporal/spatial/causal primitives. |

---

### 2.6 Continuous Recorder, Privileged Data & Public Dataset Realism

**Pushback on permanent opt-in human + bot recorder:**
1. **Storage & cost explosion:** Continuous video + frame deltas across real sessions generates gigabytes per user-hour with low marginal information density once UI states repeat.
2. **Privacy, consent & PII liability:** Heuristic pixel-level PII redaction fails routinely on partial scrolls, rotated text, avatars, autofill popups, credit-card digits, private DMs, and proprietary enterprise dashboards. By contrast, FluxIQ's structural `secret?: readonly string[]` contract prevents secret *values* from ever leaving the client in the first place.
3. **Noisy supervision & human jitter:** Human traces contain abandoned branches, misclicks, typos, hover drift, and idle waits.
4. **Bot self-poisoning feedback loops:** Recording an agent's own runs blindly and feeding them back into learning without strict `environment_fault` vs. `logical_counterexample` separation, Static Verifier checks, and held-out Offline State Engine gates amplifies spurious correlations and regressions.
5. **Existing disciplined design:** Core already keeps **per-Flow exploration/repair recordings** (event-driven snapshots + actions, secrets stripped, replaced recordings deleted on redesign). Any broader human+bot corpus collector belongs in a **separate, explicitly opt-in offline tooling repo** outside Core, triggered only on semantic events with human curation — never permanent continuous capture in FluxIQ runtime.

**Pushback on public datasets (all are offline L2 inputs, never L1 Core):**
- **MineDojo:** Built largely on YouTube gameplay videos **without ground-truth action labels** (pseudo-labels from inverse-dynamics models are noisy and Minecraft-specific). Unsuitable for direct symbolic transition-rule induction.
- **MineRL:** Minecraft-specific environment/API; useful only as an external game-adapter benchmark, never Core knowledge.
- **Mind2Web, WebLINX, AITW, GUI Odyssey, RICO, VideoCUA:** Heterogeneous action schemas, stale/broken DOMs vs. screenshots, noisy human trajectories, domain-specific vocabulary (web/Android), and **mixed commercial/non-commercial licenses**. Every dataset requires the same per-source license audit and domain-neutral/layer placement discipline FluxIQ applied in `global-knowledge-expansion-plan.md` (where FrameNet was explicitly held back pending commercial redistribution terms).

---

### 2.7 The Hardest Unsolved Symbolic AI Bottlenecks the Consultant Glossed Over

#### 1. The Utility / Swamping Problem (Soar's #1 Limitation — Already Visible in This Repo!)
Adding more rules, chunks, and facts makes retrieval and matching slower until match overhead destroys the speed advantage of symbolic planning (Doorenbos / Tambe / Newell's classic Soar chunk-swamping problem).

**This is no longer theoretical on `exp/connections`:**
- [connections-search-performance-plan.md](../../connections-search-performance-plan.md) documents that scaling L1 to 323,361 facts / 1,032,676 symbols pushed naive search to `1.35–2.17 s` (still `1.97–6.88 ms` warm p50 and `1.01–2.03 s` cold symbol stream even after FTS5 trigram optimization, missing the `<2 ms` gate).
- [global-knowledge-expansion-plan.md](../../global-knowledge-expansion-plan.md) explicitly notes the 5/5 benchmark still compiles only the **compact reasoning core**, *not* the 323k-fact SQLite database.

**Required architectural fix:** Before adding more facts or accumulating L2.5 chunks, enforce:
1. Predicate/goal/action **indexed lazy retrieval** (sub-ms, bounded fan-out, zero full-table JS materialization).
2. **Utility accounting** per `MethodRule` / learned `TransitionRule` (`matchCostNs`, `fireCount`, `successDelta`, `savedEvaluations`, `lastUsedMs`).
3. **Automatic pruning / demotion** of low-utility, dead, or shadowed rules (the Static Verifier already flags shadowed rules; extend with runtime utility telemetry).
4. **Hard retrieval budgets** per decision step with explicit `budget_exhausted` diagnostics in the Contrastive Proof Tree (no silent truncation).

#### 2. Symbol Grounding Under Ambiguity & Partial Observability
*"Blue Ceramic Mug" + "$18.50" ≤ "$20"* is the easy case because clean structured fields map directly to typed extractors. Grounding breaks down on:
- **Multi-number / deceptive pricing cards:** *"Was $39, Save $21 — $18.50/mo billed annually (+$9.99 shipping)"*.
- **Unlabeled icon-only controls** or purely visual affordances (drag handles, canvas widgets, custom game HUDs).
- **Ironic, idiomatic, or terse marketing copy** where lexical polarity misleads.
- **Occluded or partial views** (collapsed menus, virtualized lists, off-camera 3D objects).

**Required fix:** Never pretend pure lexicon/regex grounding solves open-world semantics. Pair (a) **multi-cue structural affordance evidence** (node role + sibling/parent relations + container context + post-action `StateDiff`), (b) **strict K3 `"unknown"` abstention** (never silently treat missing parse as `"false"`), and (c) **Teacher-LLM-on-Gap + human escalation** that compiles resolved patterns into verifiable L2/L2.5 rules.

**Popper / ILP caveat:** Popper works well on clean, deterministic, noise-free Horn background knowledge with exact positive/negative examples. Real UI and game environments violate those assumptions (partial observability, delayed/stochastic outcomes, dynamic state). Adopting Popper wholesale risks hypothesis explosion and brittle overfitting. Keep FluxIQ's constrained 3-rule IR + typed LGG (`anti-unify.ts`) + `environment_fault` vs. `logical_counterexample` split (`learning/types.ts`) + Offline Engine held-out gate; borrow Popper's *generate-test-constrain* pruning clauses strictly as a bounded helper inside `specialize.ts`.

#### 3. Continuous Real-Time Control vs. Discrete Symbolic Planning
A 3D game character or robot arm requires **20–60 Hz continuous control** (steering, yaw/pitch, velocity, force). Driving motor ticks step-by-step through a discrete symbolic planner breaks closed-loop stability (IPC/serialization jitter, continuous float churn breaking `stateSignature` caching and `repeatPolicy`, exponential plan horizons for simple navigation).

**Required architectural fix — Hierarchical Macro-Skills:**
- **Core (event-driven / ~0.2–5 Hz):** Plans over **discrete parameterized macro-skills** declared in `defineEnvironment` (e.g., `approach(targetNodeId, tolerance)`, `track(targetNodeId)`, `navigate_to(waypointId)`, `evade(hazardNodeId)`), reasoning only about preconditions, safety class, expected qualitative postcondition, and failure/recovery outcomes.
- **Client Adapter (20–60 Hz):** Executes the closed-loop controller locally (steering, PID, optical-flow servoing, obstacle reflex) and returns a discrete `EnvironmentView` + structured milestone result (`reached`, `blocked`, `occluded`, `target_lost`, `hazard_abort`, `timeout`).

#### 4. Ordinal Evidence Grades ≠ Calibrated Probabilities
[evidence-confidence.ts](../../../../packages/contracts/src/connections/scoring/evidence-confidence.ts) correctly labels `evidenceConfidenceScore` as an **ordinal heuristic** (`observed_fact: 1.0`, `corroborated: 0.9`, ..., `linguistic_hypothesis: 0.4`, `refuted: 0.0`), *not* a probability. Future visual/2.5D client adapters will emit genuine statistical detector confidences. Never multiply or mix ordinal evidence grades directly with visual probabilities without keeping them in separate named fields and calibrating against held-out observations.

---

## 3. Unified Master Roadmap (Reconciling All 5 Active Plans)

### Current Position Across the Five Plans (Verified 2026-12-24)

| Plan | Current Verified State | Remaining Unfinished Scope |
| --- | --- | --- |
| [environment-definition-plan.md](../../environment-definition-plan.md) | Phases 1 (`t1113`), restart reconcile (`t1119`), Phase 2 Unit 1 (`t1134`), Phase 2 Unit 2 web cutover (`t1156`, `fluxiq@0.89.0`, `2026-12-06`) merged on `dev` | Phases 3–4: remaining Core `Element*`/`runtime` renames & web-vocabulary cleanup |
| [fluxnode-only-plan.md](../../fluxnode-only-plan.md) | Phases A–C (`t1114`, `2026-12-01`) merged on `dev` | Follow-ups (`t1125`), Docs (Phase D), 7-layer Settings completion (Phase E; note `exp/connections` already added `reasoner` & `teacherOnGap`) |
| [symbolic-connections-engine-plan.md](../../symbolic-connections-engine-plan.md) | Phases 0–6, Global Model v1 (571 facts), 3D Web Debug Viewer, 5/5 synthetic benchmarks (`0.85–1.58 ms`, 0 LLM calls) complete on `exp/connections` | Downstream official web-extension L2 pack validation; live DB wiring into planner; human sign-off before touching `dev`/`main` |
| [global-knowledge-expansion-plan.md](../../global-knowledge-expansion-plan.md) | All 7 requested expansions normalized into `.fluxiq/models/global-model.sqlite` (323,361 facts, 215,009 lexicon entries, 59 rules, 27,618 Wikidata entities — ~8% below 30k anchor, 241.6 MB with FTS5 trigram) | Full-corpus planner wiring; semantic quality audit of corpus facts; 7 candidate next expansions (temporal, error/recovery, typed IDs, lifecycles, spatial/topology, multilingual, calibrated confidence) |
| [connections-search-performance-plan.md](../../connections-search-performance-plan.md) | Path map complete; partial FTS5 trigram fix cut warm search from `1.35–2.17 s` → `2–9 ms` (still misses `<2 ms` gate); cold symbol stream still `1.01–2.03 s` | Single covering search projection + eliminating cold 1M-symbol JS stream + landmark load `<250 ms` (feeds directly into `db-billion-scale-architect`!) |

### Dependency-Ordered Unified Roadmap (Parallelized Where Files Are Disjoint)

```mermaid
flowchart LR
  M0["M0: Reconcile Core Plans & License Gate"] --> M1["M1: Storage & Sub-ms Query Engine (DB)"]
  M0 --> M2["M2: Abstract IR + Macro-Skill Contracts"]
  M0 --> M3A["M3a: Downstream Web L2 Pack Validation"]
  M1 --> M3B["M3b: Live DB-Backed Planner + Utility/Pruning"]
  M2 --> M3B
  M2 --> M4["M4: High-Value Ontology Expansions"]
  M3B --> M4
  M3B --> M5["M5: Merge Gate to dev/main + Align Env/FluxNode Plans"]
  M3A --> M5
  M4 --> M6["M6: Non-Web Official Client Adapters (Desktop / Mobile / 2.5D Game)"]
  M5 --> M6
  M6 --> M7["M7: Opt-In Offline Dataset/Trainer Pipeline (External Repo)"]
```

| Phase | Owner Repo / Lane | Concrete Scope & Reconciled Plans | Hard Acceptance Gate | Parallel With |
| --- | --- | --- | --- | --- |
| **M0 — Governance, License & Doc Sync** | Core (`exp/connections`) | Resolve ConceptNet CC-BY-SA-4.0 vs. clean-license policy contradiction (see Open Questions); update stale `Current State` lines in `symbolic-connections-engine-plan.md` & `environment-definition-plan.md`; audit `exp/connections` divergence from `dev` (`3116b3266` vs. `cc5a79757`+); **wire `createSymbolicFluxNodeDriver` into the single FluxNode service entry** (`engine-entry` rule — verified zero callers currently exist in `packages/fluxiq/src` outside `runtime/connections/` and tests!). | Written user decision on license & branch merge plan; zero stale doc contradictions; clean plan of record; single FluxNode entry routes `reasoner: "symbolic"`. | — |
| **M1 — Sub-ms Storage & Cold-Start Fix** | Core (`exp/connections` — `model-db/*`) | Finish Codex's in-flight `connections-search-performance-plan.md` (single covering search projection, eliminate full 1M-symbol load, landmark `<250 ms`), **then** execute the chosen redesign from sibling report `db-billion-scale-architect.md` targeting `<=1 ms` indexed lookup/search scaling toward 10M–1B entries across L1/L2/L2.5. | Warm `searchItems` p50 `<2 ms` (target `<1 ms`), cold search `<50 ms`, landmark `<250 ms`, SQLite integrity ok (or new format verifier ok), no full-symbol JS scan. | **M2**, **M3a** |
| **M2 — Domain-Neutral Abstract IR & Macro-Skill Contracts** | Core (`packages/contracts/{connections,environment-nodes}/`) | Design & add minimal domain-neutral contract extensions from sibling report `knowledge-and-abstraction-architect.md` + consultant-derived *adapted* concepts: (1) qualitative spatial/topological/2.5D predicates (`inside`, `contains`, `overlaps`, `adjacent`, `occludes`, `ordinal_depth`, `camera_relative`, `apparent_scale_trend`), (2) temporal/interval/duration/rate predicates, (3) error/recovery classes, (4) lifecycle states, (5) parameterized **macro-skill** action metadata (discrete start/milestone/abort contract for 20–60 Hz client controllers), and (6) separate calibrated-probability vs. ordinal-grade fields. Zero pixel/DOM/web terms. | `web-vocabulary` and `connections-zero-llm` audit rules pass; browser bundle checks pass; contract tests pass; zero backwards-compat shims. | **M1**, **M3a** |
| **M3a — Official Web L2 Pack & Live A/B Proof** | **Downstream Web Extension repo** (L2 only) | Build official general-website `KnowledgePack` outside Core (using `@fluxiq/sdk` `defineKnowledgePack` + `tools/knowledge-trainer/`), run live multi-site A/B evaluation (`reasoner: "symbolic"` vs. `"llm"` Haiku, `$0.25` purse, `offlineEngine: true` mandatory, audit what the model saw), proving cold unseen-store solve **followed by** `ExecutableFlow` compilation and `reasoningDecisions: 0` replay + safe-probe refusal on lasting acts. | Multi-site live report (speed, cost decay `1 → 0 → 0`, repair after redesign, Flow replay, zero unsafe probes, Offline Engine engaged). | **M1**, **M2** |
| **M3b — Live DB-Backed Planner + Soar Utility / Pruning** | Core (`runtime/connections/{knowledge-base,inference,planner,learning,chunking}/`) | Wire grounder, K3 inference, planner, and `learning/` to query L1/L2/L2.5 lazily through M1's sub-ms index (eliminating compact-core-only blindness). Add per-rule utility telemetry (`matchCost`, `fireCount`, `successDelta`, `savedEvals`), automatic retirement/demotion of swamping/dead chunks, bounded Popper-inspired pruning constraints in `specialize.ts`, and strict retrieval budgets recorded in `ContrastiveProofTree`. | Full-DB planner passes 5/5 synthetic benchmarks + novel WordNet/ConceptNet/VerbNet transfer tests **with zero latency regression** (still `<10 ms` median decision, no swamping as rule count grows 10×). | **M3a** |
| **M4 — High-Value Global Ontology Expansions** | External `tools/knowledge-trainer/` + Core L1 artifact | Execute `global-knowledge-expansion-plan.md`'s prioritized next expansions inside the single L1 layer artifact: (1) Temporal & calendar reasoning, (2) Error & recovery semantics, (3) Typed identifiers (URL/email/UUID/semver/MIME/locale), (4) Lifecycle state machines, (5) Spatial/topological/2.5D qualitative primitives, (6) Separate held-out confidence calibration dataset. (Defer multilingual lexicons until license audit.) Re-check search/planner latency after *every* addition! | Static Verifier `ok: true`, per-fact source/license intact, calibrated vs. ordinal confidence cleanly separated, latency gates stay green. | **M3a** (after M1+M2) |
| **M5 — Human Sign-Off, Integration & Plan Convergence** | Core (`dev`/`main`) + Downstream | Upon explicit human sign-off of M3a + M3b + M4: integrate `exp/connections` onto `dev` alongside remaining `environment-definition-plan.md` Phases 3–4 (`Element*`/`runtime` renames, web-word cleanup) and `fluxnode-only-plan.md` (`t1125` follow-ups, Phase D docs, Phase E settings completion). Run scheduled full sweep once on merge commit before promoting `dev → main`. | Full sweep (`pnpm check`, `pnpm test`, `pnpm build`) passes; `structure-audit` clean; `dev` and `main` updated only per `AGENTS.md` approval rules. | — |
| **M6 — Official Non-Web Client Adapters** | **Separate Official Client Repos** (NOT Core) | Build reference adapters proving Core's generality without Core changes: **(a) Desktop/OS Accessibility Adapter** (first; structured UI tree, optional DXGI/OCR fallback *only* for canvas regions), **(b) Mobile Adapter** (accessibility tree), **(c) 2.5D Pixel/Game Adapter** (DXGI + tile diff + XFeat/ORB + sparse Lucas-Kanade camera-vs-object separation + 20–60 Hz macro-skill controller emitting qualitative `EnvironmentNode`s via `defineEnvironment`), **(d) Robotics Simulation Adapter** (macro-skills + strict physical safety gates). | Each adapter connects purely via `@fluxiq/sdk` + FluxNodes + `defineEnvironment`, passes `offlineEngine: true`, zero Core changes specific to pixels/OS/games. | Adapters run in parallel with each other |
| **M7 — Optional External Dataset & Curation Pipeline** | **Separate External Tooling Repo** (outside FluxIQ Core) | *Only if user approves:* Offline dataset converters (Mind2Web/AITW/WebLINX/GUI Odyssey/RICO/MineRL after individual license review) emitting L2 adapter benchmarks + privileged-label training pairs for *visual client adapters* (never L1 Core). Optional explicitly opt-in event-triggered recorder with hard consent, local secret exclusion, and human curation — never continuous Core recording. | Zero dataset schemas or raw recordings inside Core; documented license audit per corpus; held-out generalization improvement measured per L2 pack. | After M6 starts |

### What Explicitly Stays Out of `exp/connections`
- Pixel capture, DXGI Desktop Duplication, GPU tile diffs, color/edge/XFeat/ORB descriptors, OCR, Lucas-Kanade optical flow, 2.5D depth estimators, SLAM, and 20–60 Hz PID/steering controllers → **Client Adapter repos**.
- Official website L2 `KnowledgePack`, DOM/a11y extractors, and multi-site live validation → **Downstream Web Extension repo**.
- Mind2Web / AITW / WebLINX / GUI Odyssey / RICO / VideoCUA / MineRL / MineDojo parsers and any opt-in human+bot recorder → **External offline tooling repos**.
- Unconstrained autonomous clicking/probing of unannotated or lasting actions → **Rejected permanently**.

---

## What Changed and Why

- **Created:** `docs/working/connections-scale-and-intelligence-plan/reports/consultant-critique-and-roadmap-architect.md` (this report).
- **No other files edited** (strictly read-only audit per brief).

## Commands Run and Observed Results

- `read_file` on:
  - `docs/working/connections-scale-and-intelligence-plan.md` (lines 1–59)
  - `AGENTS.md` (lines 1–622)
  - `docs/working/symbolic-connections-engine-plan.md` (lines 1–500 truncated + lines 480–522)
  - `docs/working/environment-definition-plan.md` (lines 1–30)
  - `docs/working/fluxnode-only-plan.md` (lines 1–32)
  - `docs/working/global-knowledge-expansion-plan.md` (lines 1–129)
  - `docs/working/connections-search-performance-plan.md` (lines 1–88)
  - `packages/contracts/src/environment-nodes/{index.ts,view.ts,compare.ts,identity/index.ts,identity/type.ts,attributes/declaration.ts,node/type.ts,definition/action/type.ts,definition/validate/actions.ts}`
  - `packages/contracts/src/connections/{index.ts,packs/index.ts,packs/knowledge-pack.ts,scoring/index.ts,scoring/knowledge-layer.ts,scoring/evidence-confidence.ts,rules/index.ts}`
  - `packages/fluxiq/src/runtime/connections/{index.ts,adapter/index.ts,adapter/types.ts,adapter/driver.ts (L1–90),knowledge-gap/index.ts,knowledge-gap/safe-prober.ts (L1–120),flow-compiler/index.ts,flow-compiler/types.ts,learning/index.ts,learning/types.ts (L1–120),chunking/index.ts,knowledge-base/index.ts,knowledge-base/types.ts (L1–84),working-memory/index.ts,working-memory/node-id.ts (L1–80)}`
  - `packages/fluxiq/src/framework/persistence/automation/connections/{index.ts,types.ts,model-db/layered-db.ts (L1–80)}`
- `run_command` (read-only):
  - `Select-String -Path "packages\fluxiq\src\service\**\*.ts",...` -> exited 1 (`packages\fluxiq\src\service` does not exist).
  - `Get-ChildItem -Path "packages\fluxiq\src" -Recurse -Filter "*.ts" | Select-String -Pattern "createSymbolicFluxNodeDriver|runSymbolicFluxNode|reasoner" ...` (excluding `\runtime\connections\` and `\tests\`) -> exited 0 (`task-52`); **only 2 matches**, both `deepseek-reasoner` in `packages/fluxiq/src/runtime/models/catalog/deepseek.ts` (lines 7, 54). **Zero callers** of `createSymbolicFluxNodeDriver`, `runSymbolicFluxNode`, or the `reasoner` setting found in `packages/fluxiq/src` outside `runtime/connections/` and tests.
- No builds, tests, lints, or mutating git commands were run (read-only architecture critique brief).

## Not Verified

- **Callers in `apps/` or other packages:** Only `packages/fluxiq/src` (non-test, non-`runtime/connections/`) was searched for `createSymbolicFluxNodeDriver` / `runSymbolicFluxNode` / `reasoner`; `apps/` and other `packages/*` were not scanned.
- **Exact Git branch divergence:** Did not run `git log`/`git merge-base` between `exp/connections` (`3116b3266`) and `origin/dev` (which `environment-definition-plan.md` reports advanced to at least `cc5a79757` on 2026-12-06).
- **Contents of sibling reports:** `db-billion-scale-architect.md` and `knowledge-and-abstraction-architect.md` were running concurrently and were not read.
- **Exact current license text of every cited public dataset** (Mind2Web, WebLINX, AITW, GUI Odyssey, RICO, VideoCUA, MineRL, MineDojo) was not re-fetched over the web; flagged as an M7 prerequisite audit.
- **Downstream repository files** (`../!FluxIQWebExtension/`) were not read.
- **Live HTTP/browser timings** of `/connections` search and landmark routes (user stopped the web server, per `connections-search-performance-plan.md`).

## Open Questions & Contradictions Found

1. **Contradiction — ConceptNet CC-BY-SA-4.0 & Wikidata Policy:**
   - `symbolic-connections-engine-plan.md` (2026-12-23, decision #2) explicitly states: *"no raw ConceptNet CC-BY-SA or giant Wikidata dumps"*.
   - `global-knowledge-expansion-plan.md` (2026-12-24) records that the user subsequently requested ConceptNet English assertions + a curated 30k–50k Wikidata subset inside one `global-model.sqlite` carrying **CC BY-SA 4.0** terms for the combined artifact.
   - **Action needed:** Confirm explicitly that the 2026-12-24 CC BY-SA 4.0 combined L1 license supersedes the 2026-12-23 clean-license restriction — or split ConceptNet-derived facts out if Core's published `@fluxiq/global-model` requires permissive-only (Apache 2.0 / CC BY 4.0 / CC0) licensing for commercial redistribution.
2. **Stale Working-Doc Drift:**
   - `symbolic-connections-engine-plan.md`: `Current State` still opens with *"ready for Phase 0"*, cites `1–5 MB` Global Model size, and omits Global Model v2 (`global-model.sqlite`, 323,361 facts, 241.6 MB) and the reopened search latency issue (`connections-search-performance-plan.md`).
   - `environment-definition-plan.md`: `Status detail` records `t1156` (`2026-12-06`) merged, while `Current State` bullets stop at `t1119` (`2026-12-01`).
   - `fluxnode-only-plan.md`: Last updated `2026-12-01`, predating `exp/connections` adding `reasoner` and `teacherOnGap` to the settings registry.
3. **Model & Wiring Gaps (Lookup Store vs. Live Reasoner, Standalone Adapter):**
   - `global-knowledge-expansion-plan.md` notes the 5/5 benchmark runs against the compact reasoning core, not the full 323k-fact SQLite database. Until M3b completes, adding more facts expands the inspector DB without increasing planner intelligence.
   - `packages/fluxiq/src` (outside `runtime/connections/` and tests) has **zero callers** of `createSymbolicFluxNodeDriver` or `runSymbolicFluxNode` and zero references to the `reasoner` setting (verified via `task-52`). Wiring `reasoner: "symbolic"` into the single FluxNode service entry (`engine-entry` rule) is an M0 prerequisite before real end-to-end FluxNode runs or M3a live validation can execute through it.
4. **Open Decision — First Post-Web Target & External Dataset Collector:**
   - Confirm whether the Desktop/OS accessibility adapter (with optional pixel/DXGI fallback for canvas regions) or a 2.5D game adapter comes first in M6, and whether a separate opt-in dataset/recorder tooling repo (M7) is desired at all beyond per-Flow exploration/repair recordings.
5. **Open Decision — `environmentNode` Optional Compact Numeric/Spatial Attributes:**
   - Before M6 visual adapters ship, decide whether `EnvironmentNodeAttributeValue` stays `string | number | boolean | string[] | Record<string, string>` (with qualitative buckets emitted by clients) — strongly preferred to keep Core free of raw vectors/coordinates.
