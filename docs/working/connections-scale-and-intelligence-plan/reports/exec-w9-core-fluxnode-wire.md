# Report: `exec-w9-core-fluxnode-wire`

## Outcome

Done. FluxIQ's production `createFluxNodeService` -> `runFluxNode` single FluxNode door now accepts `symbolic?: FluxNodeSymbolicRuntimePort` and ships a zero-stub reusable host (`createFluxNodeSymbolicHost`) backed by live Rust `createFxkmRuntimeSession` (with automatic TS reference fallback), real `compileSymbolicTraceToFlow`, real `verifyCompiledFlowOffline`, and real persisted-flow `replayCompiledSymbolicFlow`.

## What changed and why

- [create-fluxnode-service.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/create-fluxnode-service.ts): Added `symbolic?: FluxNodeSymbolicRuntimePort | undefined` to `FluxNodeServiceSource` and forwarded it into `FluxNodeRunContext` so every `FluxNodeService.start(...)` call with `reasoner: "symbolic"` enters `runFluxNode`.
- [symbolic-run.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/symbolic-run.ts):
  - Added optional `confirmActsAtStart?: boolean` to `FluxNodeSymbolicRuntimeRequest` so replay enforces the exact same `confirmActs: "at_start"` guard as exploration.
  - Added optional `close?: () => Promise<void> | void` to `FluxNodeSymbolicRuntimeBinding` and invoked it in `finally` so native `FxkmRuntimeSession` handles never leak.
  - Exported `resolveSymbolicGoal` so `default-host.ts` shares the exact same secret-stripping goal resolution logic.
- [default-host.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/default-host.ts) (new, 634 lines):
  - Exports `createMemorySymbolicCompiledFlowStore` and `createFluxNodeSymbolicHost` (plus associated types).
  - Mounts a live `LayeredModelDatabase` (`modelDb` or lazy `modelDbPaths` closed on `host.close()`) or accepts a pre-compiled `CompiledKnowledgeBase`.
  - Lazily opens `createFxkmRuntimeSession` on the first `decideStep` call (so clean replay never opens or warms a Rust session), strips secrets via `environmentViewWithoutSecrets`, relies on `fxkm-runtime-session.ts` for `showToModel: false` stripping and `WeakMap` client `ref` isolation, syncs `recordActionAttempt` with `driver.ts`'s `history`, and falls back transparently to `decideNextSymbolicStep` (with structured logging and on-demand triggered `NativeFxkmStore` slice loading when no `callerKb` was supplied) when a goal/env exceeds Rust parity (`> 64` actions or `extract_data.fromPattern`) or if Rust open/decide throws.
  - Implements real `verifyOffline`: validates step ordering and `beforeView`/`afterView` continuity, compiles via `compileSymbolicTraceToFlow`, and verifies via `verifyCompiledFlowOffline` against the recorded snapshots (no stub). Clears `lastVerifiedFlow` and fails closed on any compilation or verification error.
  - Implements real saved-flow persistence keyed by `JSON.stringify([flowId, environmentId, goalId])` (stored only after `verifyOffline` passes and `onSaveRecording` runs) and real `savedReplay` via `replayCompiledSymbolicFlow` with lasting-action scope + `hostPermission` + `confirmActsAtStart` enforcement before dispatch.
- [index.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/index.ts): Re-exported `./default-host.ts`.
- [fluxnode-service-symbolic.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/fluxnode-service-symbolic.test.ts) (new, 693 lines, marked `// @fluxiq-test-group real-sql`):
  - End-to-end production `createFluxNodeService` lifecycle against live `.fluxiq/models/global-model.fxkm` + compiled L2 `.fxkm` pack with throwing `llmProviderResolver`: Attempt 1 (`rust_fxkm` -> `compileSymbolicTraceToFlow` -> `verifyCompiledFlowOffline` -> persist Flow, `status: "achieved"`, `path: "explored"`, `cost: { calls: 0, tokens: 0, usd: 0 }`) and Attempt 2 against remapped client refs (`compiled_flow_replay`, `reasoningDecisions: 0`, `status: "achieved"`, `path: "replayed"`, `cost: { calls: 0, tokens: 0, usd: 0 }`, `rust_fxkm` not invoked).
  - Verifies lasting-action permission pause (`waiting_for_person`, `commit_order` never dispatched) on both explore and replay when `scope.acts: []`.
  - Verifies secret input, `showToModel: false`, and client `ref` stripping on captured Rust wire bytes while `automationStudioRunSecrets()` still delivers the secret to `dispatch`.
  - Verifies fail-closed `offline_engine_failed` (with `target_not_found` and no flow persisted) when a tampered recording (`beforeView.nodes: []`) hits the real `verifyOffline`.
  - Verifies automatic fallback logging (`event: "fallback", engine: "ts_reference"`) for `extract_data.fromPattern`.

## Commands run and observed results

- `pnpm exec vitest run packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/tests/` (final run): exited `0` — `Test Files  2 passed (2)`, `Tests  11 passed (11)` (`symbolic-run.test.ts`: 7 tests, 379ms; `fluxnode-service-symbolic.test.ts`: 4 tests, 1919ms; total duration 23.52s).
- `node scripts/typecheck-changed.mjs 2>&1 | Out-String; "EXIT=$LASTEXITCODE"` (final run): exited `0` — `typecheck-changed: 448 file(s) in 7 project(s), 0 error(s), 24.4 s`, `EXIT=0`. (Note: two earlier runs during concurrent sibling edits to `runtime/connections/goal-compiler/` exited `1` with empty output; the clean rerun immediately after exited `0`.)
- `node scripts/structure-audit.mjs` (final run): exited `0` — `structure-audit: passed (591 warning(s), 1113 baselined).` (0 FAILs).
  - Earlier audit caught `file-lines` (1019) and `swallowed-failure` (line 701 empty `catch`) and then `statement-packing` (5 lines) in `default-host.ts`; all fixed cleanly without touching `bounds-register.json`.

## Not verified

- Full monorepo `pnpm check` / `pnpm test` outside the symbolic test directory was not run (brief scoped checks to `symbolic/tests/`, `typecheck-changed.mjs`, and `structure-audit.mjs`).
- Live HTTP transport layer (`/api/fluxnode/v1`) and downstream `FluxIQWebExtension` integration were not run (outside owned paths); service API lifecycle (`register`, `start`, `events`, `get`) was tested directly via `createFluxNodeService`.
- Mid-run exception fallback from `fxkmSession.decideStep` throwing (as opposed to upfront parity fallback for `extract_data.fromPattern`) was implemented but not triggered by a dedicated fault-injection test.

## Open questions or contradictions found

- **Status literal naming:** The brief prose wrote `status: "completed"` for Attempt 1; FluxIQ's `FluxNodeRunResult` contract (`@fluxiq/contracts/fluxnode`) uses `status: "achieved"` (while `replayCompiledSymbolicFlow` returns `status: "completed"`). Tests assert `status: "achieved"` on `FluxNodeRunResult`.
- **Concurrent sibling work observed:** During the first vitest run, untracked `packages/fluxiq/src/runtime/connections/goal-compiler/parse-english-goal.ts` (outside owned paths, untouched) briefly threw `EnvironmentDefinitionError: environment.missing_attributes` at module load; the concurrent worker subsequently updated it and all tests/checks passed.
- **`packages/fluxiq/src/framework/automation-service/service/fluxnode/index.ts`** was not in owned paths so it was left untouched; callers import `createFluxNodeSymbolicHost` from `./symbolic/index.ts`.
