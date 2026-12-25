# Report: `exec-w2-planner-live-slice`

## Outcome
Done

## What changed and why

### 1. End-to-End `SnapshotKnowledgeSlice` & K3 Soundness Forwarding
- **`packages/fluxiq/src/runtime/connections/inference/forward-chain.ts`**
  - Extended `runStratifiedInference` input (`StratifiedForwardChainInput`) to accept optional `isAtomComplete?: (atom: FactAtom) => boolean` without modifying out-of-scope `inference/types.ts`.
  - Forwarded `isAtomComplete` into each stratum's `UnificationContext` so `FactRule` clauses with `expectedTruth: "unknown"` fail closed to `"unknown"` on truncated slices during forward chaining.
  - Stored `isAtomComplete` per `InferenceState` in a module-private `WeakMap` and added `attachInferenceCompleteness`, plus optional 4th parameter `isAtomComplete` on `buildUnificationContext`, so downstream callers (including out-of-scope `planner/goal-check.ts`) automatically enforce K3 soundness without mutating `InferenceState` or affecting proof-tree serialization.
- **`packages/fluxiq/src/runtime/connections/planner/types.ts`**
  - Extended `ResolveSymbolicStepInput` and `SymbolicBenchmarkLoopInput` to accept optional `slice?: SnapshotKnowledgeSlice` (automatically supplying `slice.kb` and `slice.isAtomComplete` when provided) and optional `isAtomComplete?: (atom: FactAtom) => boolean` (plus optional per-step `resolveSlice` on `SymbolicBenchmarkLoopInput`).
  - Added `SymbolicSliceLoopInput` for live two-phase `KBQueryProvider` sessions (`budget` optional, defaulting to zero advisory expansion without hardcoded bound constants).
- **`packages/fluxiq/src/runtime/connections/planner/resolve.ts`**
  - Resolved `kb = input.slice?.kb ?? input.kb` and `isAtomComplete = input.isAtomComplete ?? input.slice?.isAtomComplete`.
  - Attached `isAtomComplete` to `inferenceState` (non-mutating shallow clone via `attachInferenceCompleteness`) and forwarded it into `buildUnificationContext` for goal evaluation, goal derivation, `MethodRule` preconditions/subgoals, and `TransitionRule` preconditions.
- **`packages/fluxiq/src/runtime/connections/planner/session.ts`**
  - Factored pure per-step execution into `executeSingleSessionStep` forwarding `slice` and `isAtomComplete` into both `runStratifiedInference` and `decideNextSymbolicStep`.
  - Updated `runSymbolicBenchmarkLoop` to support `kb`, `slice`, or per-step `resolveSlice`.
  - Added `runSymbolicSliceLoop` to drive live two-phase `KBQueryProvider.materializeWorkingSet` loops (with `environmentViewWithoutSecrets` + `isAttributeExposedToReasoner` secret stripping) directly over `SnapshotKnowledgeSlice`.
- **`packages/fluxiq/src/runtime/connections/planner/tests/live-slice.test.ts`**
  - Added 9 tests proving:
    - (a) Truncated predicates with `expectedTruth: "unknown"` fail closed in `runStratifiedInference` (`FactRule`), `decideNextSymbolicStep` (`TransitionRule`, `MethodRule`, and `GoalSpec`), and `runSymbolicBenchmarkLoop` (`status: "knowledge_gap"`, `gap.kind: "precondition_blocked"`, zero world executions) instead of firing falsely.
    - (b) A complete `SnapshotKnowledgeSlice` produces bit-for-bit identical `proofTree` and `action` across full multi-step runs and single-step replay compared to full-KB planning.
    - (c) All 5 synthetic benchmarks (`Catalog Store A` permission-gated + allowed, `Catalog Store B`, `Auth Detour Portal` with secret-stripping verification, `Form Submission` direct + error recovery, and `Paginated Directory`) pass end-to-end via live `SnapshotKnowledgeSlice` (`runSymbolicSliceLoop`).

