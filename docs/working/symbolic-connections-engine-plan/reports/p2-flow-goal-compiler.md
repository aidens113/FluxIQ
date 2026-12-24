# Worker Report: p2-flow-goal-compiler

## Outcome

Done

## What Changed and Why

1. **Native symbolic `goalSpec` on `fluxNodeSpecSchema`**:
   - `packages/contracts/src/fluxnode/spec/definition.ts`: Imported `goalSpecSchema` from `../../connections/index.ts` and added optional `goalSpec: goalSpecSchema.optional()` on `fluxNodeSpecSchema` so pure-symbolic FluxNodes can skip NL translation.
   - `packages/contracts/src/fluxnode/spec/tests/goal-spec.test.ts`: Added 4 tests verifying optional omission, all 4 `GoalSpec` variants (`achieve_facts`, `extract_data`, `sequence`, `any_of`) with constraints/select/verify/inputBindings, and rejection of invalid `goalSpec` shapes and unknown keys.

2. **Deterministic Cached Goal Compiler (`packages/fluxiq/src/runtime/connections/goal-compiler/`)**:
   - `types.ts`: Defined `GoalCompilationSource`, `GoalInputSchema`, `GoalTranslationRequest`, `GoalTranslator`, `CompileGoalInput`, `CompiledGoalResult`, and `CachedGoalCompiler`.
   - `cache-key.ts`: Implemented `normalizeGoalText`, `computeInputSchemaSignature`, and `computeGoalCacheKey` computing a deterministic lowercase 64-char SHA-256 hex key over canonical JSON `(normalizedGoalText, inputSchemaSignature)` using `node:crypto` `createHash("sha256")` + `serializeCanonicalJson`. (See note below on `@noble/hashes`.)
   - `grammar.ts`: Implemented zero-LLM deterministic `compileGoalWithGrammar` recognizing purchase/order (availability, price ceiling, `{item}`/phrase, cheapest/most expensive/highest rated, limit), extract/list records (explicit or default fields), submit/fill forms, and open/verify restricted records.
   - `compiler.ts`: Implemented `createCachedGoalCompiler({ translator? })` resolving in strict order `native -> cache -> grammar -> translator`, deduplicating concurrent in-flight translations per `goalHash`, validating every spec with `goalSpecSchema` before caching, and attaching `inputValues` per call without mutating cached templates.
   - `index.ts` & `tests/goal-compiler.test.ts`: Barrel export and 10 unit tests covering cache keys, grammar compilation, priority order, single-call translator caching, concurrent deduplication, invalid translator rejection, and missing-translator errors.

3. **Symbolic Flow Compiler, Offline Verifier & Native Replay (`packages/fluxiq/src/runtime/connections/flow-compiler/`)**:
   - `types.ts`: Defined `SymbolicRecordedStep`, `CompiledSymbolicFlow`, `OfflineFlowRecording`, `OfflineFlowVerificationResult`, `ReplayCompiledSymbolicFlowResult` (`reasoningDecisions: 0`), and supporting types.
   - `compile.ts`: Implemented `createSymbolicStepIdentityRecord` and `compileSymbolicTraceToFlow`, stripping raw client `ref` values, node-reference attributes, and secret-named parameters/attributes (`automationStudioSecretNamedKey` + `secretParamNames`), refusing lasting-action safety downgrades, emitting a clean sequential `AutomationStudioFlowDefinition` + SHA-256 `digest`.
   - `transition-check.ts` & `offline-verify.ts`: Implemented `verifyCompiledFlowOffline` deterministically replaying every compiled step against recorded `EnvironmentView[]` or `OfflineFlowRecording[]` with zero live actions and zero LLM calls — verifying environment match, zero ref/secret leaks, weighted identity resolution (`matchEnvironmentNode`), action offered/enabled/params/`environment.check`, lasting safety integrity, and expected `ViewStateDiff`/signature transitions.
   - `replay.ts`: Implemented `replayCompiledSymbolicFlow` replaying compiled Flows at native speed (`reasoningDecisions: 0`) via weighted identity resolution and lasting-action permission gating.
   - `index.ts` & `tests/flow-compiler.test.ts`: Barrel export and 6 tests exercising Catalog Store A and Form Submission synthetic benchmarks through compile -> offline verify (single + remapped-ref multi-recording + failure modes) -> native-speed replay (lasting gate enforced and allowed).

## Commands Run and Observed Results

- `pnpm --filter @fluxiq/contracts exec vitest run src/fluxnode/spec` -> `Test Files 9 passed (9), Tests 52 passed (52)` (exit 0)
- `pnpm --filter fluxiq exec vitest run src/runtime/connections/flow-compiler src/runtime/connections/goal-compiler` -> `Test Files 2 passed (2), Tests 16 passed (16)` (exit 0)
- `node scripts/typecheck-changed.mjs` -> `193 file(s) in 3 project(s), 1 error(s), 10.6 s` (0 errors in all owned files; the 1 error is in `src/runtime/connections/inspector-api/tests/service.test.ts`, owned by another parallel worker in Must-not-touch)
- `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register` -> `9 violation(s) across 1 rule(s)` (0 violations and 0 warnings across all owned files; all 9 `bounds-register` violations are in `apps/web/src/`, owned by another parallel worker in Must-not-touch)

## Not Verified

- Barrel re-export from `packages/fluxiq/src/runtime/connections/index.ts` (explicitly listed in Must-not-touch; lead will wire it after parallel workers finish).
- Full workspace `pnpm check` / `pnpm build` (deferred to lead integration once parallel Phase 2 workers finish `inspector-api` and `apps/web`).

## Open Questions or Contradictions Found

- **SHA-256 implementation in `packages/fluxiq`**: The brief mentioned `@noble/hashes/sha2.js` for `goal-compiler/cache-key.ts`, but `@noble/hashes` is a dependency of `packages/contracts`, not `packages/fluxiq` (`packages/fluxiq/package.json` is Must-not-touch and pnpm strict isolation does not expose `@noble/hashes` to `packages/fluxiq`). Used `node:crypto` `createHash("sha256")` + `serializeCanonicalJson` from `@fluxiq/contracts/connections`, which produces the exact bit-for-bit identical 64-character lowercase SHA-256 hex digest and matches `packages/fluxiq`'s existing hashing convention (and `runtime/connections/` is not a browser-bundle entry).
- **FluxNode spec hash (`packages/contracts/src/fluxnode/spec/hash.ts`)**: Not in owned paths, so untouched; lead should decide during integration whether `fluxNodeSpecIdentity` should include `goalSpec` when hashing a FluxNode spec.
