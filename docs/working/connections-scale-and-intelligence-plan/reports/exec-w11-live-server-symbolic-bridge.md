# exec-w11: Live Server Symbolic Bridge

## Outcome
Done. `GlobalProgramRuntime` (`packages/fluxiq/src/programs/_shared/runtime.ts`) now mounts a reusable, domain-neutral `FluxNodeSymbolicHost` over the runtime's own `ClientGatewayService` and `ClientGatewayRuntimeTransport` whenever a global `.fxkm` model pack is discovered. `D:\FluxIQWebExtension-Connections-Experimental\scripts\run-fluxiq-web.mjs` now points to `FluxIQ_Connections_Experimental`, exports the `.fxkm` model paths, and supports `--symbolic` / `FLUXIQ_REASONER=symbolic` via Core's real `FLUXIQ_SETTINGS_FILE` server layer.

## What changed and why
- Created [symbolic-host-bridge.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/programs/_shared/symbolic-host-bridge.ts) (371 lines, zero web vocabulary, zero new numeric bounds):
  - `discoverSymbolicModelPaths` checks `globalPath` in precedence order: `FLUXIQ_GLOBAL_MODEL_FXKM`, `<paths.root>/.fluxiq/models/global-model.fxkm`, `<paths.fluxiq>/models/global-model.fxkm`, and fallback `<coreRepoRoot>/.fluxiq/models/global-model.fxkm`; returns `undefined` cleanly if absent so startup never fails without models.
  - Collects deduplicated `envPaths` from `FLUXIQ_ENV_MODEL_FXKM` (single file or `path.delimiter`-separated list) and sorted `env-*.fxkm` files under `<paths.root>/.fluxiq/models/` (and `<paths.fluxiq>/models/` when distinct).
  - `createGlobalProgramSymbolicHost` wraps `createFluxNodeSymbolicHost` and:
    - Resolves the active `Environment` from `request.runtime?.environment`, `options.fluxNodeEnvironments`, or `options.runtimeBundles` (by runtime id, then active `domainId`).
    - Subscribes once to `clientGateway.onEvent` for `client.state_update` (`metadata.domainId` + `${domainId}.view`), validates via `environmentViewSchema` + strips secrets via `environmentViewWithoutSecrets`, and drops state on `session.disconnected`.
    - Picks the newest ready, non-recording session serving `domainId` (respecting `ClientGatewayRuntimeTransport.acting()` and `AutomationStudioHostLeaseScope.current()`) and pins it per run binding so `getView()` and `dispatch()` talk to the same client session.
    - Dispatches actions directly over the runtime's existing `ClientGatewayRuntimeTransport` (`kind: "execute_action"`, `actionType: "${domainId}.${req.action}"`, `outputId`, `parameters`, `lasting`, `target: { ref }`, `timeoutMs`) — reusing the real gateway command channel (avoiding `environmentRuntimeAdapter`, which expects saved Core identity records and drops `view` from replies) and feeding validated reply `payload.view` + `payload.data` straight back into the symbolic loop.
    - Unsubscribes gateway listeners, clears cached views, and closes the native `LayeredModelDatabase` handle inside `close()`.
- Updated [runtime.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/programs/_shared/runtime.ts) (+8/-1 lines; 735 lines total, well under 800):
  - Hoisted `const clientGatewayTransport = new ClientGatewayRuntimeTransport({ gateway: clientGateway });` so `runtime` and `symbolicHost` share the exact same transport instance (zero duplicate transport or gateway listeners).
  - Mounted `symbolicHost` into `createFluxNodeService({ ..., ...(symbolicHost ? { symbolic: symbolicHost } : {}) })`.
  - Chained `symbolicClosed ??= fluxNodesClosed.finally(() => symbolicHost?.close())` in `detach()` and awaited it in `settled()` so in-flight FluxNode runs drain before native `.fxkm` handles close.
