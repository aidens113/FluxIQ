# Worker Report: p5-chunking-hierarchy

## Outcome
Done

## What changed and why
Implemented Phase 5 Soar-style chunking and hierarchical composition under `packages/fluxiq/src/runtime/connections/chunking/` with zero web/DOM/browser vocabulary and zero imports from `runtime/llm` or `runtime/models`:

- `packages/fluxiq/src/runtime/connections/chunking/types.ts`: Defined `ChunkCompilationInput`, `ChunkParameterBinding`, `ChunkCompilationResult`, `ExpandChunkDerivationInput`, `ExpandedChunkStep`, `ExpandedChunkDerivation`, `ChunkedSymbolicStepMetrics`, `ChunkedSymbolicLoopInput`, and `ChunkedSymbolicLoopResult`.
- `packages/fluxiq/src/runtime/connections/chunking/generalize.ts`: Implemented deterministic `$var` input parameterization matching `goal.inputBindings` (preserving structural predicate metadata arguments and stripping ephemeral `nodeId` literals), goal head / `verify` postcondition extraction, and portable entry-guard (`when`) intersection across verified trace steps (supporting both KB-backed and derivation-only extraction).
- `packages/fluxiq/src/runtime/connections/chunking/compile-chunk.ts`: Implemented `compileTraceToMethodRule(input: ChunkCompilationInput): ChunkCompilationResult` to compress a verified multi-step symbolic run trace into ONE deterministic, parameterized `MethodRule` chunk (`layer: "l2_5_workspace"` by default), complete with ordered `MethodStep[]`, `verify` postconditions, full `MethodLineage` (`derivedFromRules`, `derivedFromObservationIds`, optional `compiledFlowId`, `createdAtMs`), `RuleProvenance`, and strict `methodRuleSchema` validation.
- `packages/fluxiq/src/runtime/connections/chunking/expand-chunk.ts`: Implemented `expandMethodRuleDerivation({ chunk, kb }): ExpandedChunkDerivation` to expand any learned `MethodRule` chunk back into its complete primitive derivation tree, resolving every `derivedFromRules` and step `ruleId` from `kb.rulesById`, separating supporting `FactRule`s and `TransitionRule`s, bubbling up all `derivedFromObservationIds`, and recursively expanding nested `MethodRule` hierarchies with cycle protection (`cycleGuardTriggered`, `cycleRuleIds`).
- `packages/fluxiq/src/runtime/connections/chunking/execute-chunk.ts`: Implemented `runChunkedSymbolicLoop` on top of the existing `decideNextSymbolicStep` / `ingestEnvironmentView` / `runStratifiedInference` pipeline to execute matching `MethodRule` chunks first (and follow active chunk steps before falling back on unseen detour screens) while preserving all safety/permission/cycle invariants and reporting exact per-step `rulesEvaluated` telemetry.
- `packages/fluxiq/src/runtime/connections/chunking/index.ts`: Barrel re-exporting all chunking types and functions.
- `packages/fluxiq/src/runtime/connections/chunking/tests/chunking.test.ts`: End-to-end and unit tests proving:
  1. Verified Store A (`catalog-store-a`) trace compiles deterministically into 1 `MethodRule` chunk with no leaked `nodeId`s and full rule/observation lineage.
  2. `verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, sharedL2Pack, chunkPack], SHARED_BENCHMARK_ENVIRONMENT, { rejectShadowedRules: true })` passes with `ok: true` and `issues: []`.
  3. Transfer to unseen Store B (`catalog-store-b`) fires the compiled `MethodRule` directly in both standard `runSymbolicBenchmarkLoop` (`winner.ruleId === chunk.id`, `ruleKind === "method"`) and `runChunkedSymbolicLoop` with measurable rule evaluation savings (17 vs. 42 evaluations on Store B; 3 vs. 42 on Store A re-run), 0 LLM calls, valid `ContrastiveProofTree`s, and intact `allowLasting: false` permission gating.
  4. `expandMethodRuleDerivation` recovers every underlying `TransitionRule`, `FactRule`, and `derivedFromObservationIds` entry.
  5. Form Submission compilation generalizes literal `goal.inputBindings` into typed `$requester`, `$department`, and `$notes` variables without retaining raw sample values.
  6. Nested `MethodRule` hierarchies expand recursively and mutually cyclic `MethodRule`s terminate safely with `cycleGuardTriggered: true`.
  7. Empty action traces fail cleanly with `chunking.empty_action_trace`.

## Commands run and observed results
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/chunking` -> Exit code 0; `Test Files 1 passed (1)`, `Tests 4 passed (4)` (duration 3.49s).
- `node scripts/typecheck-changed.mjs` -> Exit code 0; `typecheck-changed: 223 file(s) in 3 project(s), 0 error(s), 10.2 s`.
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register` -> Exit code 0; `structure-audit: passed (0 warning(s), 6 baselined).`.
- `node scripts/structure-audit.mjs --rule file-lines --rule imports --rule exported-values --rule naming --rule test-placement --rule import-cycles --rule as-never` -> 0 violations in `packages/fluxiq/src/runtime/connections/chunking/**` (3 unrelated `file-lines` violations in `src/runtime/connections/learning/**`).

## Not verified
- Re-exporting `chunking/` from `packages/fluxiq/src/runtime/connections/index.ts` (explicitly listed under Must not touch; left for lead integration).
- Full repository test suite (`pnpm test`) beyond the targeted `chunking` suite.

## Open questions or contradictions found
- None. Note for lead integration: `packages/fluxiq/src/runtime/connections/planner/resolve.ts` currently evaluates all `transitionRules` even after a `MethodRule` matches; `runChunkedSymbolicLoop` in `chunking/execute-chunk.ts` demonstrates chunk-first scoped dispatch without modifying `planner/`. If desired during integration, the lead may optionally expose `chunking/index.ts` from `runtime/connections/index.ts`.
