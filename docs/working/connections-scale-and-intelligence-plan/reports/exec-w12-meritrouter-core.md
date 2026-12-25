# Execution Report: W12 Core-Native MeritRouter Multi-Provider Engine (Lane 1)

## Outcome
Done. FluxIQ Core now has a built-in, zero-sidecar MeritRouter multi-provider LLM engine covering all 26 specified built-in providers plus `custom` (27 total), with browser-pure contracts and provider catalog, OpenAI-compatible wire adapter with MeritRouter quirk flags, two-tier key→endpoint failover, SQLite persistence port, Secret Keys router endpoints, and `createProgramModelRouterBridge(...)` ready for one-line wiring in `programs/_shared/runtime.ts`.

## What Changed and Why

1. **Browser-pure Contracts (`packages/contracts/src/platform/model-keys/`):**
   - Added `providers.ts` defining all 27 `MODEL_PROVIDER_IDS`, `ModelProviderId`, `ModelApiKind` (`openai_compatible | anthropic | google_gemini`), `ModelKeyPolicy` (`required | optional | none`), `ModelBillingClass` (`free | paid | local`), `ModelProviderGroup`, `ModelAuthStyle`, `ModelTokenLimitParam`, `ModelPromptCacheStyle`, `ModelQuotaScope`, `ModelListShape`, `ModelKeyInfoShape`, `isModelProviderId`, and `normalizeModelProviderId`.
   - Added `router.ts` defining `MODEL_ROUTER_ROLES` (`assistant | builder | judge | teacher | goal_compiler`), `ModelPaidPolicy`, `ModelRoutingPrefer`, `EndpointOverrideMode`, `EndpointOverride`, `KeyHealthStatus`, `EndpointHealthStatus`, `ModelKeyRouterMeta`, `ModelRouterSettings`, `ModelRouterStatus`, `ModelKeyProbeResult`, `ModelEndpointProbeResponse`, `ModelDiscoveryResult`, `DEFAULT_MODEL_ROUTER_SETTINGS`, `readModelKeyRouterMeta`, and `sanitizeModelRouterSettings`.
   - Updated `model-access.ts` so `MODEL_ACCESS_PROVIDERS = MODEL_PROVIDER_IDS` and `ModelAccessProvider = ModelProviderId`.
   - Updated `index.ts` barrel and `tests/model-access.test.ts` (asserting `"openai"` is now valid and `"unknown_provider"` is rejected).

2. **Browser-pure Provider Catalog (`packages/fluxiq/src/runtime/models/catalog/`):**
   - Added `provider-catalog.ts` with authoritative metadata for all 27 providers (displayName, group, defaultBaseUrl, apiKind, keyPolicy, local, requiresAccountId, supportsFreeTier, keyUrl, quirk flags, modelListShape/fallbackUrl, keyInfoUrl/keyInfoShape, suggestedModels).
   - No `FluxBotV2` headers or branding anywhere (OpenRouter omits `X-Title`).
   - Updated `default-model.ts` to accept all 27 `ModelProviderId`s and allow vendor-prefixed `org/model` ids on OpenAI-compatible/aggregator hosts without false mismatch errors.
   - Re-exported through `catalog/index.ts` → `runtime/llm/models/index.ts` → existing `fluxiq/automation/llm-models` export in `packages/fluxiq/package.json` (no `package.json` edit required).

3. **OpenAI-Compatible Wire Adapter (`packages/fluxiq/src/runtime/models/providers/openai-compatible/`):**
   - Added `request-body.ts`, `response.ts`, `stream.ts`, `completion.ts`, `index.ts` and exported from `providers/index.ts`.
   - Supports `max_completion_tokens`, `systemRoleMode` (`system | developer | user_prefix`), `stripMessageName`, `unsupportedParams`, `renameParams`, `toolChoice`, `structuredOutputWithTools`, `imagesBase64Only`, `temperatureMax`, `promptCache`, `bodyExtras`, custom headers, reasoning tokens/effort, SSE streaming with reasoning/tool deltas, secret-in-request checks, redirect refusal, and HTTP 200 error-body passthrough.

