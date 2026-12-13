# t1197 Embedded Local Mode (`fluxiq/local` & `FluxIQ.local()`)

## Outcome
Done. Implemented embedded zero-panel, zero-daemon local mode across `fluxiq/local` (`0.94.0`) and `@fluxiq/sdk` (`0.14.0`), including `createLocalFluxIQ`, `FluxIQ.local()`, environment re-exports on both `@fluxiq/sdk` entries (keeping `@fluxiq/sdk/client` browser-safe), and end-to-end real-SQL, SDK unit, build, typecheck, and structure-audit verification.

## What changed and why

### `fluxiq` (`0.94.0`)
- [`packages/fluxiq/package.json`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/package.json): Bumped version to `0.94.0` and added `"./local"` package export (`types: ./dist/local/index.d.ts`, `import: ./dist/local/index.js`).
- [`packages/fluxiq/src/local/types.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/types.ts): Defined `LocalActionOutcome`, `LocalEnvironmentBinding`, `LocalModelConfig`, `LocalFluxIQOptions`, and `LocalFluxIQ`.
- [`packages/fluxiq/src/local/model-binding.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/model-binding.ts): Implemented `prepareLocalModelResolver` and `bindLocalModel`. Validates keyed providers (`anthropic` / `deepseek`), model ids via `assertAutomationStudioLlmModelBinding` / `automationStudioLlmProviderDefaultModel`, resolves via `automationStudioKeyedProviderResolution` with an in-memory key callback that refuses outbound payloads containing the key (`request.outboundBody.includes(apiKey)`), accepts custom `AutomationStudioLlmProvider`, or binds `() => undefined` when `model` is omitted so saved Flows can replay at 0 calls without model setup.
- [`packages/fluxiq/src/local/execute-action.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/execute-action.ts): Implemented `executeLocalAction` for `server.execute_action` commands—validates `lasting` boolean, environment action prefix/name, Zod `action.params.safeParse(...)`, separates nested `environmentNodeParamSites` refs from params, screens secret node values from errors/messages/data/facts/captured views, and captures/checks views via `checkEnvironmentView`.
- [`packages/fluxiq/src/local/environment-bridge.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/environment-bridge.ts): Implemented `connectLocalEnvironments`—validates unique environment and `clientId` bindings, registers each environment via `registerEnvironment`, opens per-environment in-process sessions on `runtime.programs.clientGateway` with `metadata: { domainId: environment.id }`, auto-approves local owner pairing (`approvedByUserId: "local.owner"`), pushes initial secret-stripped views, handles `server.start_recording`, `server.stop_recording`, and `server.execute_action`, and exposes `record(environmentId, event)`, `refresh(environmentId)`, and `close()`.
- [`packages/fluxiq/src/local/create-local-fluxiq.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/create-local-fluxiq.ts): Implemented `createLocalFluxIQ`—prepares `dataDir` (or creates a temp dir removed on `close()`), boots `new FluxIQRuntime({ rootDir: dataDir, ..., loadEnv: false, envFiles: [], modelProvidersEnabled: false, iam: { profile: "local" } })`, initializes storage (`initializeFluxIQServerStorage`), binds the model resolver and local environments, serves `fluxNodeApiHandler(runtime.programs.fluxNodes)` on `127.0.0.1:0`, connects an isolated open-mode `NodeFluxIQ.connect(...)` client (`FLUXIQ_CONFIG_DIR` inside `runtime.paths.temp`), and attaches `dataDir`, `record`, `refresh`, `close`, and `[Symbol.asyncDispose]`.
- [`packages/fluxiq/src/local/index.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/index.ts): Barrel exporting `createLocalFluxIQ`, local types, `defineEnvironment`, `environmentNodeId` and environment types from `@fluxiq/contracts/environment-nodes`, and `defineFluxNode`, `pipeline`, `secret`, `z` plus FluxNode types from `@fluxiq/sdk`.
- [`packages/fluxiq/src/local/tests/local-fluxiq.test.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/fluxiq/src/local/tests/local-fluxiq.test.ts): Added `@fluxiq-test-group real-sql` integration & unit suite covering Run 1 exploration, Run 2 0-call replay, SQLite reopen 0-call replay on moved refs/paths with no model configured, `startRecording` / `record` / `stopRecording` / `listRecordings` / `deleteRecordings` / `onRecording` / `refresh`, keyed `anthropic`/`deepseek` resolution and validation without network calls (including leak refusal and no disk writes), temp dir cleanup + `executeLocalAction` ref/param splitting and secret screening, and `fluxiq/local` re-exports.

### `@fluxiq/sdk` (`0.14.0`)
- [`packages/sdk/package.json`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/package.json): Bumped version to `0.14.0`.
- [`packages/sdk/src/client.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/client.ts) and [`packages/sdk/src/index.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/index.ts): Re-exported `defineEnvironment`, `environmentNodeId`, and environment contract types from `@fluxiq/contracts/environment-nodes` while keeping `client.ts` free of Node imports (`FluxIQ.local` is absent from `@fluxiq/sdk/client`).
- [`packages/sdk/src/node/local-types.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/node/local-types.ts), [`packages/sdk/src/node/local-client.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/node/local-client.ts), [`packages/sdk/src/node/fluxiq.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/node/fluxiq.ts), [`packages/sdk/src/node/index.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/node/index.ts): Added Node-only `FluxIQ.local(options?)` and types; dynamically imports `"fluxiq/local"` through a variable specifier so `@fluxiq/sdk` keeps zero build dependency on `fluxiq`, throwing `SdkError("connection", ...)` when `fluxiq` is not installed.
- [`packages/sdk/src/node/tests/local.test.ts`](file:///C:/Users/osrs_/FluxStuff/!FluxIQ/packages/sdk/src/node/tests/local.test.ts): Added unit tests verifying re-exports, absence of `local` on `@fluxiq/sdk/client` and browser-safety of `client.ts`, missing-`fluxiq` `SdkError("connection")`, and `FluxIQ.local` forwarding.

## Commands run and observed results
All heavy builds and Vitest runs executed through `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- ...` in `C:\Users\osrs_\FluxStuff\!FluxIQ`:

1. `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- pnpm --filter @fluxiq/sdk build`
   - Result: Exit `0` (`@fluxiq/sdk@0.14.0 build`, cache reuse stamp matched).
2. `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- pnpm --filter fluxiq build`
   - Result: Exit `0` (`fluxiq@0.94.0 build`, `22059 file(s)`, `126613 ms`).
3. `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- pnpm --filter @fluxiq/sdk exec vitest run src/node/tests/local.test.ts src/node/tests/fluxiq.test.ts src/client/tests/fluxiq.test.ts`
   - Result: Exit `0` — `Test Files 3 passed (3)`, `Tests 25 passed (25)` (`src/node/tests/fluxiq.test.ts` 7, `src/client/tests/fluxiq.test.ts` 12, `src/node/tests/local.test.ts` 6).
4. `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- pnpm --filter fluxiq exec vitest run src/local/tests/local-fluxiq.test.ts`
   - Result: Exit `0` — `Test Files 1 passed (1)`, `Tests 5 passed (5)` (`160.48s`).
5. `node C:/Users/osrs_/FluxStuff/fxwork/.heavy-slots/heavy-slot.mjs run t1197-w1 -- pnpm --filter fluxiq exec vitest run src/runtime/llm/provider-task/tests/no-web-words.test.ts`
   - Result: Exit `0` — `Test Files 1 passed (1)`, `Tests 2 passed (2)`.
6. `node scripts/typecheck-changed.mjs`
   - Result: Exit `0` — `typecheck-changed: 14 file(s) in 2 project(s), 0 error(s), 12.1 s`.
7. `node scripts/structure-audit.mjs`
   - Result: Exit `0` — `structure-audit: passed (483 warning(s), 1113 baselined).` (Note: `packages/fluxiq/src/local/tests/local-fluxiq.test.ts` triggers an advisory `[file-lines]` warning at >400 lines; zero audit errors.)

## Not verified
- Live network requests against Anthropic or DeepSeek HTTP APIs (per test scope, keyed provider resolution and secret-leak checking were tested offline without live network calls).
- Full repository Vitest suites outside the targeted suites listed above.
- Multi-environment concurrent execution in one `createLocalFluxIQ` call (`registerEnvironment` currently throws `environment.register.instance_taken` on a second environment in one `FluxIQ` runtime until Core phase-2 runtime routing lands, as noted in `register-environment.ts`).

## Open questions or contradictions found
- During end-to-end testing, an unverified (`judge: "off"`, no `check`) action-only Flow with no `lasting` acts (`acts: []`) and no read rows could explore via `complete({ answer })`, yet failed 0-call replay because `flow-stage.ts` calls completion checking with `{ summary: WHOLE_RUN }` (omitting `answer`) while `completion/check.ts` refuses completion when `rows.totalRows === 0`, `acts.length === 0`, `statesHeld === 0` (`judge: "off"`), and `answerText === undefined`. Using a scoped lasting act (`confirm` with `lasting: "change"`) in the counter kiosk environment verified both Run 1 exploration and 0-call Run 2 / post-reopen SQLite replay cleanly.
- Working tree also contained pre-existing unrelated modifications/untracked docs from another task (`README.md`, `docs/fluxnodes/README.md`, `docs/fluxnodes/examples/connecting-to-servers.md`, `docs/working/fluxnode-plan/reports/t1197-local-docs.md`); none of those were touched.