- Updated [run-fluxiq-web.mjs](file:///D:/FluxIQWebExtension-Connections-Experimental/scripts/run-fluxiq-web.mjs):
  - Fixed `fluxiqRoot` from `../!FluxIQ` to `../FluxIQ_Connections_Experimental`.
  - Exports `FLUXIQ_GLOBAL_MODEL_FXKM` (`<fluxiqRoot>/.fluxiq/models/global-model.fxkm`) and `FLUXIQ_ENV_MODEL_FXKM` (`<repoRoot>/.fluxiq/models/env-web.fxkm`) when present.
  - Added `--symbolic` CLI flag (also triggered by `FLUXIQ_REASONER=symbolic`), which writes a valid v1 server settings JSON (`{ "version": 1, "settings": { "reasoner": "symbolic" } }`, merging with any pre-existing `FLUXIQ_SETTINGS_FILE`) to `.fluxiq/tmp/fluxiq-settings-symbolic.json` and sets `FLUXIQ_SETTINGS_FILE` so Core's real `SERVER_FILE_REGISTRY` / `reasonerSetting` layer resolves `"symbolic"` while still allowing panel workspace/project, client, FluxNode, and single-run overrides to toggle `"symbolic"` / `"llm"`.
- Added [symbolic-host-bridge.test.ts](file:///d:/FluxIQ_Connections_Experimental/packages/fluxiq/src/programs/_shared/tests/symbolic-host-bridge.test.ts) covering:
  - `discoverSymbolicModelPaths` precedence, `env-*.fxkm` discovery, deduplication, and absent-global return.
  - Real `ClientGatewayService` + `ClientGatewayRuntimeTransport` socket-level explore (`server.execute_action` -> `client.action_result`, Rust `fxkm`, real `verifyCompiledFlowOffline`, 0 LLM calls) followed by remapped-ref `compiled_flow_replay` (`reasoningDecisions: 0`).
  - Real `FluxIQ.create()` -> `fluxiq.setup()` -> `registerEnvironment()` -> `fluxiq.programs.clientGateway` -> `fluxiq.programs.fluxNodes` end-to-end symbolic run reaching `order_confirmed` with 0 LLM calls and clean `fluxiq.close()`.

## How to start the live server (for the user)
```powershell
cd D:\FluxIQWebExtension-Connections-Experimental
# Production panel build with symbolic reasoner as server default:
node scripts/run-fluxiq-web.mjs --symbolic
# (Or with hot-reloading Next dev server:)
node scripts/run-fluxiq-web.mjs --symbolic --dev
# (Or via env var:)
$env:FLUXIQ_REASONER = "symbolic"; pnpm dev
```
Note: Panel workspace/project Settings (`reasoner`: `"llm"` | `"symbolic"`), FluxNode `options.reasoner`, or per-run overrides can still switch individual runs or projects between `"symbolic"` and `"llm"`.

## Commands run and observed results
- `pnpm exec vitest run --pool=forks --poolOptions.forks.singleFork packages/fluxiq/src/programs/_shared/tests/symbolic-host-bridge.test.ts` -> exit 0; `Test Files 1 passed (1)`, `Tests 3 passed (3) 3303ms` (logged `engine_selected: rust_fxkm`, `verify_offline: ok: true, stepsVerified: 3`).
- `node scripts/typecheck-changed.mjs` -> exit 1 (`typecheck-changed: 479 file(s) in 7 project(s), 2 error(s), 23.6 s`), with **0 errors in owned files**; the 2 errors are solely in another worker's `src/framework/automation-service/service/fluxnode/symbolic/teacher-adapter.ts` (`TS2307: Cannot find module 'zod'` and `TS7006`). Prior run before test-3 env-var tweak was `typecheck-changed: 465 file(s) in 7 project(s), 0 error(s), 21.9 s`.
- `node scripts/structure-audit.mjs` (Core, after `runtime.ts` `.finally()` fix) -> exit 0 (`structure-audit: passed (600 warning(s), 1113 baselined).`) on the clean run; a later run after concurrent edits elsewhere reported 8 `bounds-register` violations solely in `packages/contracts/src/platform/model-keys/router.ts` and `packages/fluxiq/src/runtime/models/catalog/provider-catalog.ts` (0 in owned files).
- `node scripts/structure-audit.mjs` (WebExtension) -> exit 0 (`structure-audit: passed (207 warning(s), 482 baselined).`).
- `node --check D:\FluxIQWebExtension-Connections-Experimental\scripts\run-fluxiq-web.mjs` -> exit 0.

## Not verified
- Live interactive end-to-end run with the real Chrome Extension (`apps/extension/dist/chrome`) connected to a running `run-fluxiq-web.mjs --symbolic` server was not started (no live browser test requested here, and no background server left running).
- Running `node scripts/run-fluxiq-web.mjs --symbolic` against `D:\FluxIQWebExtension-Connections-Experimental` directly was not executed (see finding below).

## Open questions or contradictions found
- **Storage layout blocker to watch for in WebExtension launcher:** `D:\FluxIQWebExtension-Connections-Experimental\.fluxiq` currently contains `datasets/` and `models/` without `config.json`. When our test wrote `.fluxiq/models/env-catalog.fxkm` into a fresh temp root before `fluxiq.setup()`, `inspectFluxIQStorage()` classified the folder as v1 and threw `FluxIQ storage layout v1 requires migrateStorage() before v2 setup.`. Running `setup-fluxiq.mjs` against `D:\FluxIQWebExtension-Connections-Experimental` may hit the same error unless `config.json` already exists or `storage-layout.ts` ignores `datasets/` and `models/`. (Not modified here because `storage-layout.ts` is outside owned paths.)
- **`run-fluxnode.ts` acting scope:** In `run-fluxnode.ts`, the `reasoner === "symbolic"` branch does not wrap `runFluxNodeSymbolic` in `ClientGatewayRuntimeTransport.actingFor(acting, ...)`. `symbolic-host-bridge.ts` already enforces `ClientGatewayRuntimeTransport.acting()` whenever set, so wrapping the symbolic branch in `run-fluxnode.ts` (separate edit) is recommended for full multi-user session pinning.
- **Unrelated concurrent Core `bounds-register` violations:** A later Core `structure-audit.mjs` run flagged `packages/contracts/src/platform/model-keys/router.ts` and `packages/fluxiq/src/runtime/models/catalog/provider-catalog.ts` (outside owned paths; 0 violations in our files).
