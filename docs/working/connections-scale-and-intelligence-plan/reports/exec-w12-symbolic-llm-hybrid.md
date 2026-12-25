# Wave 12 Lane 3: Symbolic↔LLM Hybrid Execution Report

## Outcome

Done (code, tests, zero TypeScript errors in owned files, zero `connections-zero-llm` violations; two new default `maxTokens` constants flagged for `scripts/structure-audit/bounds-register.json` registration at integration because that file is in Must NOT touch).

## What changed and why

1. **Wired `resolveKnowledgeGap` into `runSymbolicFluxNode` (keeping `runtime/connections/` 100% LLM-free):**
   - `packages/fluxiq/src/runtime/connections/adapter/types.ts` (342 lines): widened `SymbolicFluxNodeRunOutcome.llmCalls` from `0` to `number`, added optional `teacherCalls?: number` and `teacherResolutions?: number`, and added optional `teacherPort?: KnowledgeGapTeacherPort`, `gapRecordings?: readonly SymbolicFluxNodeTraceRecording[]`, and `onGapResolution?: (resolution: KnowledgeGapResolution) => void | Promise<void>` on `SymbolicFluxNodeRunInput`.
   - `packages/fluxiq/src/runtime/connections/adapter/driver.ts` (590 lines): on `decision.status === "knowledge_gap"` (when `decision.gap !== undefined`), calls `resolveKnowledgeGap(...)` with `teacherOnGap: input.options?.teacherOnGap ?? "auto"`, `input.teacherPort`, `input.gapRecordings`, a per-run `triedProbeKeys` set, and `decision.proofTree`.
     - Invokes `input.onGapResolution?.(gapResolution)`.
     - If `waiting_for_person`, increments `llmCalls` and `teacherCalls` when `teacherAttempted` is true and pauses cleanly with `question.prompt` and `reasonForPause` surfaced in `reason` (`endingCode: decision.cycleDetected ? "cycle_detected" : "waiting_for_person"`).
     - If resolved (`offline_recording | safe_probe | teacher`), tracks `probeKey` for safe probes, increments `llmCalls`/`teacherCalls`/`teacherResolutions` when `source === "teacher"`, and passes the resolved action directly through the **exact same `repeatGuard.check(...)`, `authorizeSymbolicAction(...)`, private `resolveRef(...)`, dispatch, recording capture, and history tracking** so offline verification and compiled-flow replay capture it at 0 LLM calls on Attempt 2.
     - If `teacherOnGap === "off"`, `resolveKnowledgeGap` never calls `teacherPort` (`llmCalls === 0`).
   - `packages/fluxiq/src/runtime/connections/adapter/tests/driver.test.ts`: updated the empty-L2 gap pause assertion from `status: "knowledge_gap"` to `status: "waiting_for_person"`, `endingCode: "waiting_for_person"`, verifying `reason` includes `question.prompt` and `llmCalls/teacherCalls/teacherResolutions === 0`.

