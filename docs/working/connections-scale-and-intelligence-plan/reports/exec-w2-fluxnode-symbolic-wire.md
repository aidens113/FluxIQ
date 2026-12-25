# Report: `exec-w2-fluxnode-symbolic-wire`

## Outcome

**Partial** — All owned implementation edits, strict typechecks (`0 error(s)`), and `structure-audit` checks on our source files (`symbolic-run.ts`, `run-fluxnode.ts`) are complete and clean. Final Vitest re-verification of `fluxnode-symbolic.test.ts` and `fluxnode-runs.test.ts` after the last 3 test-file fixes could not collect suites because parallel worker `exec-w2-fxkm-cutover` concurrently updated `packages/fluxiq/src/framework/persistence/automation/connections/model-db/writer.ts` to import `@fluxiq/fxkm` before linking `packages/fluxiq/node_modules/@fluxiq/fxkm`, and `packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/` exceeded the 25-file `directory-files` limit (25 pre-existing files + 1 new brief-assigned test file = 26).

## What changed and why

1. **Created [symbolic-run.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic-run.ts) (590 lines):**
   - Defines domain-neutral `FluxNodeSymbolicRuntimePort`, `FluxNodeSymbolicRuntimeRequest`, `FluxNodeSymbolicRuntimeBinding`, and `FluxNodeSymbolicRunInput`.
   - Implements `deriveSymbolicRepeatGuardConfig` mapping `resolvedOverrides.repeatPolicy` (`mode`, `allowSameViewActionRepeat`) into `SymbolicRepeatGuardConfig`.
   - Implements `runFluxNodeSymbolic(...)` calling `runSymbolicFluxNode(...)` from `../../../../runtime/connections/index.ts` (never calling `generateFlowBootstrapAdaptation`, `runRuntimeSession`, or `startRuntimeSession` — preserving the `engine-entry` invariant).
   - Preserves and enforces:
     - **Settings & provenance:** receives resolved settings, frame, overrides, and offline settings; `reasoner`, `recordings`, `offlineEngine`, and `repeatPolicy.*` provenance stay on `result.settings`.
     - **Secret stripping:** `request.inputs` uses `fluxNodeInputsWithoutSecrets`; `request.goalText` uses `fluxNodeSecretGoalInputs`; `attachNonSecretInputBindings` / `stripSecretsFromGoal` recursively strip declared secret names from `goal.inputBindings` while attaching non-secret inputs. Host callbacks still run inside `runWithAutomationStudioRunSecrets` so host-side dispatch can read secrets via `automationStudioRunSecrets()` without exposing them to the symbolic engine, proof trees, or recordings.
     - **Scope & permissions (`spec.scope.acts` / `fluxNodePermittedConsequences`):** `createScopedLastingPermissionPort` checks `FLUXNODE_ACT_CONSEQUENCES[request.lastingClass]` against `permittedConsequences`. Out-of-scope lasting acts (and unclassified `"lasting"` acts when `scope.acts` is empty) fail closed with `{ allowed: false, waitForPerson: true }` *before* calling `binding.onLastingPermission`, preventing host callbacks from bypassing `scope.acts`. Permitted acts still honor `binding.onLastingPermission` (if present) and `context.confirmActs === "at_start"`.
     - **Anti-double-act scope:** passes `binding.actScope ?? createSymbolicActScope()`.
     - **Goal resolution order:** `binding.goal` -> `spec.goalSpec` -> `binding.compileGoal` -> `createCachedGoalCompiler()` (zero-LLM grammar only, no translator); fails closed with `endingCode: "run_failed"` and `endingCause: "symbolic_goal_unavailable: ..."` if none resolves.
     - **Fail-closed missing runtime:** if `context.symbolic === undefined`, emits failed step `symbolic.runtime_unavailable` and returns `status: "failed"`, `endingCode: "run_failed"`, `endingCause: "symbolic_runtime_unavailable: ..."`, `$0.00` spend, never falling back to `"llm"`.
     - **Fail-closed offline gate:** passes `recordings: options.recordings`, `offlineEngine: options.offlineEngine`, and `verifyOffline: binding.verifyOffline`. Any `outcome.offline.status === "failed"` (or `outcome.endingCode === "offline_engine_failed"`) emits `offline` ended (`scope: "after_draft"`) + failed step `flow_bootstrap.offline_engine_failed` and returns `status: "failed"`, `endingCode: "offline_engine_failed"`, no `resumeHandle`.
     - **Contract-valid outcomes & events:** maps `"achieved"` -> `"achieved"` (`$0.00` cost: `{ calls: 0, tokens: 0, usd: 0 }`), `"knowledge_gap"` / `"waiting_for_person"` -> `"waiting_for_person"` (`waitingReason: "person"`, `resumeHandle`), `"permission_refused"` / `"failed"` -> `"failed"` (`endingCode: "run_failed"` with machine code prefix in `endingCause`, except offline failures which use `"offline_engine_failed"`). Derives `MAX_PERSON_TEXT` / `MAX_SHORT_TEXT` from `fluxNodeFieldSchemas` `.maxLength` and bounds `safeStepId` via `fluxNodeFieldSchemas.id.safeParse` (zero duplicated magic numbers; clean under `bounds-register`). Honors `spec.hasCheck` via `run.waitFor({ type: "check_needed", ... })` and `spec.outputs` via `validateJsonValue` / `fluxNodeInferredType`.
     - **Stop / timeout handling:** clears `options.timeoutMs` timer in `finally`; checks `run.stopRequested` before start, after `instruct` / `prepare`, and before every `dispatch` (returning `stopped` without executing another action).
     - **Pinned FluxNodes:** calls `fluxNodeRunPin(...)` so pinned symbolic runs preserve pin semantics.

