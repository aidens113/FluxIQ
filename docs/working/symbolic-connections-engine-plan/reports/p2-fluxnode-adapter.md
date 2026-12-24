# Worker Report: p2-fluxnode-adapter

## Outcome

Done.

## What Changed and Why

Implemented `packages/fluxiq/src/runtime/connections/adapter/` to bridge FluxNode runs into the deterministic symbolic Connections Engine with replay-first execution, repeat-policy enforcement, fail-closed lasting-action permission and anti-double-act protection, secret-stripped recording capture, and fail-closed Offline Engine verification:

- `packages/fluxiq/src/runtime/connections/adapter/types.ts`: Defined strict TypeScript contracts (`SymbolicFluxNodeRunInput`, `SymbolicFluxNodeRunOutcome`, `SymbolicFluxNodeTraceRecording`, `SymbolicLastingPermissionPort`, `SymbolicOfflineVerifierPort`, `SymbolicReplayPort`, `SymbolicRepeatGuardConfig`, `SymbolicActScope`, `SymbolicPermissionAuthorizationInput`, `SymbolicPermissionAuthorizationResult`, `SymbolicFluxNodeDriver`).
- `packages/fluxiq/src/runtime/connections/adapter/repeat-guard.ts`: Implemented `createSymbolicRepeatGuard(config)` enforcing `repeatPolicy` invariants without silent symptom caps — blocks exact `action + target + params` repeats on an unchanged `stateSignature` unless `environment.actions[action].repeatable === true`, detects multi-step short cycles returning to a previously executed `(stateSignature, actionKey)`, and returns exact machine-readable refusal reasons (`exact_repeat_unchanged_state` / `short_cycle_detected`).
- `packages/fluxiq/src/runtime/connections/adapter/permission-gate.ts`: Implemented `createSymbolicActScope()` and fail-closed `authorizeSymbolicAction(...)` — refuses undeclared actions, classifies lasting actions via `environment.actions[action].lasting`, `environment.lastingAct`, or `safety === "lasting"`, blocks duplicate lasting acts on the same target identity via `actScope` (`double_lasting_act_refused`), and refuses execution as `waiting_for_person` / `permission_refused` before dispatch when `onLastingPermission` is absent or denies.
- `packages/fluxiq/src/runtime/connections/adapter/driver.ts`: Implemented `runSymbolicFluxNode(input)` and `createSymbolicFluxNodeDriver(defaults)`:
  1. Replay fast path via `savedReplay`: returns `status: "achieved"`, `path: "replayed"`, `reasoningDecisions: 0`, `llmCalls: 0`, skipping offline verification only on a clean replay with nothing to repair (`offline.status: "skipped_clean_replay"`). Failed/needs-repair replays fall through on `path: "repaired"`.
  2. Symbolic solve loop: runs `ingestEnvironmentView` (with `groundAttributeText` and `environmentViewWithoutSecrets`) -> `runStratifiedInference` -> `decideNextSymbolicStep` -> `repeatGuard` -> `authorizeSymbolicAction` -> `actScope.markSent` -> `dispatch`, capturing secret-free `SymbolicFluxNodeTraceRecording` entries (`beforeView`, `afterView`, `diff`, `action`, `dispatchResult`, `proofTree`) on every step. Pauses cleanly on `KnowledgeGap` with full `proofTrees` for Phase 3 orchestration.
  3. Mandatory Offline Engine gate: invokes `verifyOffline(recordings)` whenever exploration/repair captured recordings and `options.offlineEngine !== false`; fails closed with `status: "failed"`, `endingCode: "offline_engine_failed"` if verification fails or no verifier port was provided. When `options.offlineEngine === false`, records `offline: { status: "disabled_by_setting" }` plainly.
- `packages/fluxiq/src/runtime/connections/adapter/index.ts`: Directory barrel exporting all adapter modules.
- `packages/fluxiq/src/runtime/connections/adapter/tests/driver.test.ts`: 7 tests proving end-to-end symbolic goal achievement (`llmCalls: 0`, offline verified, attempt-2 native replay with `reasoningDecisions: 0`), unpermitted lasting act refusal before dispatch, dynamic `lastingAct` / `safety: "lasting"` fail-closed refusal, `actScope` anti-double-act protection, `repeatGuard` unchanged-view refusal + `repeatable: true` exemption + short-cycle detection, `offline_engine_failed` fail-closed behavior + `offlineEngine: false` reporting, and `KnowledgeGap` pause + secret stripping on Auth Detour Portal.

## Commands Run and Observed Results

1. `pnpm --filter fluxiq exec vitest run src/runtime/connections/adapter`
   - Exit code `0`: `Test Files 1 passed (1)`, `Tests 7 passed (7)` in `3.94s`.
2. `node scripts/typecheck-changed.mjs`
   - Exit code `1`: `0` errors in `packages/fluxiq/src/runtime/connections/adapter/**`. The single reported error is in a sibling parallel lane outside our ownership: `src/runtime/connections/inspector-api/tests/service.test.ts(101,12)`.
3. `node scripts/structure-audit.mjs --rule web-vocabulary --rule module-reach --rule bounds-register`
   - Exit code `1`: `0` violations in `packages/fluxiq/src/runtime/connections/adapter/**` across `web-vocabulary`, `module-reach`, and `bounds-register`. All 9 reported `bounds-register` violations are in sibling parallel lanes (`apps/web/...` and `packages/fluxiq/src/runtime/connections/flow-compiler/...`) listed under Must not touch.
4. Additional audit sweep (`--rule imports --rule naming --rule exported-values --rule file-lines --rule test-placement --rule as-never --rule swallowed-failure`):
   - `0` violations in `packages/fluxiq/src/runtime/connections/adapter/**` (only advisory `file-lines` warnings at 502 and 760 lines vs the 800-line hard limit).

## Not Verified

- Re-exporting `./adapter/index.ts` from `packages/fluxiq/src/runtime/connections/index.ts` was intentionally not done because `packages/fluxiq/src/runtime/connections/index.ts` is in the Must not touch list (for supervisor integration after parallel Phase 2 lanes finish).
- Full repo `pnpm check` was not run because sibling Phase 2 workers are concurrently editing `apps/web/`, `inspector-api/`, and `flow-compiler/`.

## Open Questions or Contradictions Found

None.