2. **Added LLM hybrid adapters outside `runtime/connections/`:**
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/teacher-adapter.ts` (360 lines): defines structural `SymbolicLlmCompleter`, `SymbolicLlmCompletionRequest`, `SymbolicLlmCompletionResponse`, `SymbolicLlmRole`, `SymbolicLlmUsageTotals`, `SymbolicLlmCallRecord`, `SymbolicLlmCostLedger`, `createSymbolicLlmCostLedger`, `extractJsonObjectFromReply`, `maskSymbolicLlmSecrets`, and `createSymbolicTeacherAdapter`.
     - Sends only the secret-free, ref-free `KnowledgeGapTeacherRequest` fields scrubbed through `automationStudioWithoutRunSecrets`.
     - Uses `@fluxiq/contracts/environment-nodes`'s `z` and `@fluxiq/contracts/fluxnode`'s `jsonValueSchema` (zero direct `"zod"` import in `packages/fluxiq`).
     - Enforces remaining run purse (`budgetUsd`), validates strict JSON proposal shapes and matches against `availableActions`/`nodes` before returning to `resolveKnowledgeGap` (which also runs its internal `validateTeacherProposal`), records exact `{ calls, tokens, usd }` even on invalid/declined calls that spent tokens, masks run secrets and API-key patterns in errors, and fails closed to `{ status: "declined", reason }`.
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/goal-translator-adapter.ts` (164 lines): implements `GoalTranslator` for `createCachedGoalCompiler` over `SymbolicLlmCompleter`, enforcing run purse, validating via `goalSpecSchema`, tracking `{ calls, tokens, usd }` (including failed calls that spent tokens), masking secrets, and failing closed by throwing on missing completer, exhausted budget, invalid JSON, or invalid `GoalSpec` (so failed translations are never cached).
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/index.ts` (4 lines): re-exports both new adapters.

3. **Fixed double `resolveSymbolicGoal` call & wired real cost tracking and threading:**
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts` (708 lines):
     - Uses a host-level `createCachedGoalCompiler` wrapped in `AsyncLocalStorage<GoalTranslator>` so translations cache by SHA-256 `(normalizedGoal, inputSchemaSignature)` across runs while charging each run's own `costLedger` safely under concurrency.
     - Calls the translator fallback **only** when deterministic compilation returns `ambiguous` or `unsupported_intent` (never on `unsafe_unconfirmed`, `contradictory_constraints`, or `empty`).
     - Returns `goalResolutionError` (and omits `compileGoal`) when `prepare()` fails goal resolution, eliminating the second `resolveSymbolicGoal` / `compileGoal` invocation in `symbolic-run.ts`.
     - Constructs per-run `teacherAdapter` and `goalTranslatorAdapter` from `ports.llmCompleter ?? request.llmCompleter ?? options.llmCompleter` sharing one `costLedger`, and forwards `goalTranslation`, `teacherPort`, `gapRecordings`, `onGapResolution`, and `getLlmCost`.
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts` (739 lines):
     - Short-circuits immediately on `binding.goalResolutionError`.
     - Threads `budgetUsd`, `modelCaller`, and `llmCompleter` into `symbolicHost.prepare(...)`, and passes `teacherPort`, `gapRecordings`, and wrapped `onGapResolution` into `runSymbolicFluxNode`.
     - Emits `symbolic.goal_translated` and `symbolic.teacher_escalation.<n>` step events and a `cost` event (narrowing `budgetUsd` via `run.budgetUsd ?? input.options.budgetUsd`) when `runCost.calls > 0`.
     - Populates `FluxNodeRunResult.cost` from `binding.getLlmCost()` (falling back to `{ calls: outcome.llmCalls, tokens: 0, usd: 0 }` only when `getLlmCost` is absent, and `{ calls: 0, tokens: 0, usd: 0 }` for pure symbolic runs).
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/run-fluxnode.ts` (377 lines) & `packages/fluxiq/src/framework/automation-service/service/fluxnode/create-fluxnode-service.ts` (556 lines): thread optional `llmCompleter` and per-run `modelCaller` (`run.payer ?? context.modelCaller`) into `runFluxNodeSymbolic` / `FluxNodeSymbolicRuntimeRequest` for `symbolic-host-bridge.ts` integration.