### 2. Context-Aware Word Sense Disambiguation (WSD) in `grounding/lexicon-match.ts`
- **`packages/fluxiq/src/runtime/connections/grounding/lexicon-match.ts`**
  - Added backwards-compatible optional `context?: LexiconMatchContext` (`role`, `offeredActions`, `coOccurringConcepts`, `preferredLayers`, `maxSensesPerSpan`) to `matchLexicon`.
  - Ranked candidate senses deterministically using:
    1. Specificity (exact multi-word phrase > lemma multi-word > multi-word synonym > single-word exact > single-word lemma > single-word synonym > gapped match).
    2. Layer precedence (`l3_task > l2_5_workspace > l2_environment > l1_global`) with explicit `context.preferredLayers` boost.
    3. Evidence grade (`observed_fact > promoted > validated > corroborated > hypothesis > linguistic_hypothesis > needs_refinement > refuted`).
    4. Domain/workflow curated prior over generic dictionary/synset glosses + semantic context alignment (discriminating token/lemma overlap with `role`, `offeredActions`, and `coOccurringConcepts` excluding the ambiguous headword span, plus POS-role alignment).
    5. Margin-based dictionary noise suppression (`DICTIONARY_NOISE_MARGIN`, including subsumed single-word sub-spans under stronger multi-word phrases) and optional `maxSensesPerSpan` per-span cap while preserving `negatesConcepts` of surviving senses and base `strength` values for 100% backwards compatibility.
  - Kept zero web vocabulary, zero LLM imports, zero import cycles (local layer/grade tables avoiding `grounding -> knowledge-base -> grounding`), and zero unregistered `bounds-register` constants.
- **`packages/fluxiq/src/runtime/connections/grounding/tests/wsd.test.ts`**
  - Added 6 tests covering 15+ noisy WordNet synsets each for `"order"`, `"tab"`, `"charge"`, `"close"`, `"save"`, `"run"`, and `"back"` (verifying #1 intended sense and complete noise suppression), dynamic context-driven sense switching (`order` commerce vs sort; `charge` billing vs battery), pure raw-WordNet disambiguation, specificity/layer/evidence-grade precedence, explicit `maxSensesPerSpan` + `negatesConcepts` + order-independent determinism, and backwards compatibility on `CORE_LEXICON_ENTRIES`.

## Commands run and observed results
1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/grounding/tests src/runtime/connections/inference/tests src/runtime/connections/planner/tests`
   - Observed: Exit code `0` — `Test Files 13 passed (13)`, `Tests 65 passed (65)` (including `wsd.test.ts` 6/6 and `live-slice.test.ts` 9/9).
2. `node scripts/typecheck-changed.mjs`
   - Observed: Exit code `1` — `typecheck-changed: 366 file(s) in 6 project(s), 24 error(s), 19.6 s`. **0 errors** in all 7 owned files (and 0 errors in `model-db/tests/model-db.test.ts` which calls `runSymbolicSliceLoop`). All 24 errors are in parallel Wave 2 workers' files outside our owned paths (`model-db/{layered-db,reader}.ts` and `service/fluxnode/symbolic/{symbolic-run.ts,tests/symbolic-run.test.ts}`).
3. `node scripts/structure-audit.mjs`
   - Observed: Exit code `1` — `structure-audit: 6 violation(s) across 3 rule(s)`. **0 violations** in any of our 7 owned files (0 `web-vocabulary`, 0 `web-domain-wording`, 0 `bounds-register`, 0 `import-cycles`, 0 `file-lines`). All 6 remaining violations are in parallel Wave 2 worker files (`model-db/{fxkm-kb-provider,layered-db,reader}.ts`) and `docs/working/README.md`.

## Not verified
- Full repository `pnpm test` and `pnpm build` were not run (outside brief's targeted validation scope and parallel Wave 2 workers currently have active WIP edits in `model-db/` and `service/fluxnode/symbolic/`).
- Live integration against a 200k+ `.fxkm` lexicon file (WSD was verified against synthetic 15+ synset WordNet fixtures for all 7 target polysemous words).

## Open questions or contradictions found
- `StratifiedInferenceInput` is declared in `packages/fluxiq/src/runtime/connections/inference/types.ts`, which was outside this brief's owned paths; `forward-chain.ts` cleanly extends it via `StratifiedForwardChainInput` without touching `inference/types.ts`. If the lead wants `isAtomComplete` directly on `StratifiedInferenceInput` in `inference/types.ts` as well, that is a 1-line optional property addition during integration.
- `bounds-register` forbids unregistered hardcoded `DEFAULT_MAX_*` numeric caps in `packages/fluxiq/src/runtime/connections/`. Accordingly, `lexicon-match.ts` suppresses generic dictionary noise structurally via semantic relevance + `DICTIONARY_NOISE_MARGIN` by default and honors caller-supplied `context.maxSensesPerSpan` when provided.