2. **Updated [run-fluxnode.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/run-fluxnode.ts):**
   - Added optional `symbolic?: FluxNodeSymbolicRuntimePort | undefined` on `FluxNodeRunContext` and re-exported `FluxNodeSymbolicRuntimePort`, `FluxNodeSymbolicRuntimeRequest`, and `FluxNodeSymbolicRuntimeBinding`.
   - Read `reasoner` (`"llm" | "symbolic"`) and `teacherOnGap` (`"auto" | "off"`) directly from `resolvedSettings` (falling back to `options.reasoner ?? "llm"` / `options.teacherOnGap ?? "auto"`), because `overrides-frame.ts` (outside owned paths) currently omits copying those two fields onto `FluxNodeResolvedOptions`.
   - After settings resolution, secret extraction, `run.settings` provenance, and `offlineSettings` computation, branched `if (reasoner === "symbolic") return await runFluxNodeSymbolic(...)`. The default `"llm"` Answer First path below that line is untouched.

3. **Left [caller-options.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/caller-options.ts) untouched:**
   - `fluxNodePermittedConsequences` was already exported and reused directly by `symbolic-run.ts`; no changes were needed.

4. **Created [fluxnode-symbolic.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-symbolic.test.ts) (727 lines):**
   - Pure non-SQL unit/integration tests calling `runFluxNode(...)` directly and asserting `parseFluxNodeRunEvent` + `parseFluxNodeRunResult` on every run:
     - `reasoner: "symbolic"` routes to `runSymbolicFluxNode`, solves `createCatalogStoreABenchmark()` with `cost: { calls: 0, tokens: 0, usd: 0 }`, `offlineEngine: true`, `verifyOffline` called once, `generateFlowBootstrapAdaptation` never called, `reasoner` and `repeatPolicy.mode` provenance populated.
     - Unpermitted lasting act (`scope.acts: []`) pauses cleanly as `waiting_for_person` without executing `commit_order`, even when host `onLastingPermission` returns `{ allowed: true }`.
     - Permitted lasting act (`scope.acts: ["money"]`) denied by host `onLastingPermission` fails closed without executing `commit_order`.
     - Failing or omitted `verifyOffline` under `offlineEngine: true` fails closed with `endingCode: "offline_engine_failed"` (and `onSaveRecording` not called); `offlineEngine: false` succeeds and records `offlineEngine: false` plainly in `offline.note`.
     - Missing `context.symbolic` fails closed with `symbolic_runtime_unavailable` and never calls LLM.
     - Secret input (`format: "secret"`) is stripped from `request.inputs`, `goalText`, `goal.inputBindings`, captured recordings, emitted events, and final result while still readable via `automationStudioRunSecrets()` inside `binding.dispatch`.
     - `deriveSymbolicRepeatGuardConfig` maps `repeatPolicy`, `knowledge_gap` pauses cleanly as `waiting_for_person`, `spec.hasCheck: true` waits on `check_needed` and confirms `verdict: { label: "confirmed", by: "check" }`, and run-level `reasoner: "llm"` overrides `spec.options.reasoner: "symbolic"`.

## Commands run and observed results

1. **Pre-cutover Vitest run (initial version of `fluxnode-symbolic.test.ts` + `fluxnode-runs.test.ts`):**
   - Command: `pnpm exec vitest run packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-symbolic.test.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-runs.test.ts`
   - Observed: exit `1` — `fluxnode-runs.test.ts`: **5 passed (5)** in `6197ms`; `fluxnode-symbolic.test.ts`: **5 passed | 2 failed (7)** (`getAutomationStudioRunSecrets is not a function`, and `Test timed out in 5000ms` because synchronous `run.listen` fired before `run.waitFor` registered `this.waits.set`). Both test bugs were fixed (`automationStudioRunSecrets`, `queueMicrotask`).

2. **Typecheck (final version of our 3 files):**
   - Command: `node scripts/typecheck-changed.mjs -- packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic-run.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/run-fluxnode.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-symbolic.test.ts`
   - Observed: exit `0` — `typecheck-changed: 3 file(s) in 1 project(s), 0 error(s), 4.9 s`
   - (Initial `node scripts/typecheck-changed.mjs` without `-- <files>` exited `1` silently after `warning: in the working copy of 'docs/working/README.md'...`; targeted `-- <files>` caught 6 initial errors, all fixed.)