4. **Core-Native MeritRouter Engine (`packages/fluxiq/src/runtime/models/router/`):**
   - Added modular files: `types.ts`, `errors.ts`, `breaker.ts`, `endpoint-health.ts`, `selector.ts`, `role-routing.ts`, `discovery.ts`, `key-probe.ts`, `endpoint-probe.ts`, `executor.ts`, `service.ts`, `index.ts`; exported from `runtime/models/index.ts`.
   - **Key fix caught by tests:** `executor.ts` now parses HTTP 200 error bodies with `errorInOkBody(...)` before falling back to `classifyProviderError(...)`, so HTTP 200 `{ error: { code: 402 } }` properly triggers `out_of_credits` key failover rather than generic `server`.
   - **Structure-audit fixes:** replaced `new URL(url)` in `discovery.ts` with `URLSearchParams` query append (`automation-address-parsing`), expanded single-line statement pairs (`statement-packing`), narrowed `SyntaxError` in `errors.ts` and removed silent JSON fallback in `model-router/store.ts` (`failure-as-empty`), annotated intentional best-effort cleanup catches (`swallowed-failure`), renamed `extractTextContent` → `extractReplyText` in `response.ts` (`web-vocabulary`).

5. **Persistence (`packages/fluxiq/src/framework/persistence/automation/model-router/`):**
   - Added `schema.ts`, `store.ts`, `index.ts` (and exported from `persistence/automation/index.ts`) implementing `ModelRouterPersistencePort` over SQLite with zero `runtime/` → `programs/` dependency.

6. **Secrets, LLM Runtime, Conversations, Secret Keys API, Bridge, Server, Local, SDK:**
   - Updated `runtime/models/secrets/session-key.ts` and `model-access/check-key.ts` (zero-token probing across all 27 providers, keyless local support).
   - Added `runtime/llm/openai-compatible/{provider.ts,panel-command.ts,index.ts}` and exported from `runtime/llm/provider-factories.ts`.
   - Updated `runtime/llm/{keyed-provider-resolution.ts,session-key-provider.ts,build-purse/priced.ts,caller-key-chat/model.ts,role-routing/starting-model.ts}` and `runtime/conversations/assistant/model/key-model-source.ts`.
   - Updated `programs/secret-keys/api/{contracts.ts,model-key-provider.ts,saved-key-check.ts,check-before-saving.ts,model-key-endpoints.ts,handlers.ts}`, `programs/secret-keys/index.ts`, and added `programs/secret-keys/api/router-endpoints.ts` (`router-status`, `update-router-settings`, `probe-key`, `probe-endpoints`, `discover-models`). Kept `programs/secret-keys/runtime/service.ts` untouched (774 lines).
   - Created `packages/fluxiq/src/programs/_shared/model-router-bridge.ts` exporting `createProgramModelRouterBridge(...)`. Did **not** touch `programs/_shared/runtime.ts`.
   - Updated `server/program-route/program-route.ts` line 483 (missing provider projects as `null` instead of defaulting to `"deepseek"`).
   - Updated `local/{types.ts,model-binding.ts}` and `packages/sdk/src/node/local-types.ts` to accept all 27 `ModelProviderId`s, optional `apiKey` for keyless/optional local providers, `baseUrl`, `accountId`, `apiKind`, and `customHeaders`.
   - Updated `programs/secret-keys/api/tests/model-key-writes.test.ts` (canonical provider id `"anthropic"`, display name `"Anthropic (Claude) key"`, `"unknown_vendor"` refusal, Cloudflare `accountId` requirement) and added `runtime/models/router/tests/router.test.ts`, `programs/secret-keys/api/tests/router-endpoints.test.ts`, and `framework/persistence/automation/model-router/tests/store.test.ts` (`@fluxiq-test-group real-sql`).

