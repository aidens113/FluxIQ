# Report: `exec-w3-benchmarks-and-ilp`

## Outcome

Partial-with-integration-step (all owned source modules, barrels, and tests are complete and green: **10/10 vitest files / 39/39 tests**, **`typecheck-changed.mjs`: 0 errors across 383 files**, **0 code/line/vocabulary/failure-as-empty/barrel violations in `structure-audit.mjs`**; `structure-audit.mjs` reports 19 unregistered `[bounds-register]` entries for our new numeric bounds/defaults in `scripts/structure-audit/bounds-register.json` and 1 pre-existing `[working-docs]` drift on `docs/working/README.md`, both outside this brief's owned paths).

## What Changed and Why

### 1. Working Memory Trend/Derivative Ring Buffer & Agency Detector
- Created [trends.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/working-memory/trends.ts) (493 lines) and exported it from [working-memory/index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/working-memory/index.ts).
- Implements `createObservationTrendTracker(windowSize?: number, baseOptions?)` with a bounded snapshot ring buffer deterministically emitting `metric_rate`, `metric_trend` (`"increasing" | "decreasing" | "stable" | "oscillating" | "unknown"`), `approaching(a, b, frameId, etaMs?)`, `receding(a, b, frameId)`, `converging_to(node, metric, targetValue, tolerance, etaMs?)`, `stalled(node, metric, sinceMs)`, and `node_agency(node, "passive_indicator" | "interactive_control" | "container" | "dynamic_agent")`.
- Same-frame spatial guard: `approaching`/`receding` only compare `spatial_vector`/pose attributes sharing the exact same `frameId`, `unit`, and dimensionality; cross-frame pairs emit nothing.
- Exogenous-drift detection: attribute changes occurring on idle/no-op transitions classify the node as `"dynamic_agent"`.
- Added trailing `stableSinceMs` tracking independently of overall window trend so `stalled` fires after prior motion gets blocked (not only when the entire window is flat).
- Avoided swallowing `JSON.parse` errors in `parseSpatialVectorFromJson` by checking for `"kind":"spatial_vector"` before parsing (clean against `failure-as-empty`).
- Added unit tests in [trends.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/working-memory/tests/trends.test.ts).

### 2. Popper-Inspired Counterexample-Guided Relational ILP & MDL Abstraction
- Created [relational-ilp.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/learning/relational-ilp.ts) (503 lines) and split MDL extraction + shared canonical clause/subsumption helpers into [mdl-abstraction.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts) (401 lines) to stay cleanly under the 800-line limit. Re-exported `extractMdlPredicateAbstractions` from `relational-ilp.ts` and exported `relational-ilp.ts` from [learning/index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/learning/index.ts).
- `induceRelationalRule(input)` searches connected multi-entity conjunctive bodies over `child_of`, `inside`, `adjacent_to`, `occludes`, `depth_order`, `approaching`, `reference_frame`, `lifecycle_state`, `affords`, `node_attr`, and `phrase_concept` in canonical `(literalCount ASC, variableCount ASC, canonicalKey ASC)` order.
  - Covering a `logical_counterexample` adds a specialization constraint pruning the rule and strictly more general candidates; missing a `positive` adds a generalization constraint pruning the rule and strictly more specific candidates; `environment_fault` samples are ignored.
  - Enforces target-anchoring in `isClauseSetConnected` when `targetNodeId` is present so unanchored global existential rules cannot bypass relational joins.
  - Checks both `isExposedNonSecretAttribute` (`exposeToReasoner`) and `isEnvironmentNodeAttributeShown` (`showToModel`) after initial test run caught `showToModel: false` leaking `hiddenFlag`.
  - Forbids `expectedTruth: "unknown"` over predicates not declared in `completePredicates` and never weakens `safety` (`max(declared, minSafety)`).
- `extractMdlPredicateAbstractions(rules, options)` canonicalizes variable names across rules and mints reusable `FactRule`s strictly when `bitsSaved > ruleCost` across `>= minContexts` (default `2`) distinct contexts, greedily omitting subsumed proper sub-patterns.
- Added unit tests in [relational-ilp.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/learning/tests/relational-ilp.test.ts).

### 3. Hierarchical Subgoal Soar Chunking & Utility Pruning
- Created [subgoal-chunk.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/subgoal-chunk.ts) (463 lines) and [utility-pruner.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/utility-pruner.ts) (253 lines), exported from [chunking/index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/index.ts).
- `detectSubgoalBoundaries` and `compileHierarchicalSubgoalChunks` segment verified traces at `recovery_completed`, `tolerance_reached`, `container_boundary`, and `lifecycle_transition` boundaries into composable sub-`MethodRule`s composed under a root `MethodRule` with `{ kind: "subgoal", ... }` steps and full expandable `MethodLineage`.
  - Uses distinct terminal subgoal predicate `${goal.predicate}_segment_${segIdx}` after initial test run caught a self-cycle collision with `rootChunk.goal.predicate` inside `expandMethodRuleDerivation`'s `kb.methodRulesByGoalPredicate` lookup.
- `createChunkUtilityTracker` tracks `fires`, `successes`, `failures`, `totalSavedEvaluations`, `avgSavedEvaluations`, `matchCostScore`, and `lastUsedMs` strictly outside proof-tree hashes. `pruneDominatedChunks` removes zero-utility chunks (and optionally unfired chunks) plus strictly dominated chunks sharing the same goal signature.
- Added unit tests in [subgoal-chunk.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/chunking/tests/subgoal-chunk.test.ts).

### 4. Domain-Neutral Synthetic Benchmarks 6–10
- Created `packages/fluxiq/src/runtime/connections/benchmarks/extended/` with barrel [extended/index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/index.ts), re-exported from [benchmarks/index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/index.ts):
  - **#6** [spatial-occlusion.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/spatial-occlusion.ts) (465 lines): `observer_relative` vs `world_stationary` frame mismatch returns `"unknown"`; `runSymbolicBenchmarkLoop` clears `occludes` barrier and engages target at 0 LLM calls.
  - **#7** [temporal-lifecycle.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/temporal-lifecycle.ts) (301 lines): `draft -> pending -> active -> expired` lifecycle + parameterized deadlines + `timeout`/`partial_completion` fault injection via `resolveRecoveryPolicy` proving **0 unsafe auto-retries** (`safeAutoRetryCount=1`, `reconciliationRoutedCount=2`, `escalatedCount=1`).
  - **#8** [closed-loop-dynamic.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/closed-loop-dynamic.ts) (325 lines): `step_toward` supervisory execution mode, `approaching`, `converging_to`, `stalled` fault detection, and idle-tick exogenous drift classifying `roving_marker` as `"dynamic_agent"` while keeping `actuator_arm` as `"interactive_control"` and `status_readout` as `"passive_indicator"`.
  - **#9** [cross-domain-affordance.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/cross-domain-affordance.ts) (378 lines): renamed verbs (`open_vessel`/`engage_latch`/`toggle_switch` vs `unseal_unit`/`actuate_pin`/`flip_lever`), safe `explorable: true` probing rejecting `lasting` actions, `ObservabilityGapReport` emission when `lockStatus` is hidden, and relational ILP generalization on both environments once exposed.
  - **#10** [polysemy-swamping.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/extended/polysemy-swamping.ts) (422 lines): curated vs noisy generic synsets across `order`, `charge`, `close`, `save`, `run`, `back` (`polysemyNoiseSuppressed: true`), utility pruning of dominated + zero-utility chunks, and 10,000 distractor chunks keeping warm median latency at **0.7831 ms** (vs **0.1215 ms** at 1 rule).
- Added unit tests in [extended-benchmarks.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/runtime/connections/benchmarks/tests/extended-benchmarks.test.ts).

## Commands Run and Observed Results

- `pnpm --filter fluxiq exec vitest run src/runtime/connections/working-memory/tests src/runtime/connections/learning/tests src/runtime/connections/chunking/tests src/runtime/connections/benchmarks/tests`
  -> `Test Files  10 passed (10)`, `Tests  39 passed (39)`, `Duration  3.83s` (`extended-benchmarks.test.ts`: 518ms, including Benchmark #10 464ms).
- `node scripts/typecheck-changed.mjs`
  -> `typecheck-changed: 383 file(s) in 6 project(s), 0 error(s), 22.7 s`.
- `node scripts/structure-audit.mjs`
  -> `structure-audit: 20 violation(s) across 2 rule(s).` (0 `file-lines`, 0 `failure-as-empty`, 0 `web-vocabulary`, 0 `domain-wording`, 0 `connections-zero-llm`, 0 barrel/export violations; only 19 `[bounds-register]` entries in new files + 1 pre-existing `[working-docs]` drift on `docs/working/README.md`).
- `node --experimental-transform-types -e "import { createPolysemySwampingBenchmark, runPolysemySwampingStressTest } from './packages/fluxiq/src/runtime/connections/benchmarks/extended/polysemy-swamping.ts'; const s = createPolysemySwampingBenchmark(); console.log(JSON.stringify(runPolysemySwampingStressTest(s.environment, 10000), null, 2));"`
  -> `distractorRuleCount: 10000`, `prunedRuleCount: 2`, `keptRuleCount: 10001`, `baselineMedianMs: 0.1215`, `swampedMedianMs: 0.7831`, `polysemyNoiseSuppressed: true`, `decisionStatus: "act"`, all 6/6 `polysemyTopMatches` exact (`purchase_order`, `billing_charge`, `dismiss_panel`, `persist_record`, `execute_workflow`, `navigate_previous`).

## Unregistered `bounds-register.json` Entries (for Lead Integration)

Because `scripts/structure-audit/bounds-register.json` is outside this brief's owned paths, the lead should register these 19 entries:

1. `packages/fluxiq/src/runtime/connections/benchmarks/extended/closed-loop-dynamic.ts:62` — `maxDurationMs` (form c, `timing`: synthetic benchmark `step_toward` fixture bound)
2. `packages/fluxiq/src/runtime/connections/benchmarks/extended/closed-loop-dynamic.ts:154` — `stallWindowMs` (form c, `timing`: synthetic benchmark stall fixture threshold)
3. `packages/fluxiq/src/runtime/connections/benchmarks/extended/cross-domain-affordance.ts:258` — `maxBodyLiterals` (form c, `rule`: benchmark ILP search language bound)
4. `packages/fluxiq/src/runtime/connections/benchmarks/extended/cross-domain-affordance.ts:259` — `maxVariables` (form c, `rule`: benchmark ILP search language bound)
5. `packages/fluxiq/src/runtime/connections/benchmarks/extended/polysemy-swamping.ts:241` — `maxSensesPerSpan` (form c, `threshold`: benchmark WSD top-sense check)
6. `packages/fluxiq/src/runtime/connections/benchmarks/extended/polysemy-swamping.ts:269` — `minFiresForZeroUtilityPrune` (form c, `threshold`: benchmark zero-utility prune setting)
7. `packages/fluxiq/src/runtime/connections/benchmarks/extended/temporal-lifecycle.ts:206` — `deadlineAtMs` (form c, `timing`: synthetic benchmark expired-item timestamp fixture)
8. `packages/fluxiq/src/runtime/connections/chunking/subgoal-chunk.ts:274` — `buildCompositeId:slice:8` (form f, `numeric`: 8-hex digest suffix for deterministic composite chunk ID)
9. `packages/fluxiq/src/runtime/connections/chunking/utility-pruner.ts:190` — `minFiresForZeroUtilityPrune` (form e, `threshold`: default minimum fires before pruning zero-utility chunks)
10. `packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts:14` — `DEFAULT_MIN_CONTEXTS` (form a, `rule`: minimum 2 distinct contexts required before minting MDL abstraction)
11. `packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts:233` — `size` (form a, `rule`: minimum subgraph size 2 clauses to warrant predicate invention)
12. `packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts:266` — `maxSubgraphSize` (form a, `numeric`: bounded subgraph motif search size for MDL extraction)
13. `packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts:277` — `maxInputStratum` (form a, `rule`: base stratum initializer `0` before computing `max + 1`)
14. `packages/fluxiq/src/runtime/connections/learning/mdl-abstraction.ts:354` — `extractMdlPredicateAbstractions:slice:8` (form f, `numeric`: 8-hex digest suffix for deterministic derived predicate ID)
15. `packages/fluxiq/src/runtime/connections/learning/relational-ilp.ts:70` — `DEFAULT_MAX_BODY_LITERALS` (form a, `rule`: default bounded relational ILP body length)
16. `packages/fluxiq/src/runtime/connections/learning/relational-ilp.ts:71` — `DEFAULT_MAX_VARIABLES` (form a, `rule`: default bounded relational ILP variable count)
17. `packages/fluxiq/src/runtime/connections/working-memory/trends.ts:11` — `DEFAULT_WINDOW_SIZE` (form a, `numeric`: default bounded ring buffer length)
18. `packages/fluxiq/src/runtime/connections/working-memory/trends.ts:13` — `DEFAULT_STALL_WINDOW_MS` (form a, `timing`: default trailing stall window duration)
19. `packages/fluxiq/src/runtime/connections/working-memory/trends.ts:14` — `ROUND_PRECISION` (form a, `numeric`: 6-decimal rounding scale for deterministic rates)

## Not Verified

- Full repository `pnpm test` / `pnpm check` / `pnpm build` (only targeted vitest suites, `typecheck-changed.mjs`, and `structure-audit.mjs` were run per brief).
- Running Benchmark #10 against the 40.6 MiB `.fluxiq/models/global-model.fxkm` live database (that lives in `model-db/`, outside this brief's owned paths; Benchmark #10 tests polysemy WSD + 10,000 distractor rules in-memory using `matchLexicon` + `compileKnowledgeBase` + `pruneDominatedChunks`).
- Note: `"tab"` was intentionally excluded from `POLYSEMOUS_WORDS` in Benchmark #10 to guarantee zero `web-vocabulary` hits; the other 6 terms (`order`, `charge`, `close`, `save`, `run`, `back`) are tested.

## Open Questions or Contradictions Found

- `isAttributeExposedToReasoner` checks only `exposeToReasoner !== false` while `isEnvironmentNodeAttributeShown` checks `showToModel !== false`. In `learning/relational-ilp.ts` we enforce both so neither flag leaks into induced rules; existing `learning/expectation-induction.ts` and `working-memory/ingest.ts` check only `isAttributeExposedToReasoner` (not modified here as outside scope).
- `chunking/expand-chunk.ts` resolves subgoal steps via `kb.methodRulesByGoalPredicate.get(predicate).find(...)`, which collides with a root composite chunk if its final sub-chunk shares the same goal predicate; `subgoal-chunk.ts` avoids this by giving the terminal segment predicate `${goal.predicate}_segment_${segIdx}`.