3. **Structure audit (final version of our files):**
   - Command: `node scripts/structure-audit.mjs 2>&1 | Select-String -Pattern 'FAIL|structure-audit:'`
   - Observed: exit `1` — `structure-audit: 7 violation(s) across 4 rule(s).`
     - Our `symbolic-run.ts` and `run-fluxnode.ts`: **0 violations** (fixed initial `bounds-register` and 995-line `file-lines` findings; `web-vocabulary`, `engine-entry`, `connections-zero-llm`, and barrel rules all clean).
     - `FAIL [directory-files] packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/: 26 source files exceeds the 25-file limit.` (25 pre-existing files in that directory + new `fluxnode-symbolic.test.ts`).
     - Other 6 violations belong to sibling / pre-existing files (`model-db/fxkm-kb-provider.ts`, `model-db/layered-db.ts`, `model-db/reader.ts`, `docs/working/README.md`).

4. **Post-fix Vitest re-runs (2 attempts, after sibling `exec-w2-fxkm-cutover` edited `model-db/writer.ts`):**
   - Command: `pnpm exec vitest run packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-symbolic.test.ts packages/fluxiq/src/framework/automation-service/service/fluxnode/tests/fluxnode-runs.test.ts`
   - Observed: exit `1` — both suites failed at collection:
     `Error: Failed to load url @fluxiq/fxkm (resolved id: @fluxiq/fxkm) in D:/FluxIQ_Connections_Experimental/packages/fluxiq/src/framework/persistence/automation/connections/model-db/writer.ts. Does the file exist?`
   - Check: `Test-Path 'packages\fluxiq\node_modules\@fluxiq\fxkm'` -> `False` (`packages\fxkm\package.json` -> `True`, `packages\fxkm\dist\index.js` -> `True`).

5. **Git status & line count checks (read-only):**
   - `git status --short -- 'packages/fluxiq/src/framework/automation-service/service/fluxnode'` -> `M run-fluxnode.ts`, `?? symbolic-run.ts`, `?? tests/fluxnode-symbolic.test.ts`.
   - Line counts: `symbolic-run.ts` -> `590`, `tests/fluxnode-symbolic.test.ts` -> `727`.

## Not verified

- Re-running `fluxnode-symbolic.test.ts` and `fluxnode-runs.test.ts` after the final test fixes (`automationStudioRunSecrets`, `settled: true`, `decideNextSymbolicStep`, `queueMicrotask`) — blocked until `exec-w2-fxkm-cutover` links `@fluxiq/fxkm` into `packages/fluxiq/node_modules/@fluxiq/fxkm`.
- Forwarding `symbolic` from `FluxNodeServiceSource` inside `create-fluxnode-service.ts` (outside owned paths).
- Full `pnpm check`, `pnpm test`, and `pnpm build` (not part of brief).

## Open questions or contradictions found

1. **`overrides-frame.ts` omits `reasoner` and `teacherOnGap`:** `fluxNodeResolvedSettingsView` does not copy `reasoner` or `teacherOnGap` onto `FluxNodeResolvedOptions`. `run-fluxnode.ts` reads them directly from `resolvedSettings` without modifying `overrides-frame.ts`; a follow-up should populate them in `overrides-frame.ts`.
2. **`service/fluxnode/tests/` directory capacity:** The folder already held 25 source files (at the `structure-audit` hard limit), so adding the brief-assigned `tests/fluxnode-symbolic.test.ts` brought it to 26. Lead should group older test files by feature prefix into a subfolder (outside this worker's owned paths).
3. **Contract enum mismatches vs. brief prose:** `FluxNodeRunStatus` uses `"achieved"` (not `"succeeded"`), `FLUXNODE_RUN_ENDING_CODES` contains only `["offline_engine_failed", "pipeline_failed", "run_failed"]` (so non-offline symbolic errors use `endingCode: "run_failed"` with the exact machine code prefix in `endingCause`), and `FluxNodeTeacherOnGapMode` is `"auto" | "off"` (no `"always"`/`"never"`).
4. **`SymbolicRepeatGuardConfig` gap:** `runtime/connections/adapter/types.ts` exposes only `detectShortCycles` and `allowRepeatableActions`. Other `repeatPolicy` thresholds (`exactRepeatLimit`, `nearRepeatAt`, etc.) are forwarded on `FluxNodeSymbolicRuntimeRequest.repeatPolicy` and recorded in `result.settings`; `mode: "off"` disables short cycles without altering `repeat-guard.ts`'s `exact_repeat_unchanged_state` check.
5. **`create-fluxnode-service.ts` wiring:** `FluxNodeServiceSource` was outside owned paths, so `symbolic` is wired on `FluxNodeRunContext` in `run-fluxnode.ts` and awaits forwarding in `create-fluxnode-service.ts`.
6. **Transitive import of `model-db/writer.ts`:** Because `runtime/connections/index.ts` re-exports `inspector-api/`, importing `runSymbolicFluxNode` through the barrel pulls `model-db/writer.ts` (`@fluxiq/fxkm`) into Vite/Vitest collection. Re-run `fluxnode-symbolic.test.ts` and `fluxnode-runs.test.ts` once `exec-w2-fxkm-cutover` completes `pnpm install --offline`.