### One-Line Wiring Left for Lead (`packages/fluxiq/src/programs/_shared/runtime.ts`)
- Import `createProgramModelRouterBridge` from `./model-router-bridge.ts`, instantiate `const modelRouter = createProgramModelRouterBridge({ secretKeys, sessionKeyPorts, databasesDir: paths?.databases });`, pass `modelRouter.service` as the 7th argument to `registerSecretKeysApi(...)`, and call `void modelRouter.close()` during `detach()` / `settled()`.

## Commands Run and Observed Results

- `pnpm --filter @fluxiq/contracts build` → **exit 0** (`contracts:build` succeeded, stored 3229 files).
- `pnpm --filter @fluxiq/contracts exec vitest run src/platform/model-keys/tests/model-access.test.ts` → **exit 0** (`1 passed (1), 4 passed (4)`).
- `Push-Location packages/fluxiq; node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql src/runtime/models/router/tests/router.test.ts src/programs/secret-keys/ src/framework/persistence/automation/model-router/tests/store.test.ts src/local/tests/local-multi-client-and-model.test.ts` (initial run) → parallel: `2 failed | 30 passed (32)`, `4 failed | 308 passed (312)` (fixed test expectations + HTTP 200 error-body bug in `executor.ts`); real-sql: **4 passed (4), 21 passed (21)**.
- `Push-Location packages/fluxiq; node ../../scripts/vitest-groups.mjs --groups=parallel src/runtime/models/router/tests/router.test.ts src/programs/secret-keys/api/tests/model-key-writes.test.ts` (after fixes) → **exit 0** (`2 passed (2), 27 passed (27)`).
- `node scripts/typecheck-changed.mjs` (final run) → **exit 0** (`typecheck-changed: 519 file(s) in 7 project(s), 0 error(s), 26.1 s`).
- `node scripts/structure-audit.mjs` (final run) → `45 violation(s) across 1 rule(s)` — **100% only `bounds-register`** (43 in our owned files listed below, 2 in Lane 3's `symbolic/{goal-translator-adapter,teacher-adapter}.ts`). Zero violations in all other rules (`web-vocabulary`, `automation-address-parsing`, `failure-as-empty`, `statement-packing`, `swallowed-failure`, `importBoundaries`, `browserBundles`, `connections-zero-llm`, `file-lines`, `banned-names`).
- PowerShell closed-union scan across owned source dirs (`"anthropic" | "deepseek"` / `"deepseek" | "anthropic"` / `provider !== "anthropic" && provider !== "deepseek"`) → **0 hits**.

## New `bounds-register.json` Entries for Lead to Register (43 Owned Items)
- `packages/contracts/src/platform/model-keys/router.ts`: lines 216 `maxEndpointFallbacks`, 217 `maxPaidAttempts`, 218 `attemptTimeoutMs`, 293 `sanitizeModelRouterSettings:min:20`, 296 `sanitizeModelRouterSettings:min:10`, 299 `sanitizeModelRouterSettings:min:120000`
- `packages/fluxiq/src/runtime/models/catalog/provider-catalog.ts`: lines 156 `contextWindow`, 400 `temperatureMax`
- `packages/fluxiq/src/runtime/models/providers/openai-compatible/completion.ts`: lines 14 `DEFAULT_MAX_RESPONSE_BYTES`, 49 `executeOpenAiCompatibleCompletion:length:6`, 88 `executeOpenAiCompatibleCompletion:min:262144`
- `packages/fluxiq/src/runtime/models/providers/openai-compatible/stream.ts`: line 94 `readOpenAiCompatibleStream:slice:from:5`
- `packages/fluxiq/src/runtime/models/router/breaker.ts`: lines 29 `maxOpenSeconds`, 43 `ProviderCircuitBreakers.openDurationMs:min:10`
- `packages/fluxiq/src/runtime/models/router/discovery.ts`: lines 15 `DISCOVERY_TIMEOUT_MS`, 16 `DISCOVERY_MAX_PAGES`
- `packages/fluxiq/src/runtime/models/router/endpoint-health.ts`: lines 15 `DEFAULT_ATTEMPT_TIMEOUT_MS`, 214 `EndpointHealthTracker.recordPayloadTooLarge:slice:300`, 236 `EndpointHealthTracker.recordFailure:slice:300`
- `packages/fluxiq/src/runtime/models/router/endpoint-probe.ts`: lines 21 `DEFAULT_ENDPOINT_PROBE_TIMEOUT_MS`, 129 `maxTokens`, 158 `probeRouterEndpoints:slice:240`
- `packages/fluxiq/src/runtime/models/router/errors.ts`: lines 20 `MAX_COOLDOWN_MS`, 138 `parseCooldownMs:min:6`, 201 `extractErrorBody:slice:300`, 251 `classifyProviderError:slice:320`, 253 `classifyProviderError:slice:1500`, 284 `classifyProviderError:min:90000`, 285 `classifyProviderError:min:30000`
- `packages/fluxiq/src/runtime/models/router/executor.ts`: lines 41 `FINAL_ATTEMPT_MIN_TIMEOUT_MS`, 42 `MAX_COOLDOWN_WAIT_CYCLES`, 43 `MAX_TOTAL_COOLDOWN_WAIT_MS`, 44 `SHORT_RETRY_MAX_MS`, 56 `applyKeyFailureToState:slice:300`, 126 `maxTokens`, 132 `invokeAnthropicEndpoint:length:6`, 142 `timeoutMs`, 402 `maxEndpoints`, 515 `executeRoutedCompletion:slice:240`, 557 `retryAfterMs`
- `packages/fluxiq/src/runtime/models/router/key-probe.ts`: lines 11 `KEY_PROBE_TIMEOUT_MS`, 201 `probeModelKey:slice:400`, 215 `probeModelKey:slice:50`

## Not Verified
- Live HTTP calls against real external provider APIs (all HTTP tests used mocked `fetch`).
- Full `packages/fluxiq` build (`pnpm --filter fluxiq build`) or full repository `pnpm test` / `pnpm check` (left for lead after parallel lanes integrate `runtime.ts` and `bounds-register.json`).
- Wiring into `packages/fluxiq/src/programs/_shared/runtime.ts` (explicitly excluded from owned paths).
- UI/web consumer lanes (`packages/ui-components/**`, `apps/web/**`) — outside owned paths.
- Secondary note: did not re-run the entire 32-file `secret-keys` suite after the final 2-file test edit (re-ran only the 2 failing files, `router.test.ts` and `model-key-writes.test.ts`, plus the real-SQL group passed before that edit with no changes to non-test code except `executor.ts`).

## Open Questions or Contradictions Found
- **Provider ID list discrepancy vs `D:\MeritRouter` registry:** This brief explicitly specifies 26 built-in IDs including `xai`, `perplexity`, `novita`, `hyperbolic`, `github`, and `ollama_cloud` (underscore). `D:\MeritRouter\packages\router\src\providers\registry.ts` instead contains `scaleway`, `ovhcloud`, `zai`, `moonshot`, `vercel`, and `ollama-cloud` (hyphen). Followed the brief's exact 27-ID list (`normalizeModelProviderId` also maps `"ollama-cloud"` and display names to `"ollama_cloud"` via punctuation collapsing). Confirm whether `scaleway`, `ovhcloud`, `zai`, `moonshot`, or `vercel` should be added later.
- **Provider base URL discrepancies between `D:\MeritRouter` and `D:\FluxBotV2`:** Used `deepseek: https://api.deepseek.com` (matches existing Core `endpoints.ts` and MeritRouter), `together: https://api.together.ai/v1` (MeritRouter), `nebius: https://api.tokenfactory.nebius.com/v1` (MeritRouter), `llamacpp: http://127.0.0.1:8080/v1` (default overrideable via `baseUrl`).
- **`SecretKeys` model-key-endpoints provider normalization:** `save-model-key` now stores canonical `entry.id` (e.g. `"anthropic"`) and defaults `name` to `${entry.displayName} key` (`"Anthropic (Claude) key"`). Downstream callers/tests asserting the old `"Anthropic"` display-string `provider` field or `"Anthropic key"` default name should expect canonical ids.