4. **Added comprehensive hybrid test suite:**
   - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/symbolic-llm-hybrid.test.ts` (634 lines): 5 end-to-end/unit tests covering `teacherOnGap: "off"`, `teacherOnGap: "auto"` with secret/ref/hidden-attr isolation + offline verify + real cost + Attempt 2 zero-LLM replay, `repeatGuard` + `authorizeSymbolicAction` gating on teacher proposals, adapter fail-closed/budget/secret-masking behavior, `offline_recording` & `safe_probe` precedence, single-call `GoalTranslator` on both success and invalid-JSON failure, SHA-256 caching across runs, `unsafe_unconfirmed` / `contradictory_constraints` refusal at 0 calls, and `modelCaller`/`llmCompleter`/`budgetUsd` request threading.

## Commands run and observed results

- `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/runtime/connections/adapter/tests/ packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/`
  - Exit code `0`, `Test Files  4 passed (4)`, `Tests  24 passed (24)`, Duration `41.65s`:
    - `symbolic-llm-hybrid.test.ts`: 5 passed (1575ms)
    - `fluxnode-service-symbolic.test.ts`: 5 passed (2259ms)
    - `driver.test.ts`: 7 passed (78ms)
    - `symbolic-run.test.ts`: 7 passed (186ms)
- `pnpm --filter fluxiq exec tsc --noEmit 2>&1 | Select-String -Pattern "adapter/|fluxnode/symbolic/|run-fluxnode|create-fluxnode-service" | Select-Object -First 30`
  - First run caught `symbolic-run.ts(391,45): error TS2322: Type 'number | undefined' is not assignable to type 'number'`, fixed with `run.budgetUsd ?? input.options.budgetUsd`.
  - Re-run after fix: exit code `0`, no output (0 TypeScript errors in owned files).
- `node scripts/structure-audit.mjs 2>&1` (run prior to trimming `symbolic-llm-hybrid.test.ts`? No — re-run AFTER trimming `symbolic-llm-hybrid.test.ts` to 634 lines):
  - Exit code `1`, `structure-audit: 54 violation(s) across 6 rule(s)` (all other 52 FAILs are outside owned paths, in concurrent Lane 1 files under `runtime/models/`).
  - **0** `connections-zero-llm`, **0** `import-cycles`, **0** `imports`, **0** `file-lines`, **0** `swallowed-failure`, **0** `failure-as-empty`, **0** `statement-packing`, **0** `web-vocabulary` violations in owned files.
  - Only **2** owned-file findings remain, both expected `bounds-register` entries (cannot edit `scripts/structure-audit/bounds-register.json` — Must NOT touch):
    - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/goal-translator-adapter.ts:27`: `DEFAULT_GOAL_COMPILER_MAX_TOKENS` (`1024`)
    - `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/teacher-adapter.ts:21`: `DEFAULT_TEACHER_MAX_TOKENS` (`1024`)

## Not verified

- Full workspace `pnpm check` / full `tsc` across Lane 1's concurrently edited `runtime/models/` files (not run to avoid noise from in-flight parallel work).
- `symbolic-host-bridge.ts` wiring to `ModelRouterService` (Must NOT touch; reserved for serial integration after Lane 1 lands).
- Live provider HTTP calls against real LLM APIs (tests use deterministic structural `SymbolicLlmCompleter` spies).

## Open questions or contradictions found

1. **`gapRecordings` type discrepancy:** The brief specified `gapRecordings?: readonly OfflineFlowRecording[]`, but `resolveKnowledgeGap` / `findActionInRecordings` in `runtime/connections/knowledge-gap/` strictly require `readonly SymbolicFluxNodeTraceRecording[]` (`OfflineFlowRecording` lacks `action`, `actionKey`, `beforeStateSignature`, `afterStateSignature`, `diff`, and `dispatchResult`). Implemented `readonly gapRecordings?: readonly SymbolicFluxNodeTraceRecording[]` to match the real contract.
2. **Private `validateTeacherProposal`:** `validateTeacherProposal` in `runtime/connections/knowledge-gap/teacher-bridge.ts` is not exported (and `knowledge-gap/` is Must NOT touch). `teacher-adapter.ts` therefore validates proposals strictly with Zod + `availableActions`/`nodes` checks before returning them to `resolveKnowledgeGap`, which also executes its internal `validateTeacherProposal`.
3. **Integration follow-up for lead:** Register `DEFAULT_TEACHER_MAX_TOKENS` (`teacher-adapter.ts`) and `DEFAULT_GOAL_COMPILER_MAX_TOKENS` (`goal-translator-adapter.ts`) in `scripts/structure-audit/bounds-register.json` (class `"model-view"` or `"wire"`), and wire `ModelRouterService` as the `SymbolicLlmCompleter` in `packages/fluxiq/src/programs/_shared/symbolic-host-bridge.ts`.
