# Research W12: Core-Native MeritRouter, Existing LLMs Page Upgrade, and Symbolic↔LLM Hybrid Wiring

**Outcome:** Complete read-only audit and file-partitioned 3-lane execution plan. No source files, tests, external repos, or git state were modified.

---

## Executive Summary

1. **Both `D:\MeritRouter` (GitHub `aidens113/MeritRouter`, public `main`) and `D:\FluxBotV2` are present locally on disk.**
   - `D:\MeritRouter\packages\router\src\providers\registry.ts` defines **26 built-in providers** (plus custom config entries).
   - `D:\FluxBotV2\packages\manager\src\llm-router\` + `D:\FluxBotV2\packages\contracts\src\llm-router.ts` (summarized in `D:\FluxBotV2\docs\working\meritrouter-integration.md`) already distill MeritRouter into a lightweight, zero-sidecar, pure-routing engine (25 built-in + `custom`, missing `nvidia`).
2. **FluxIQ Core currently hardcodes `"anthropic"` and `"deepseek"` in 39 non-test source files** across `@fluxiq/contracts`, `packages/fluxiq`, `packages/ui-components`, `apps/web`, and `packages/sdk`, and has **no `/llms` or `/models` route** in `apps/web/src/app/(panel)/`.
   - FluxIQ's existing LLMs surface is **`/settings#ai-keys` + `#assistant-model`** (`apps/web/src/app/(panel)/settings/page.tsx` → `apps/web/src/features/settings-page/ui/SettingsPage.tsx` → `AiKeysSection.tsx` + `AssistantModelSection.tsx`, with `/security/keys` redirecting to `/settings#ai-keys`) plus Flow-level model selection (`apps/web/src/features/automation-studio/settings/`). Per user rule: **upgrade this surface in place; create NO separate router panel or `/router` route.**
3. **Symbolic↔LLM hybrid (`teacherOnGap: "auto"` + plain-English goal fallback) is designed at the contract and helper layers, but disconnected at runtime:**
   - `resolveKnowledgeGap` already exists (`packages/fluxiq/src/runtime/connections/knowledge-gap/teacher-bridge.ts:413-544`), yet `runSymbolicFluxNode` (`packages/fluxiq/src/runtime/connections/adapter/driver.ts:116-300`) never calls it and literally types `readonly llmCalls: 0` (`adapter/types.ts:297`).
   - `runFluxNodeSymbolic` (`symbolic-run.ts:181-300`) forwards `options.teacherOnGap` but passes no `teacherPort`, and `createGlobalProgramSymbolicHost` (`symbolic-host-bridge.ts:108-115`) passes neither `teacherPort` nor an LLM `compileGoal` fallback.
   - Bonus bug found: `default-host.ts:461` and `symbolic-run.ts:247` both call `resolveSymbolicGoal(...)`, which would invoke an LLM goal translator **twice** per run unless `default-host.ts` returns the resolved goal directly.
4. **Hard structural guardrails to respect (`scripts/structure-audit/config.mjs`):**
   - `connections-zero-llm` (`config.mjs:432-443`): `runtime/connections/` and `contracts/connections/` must NEVER import `runtime/llm/` or `runtime/models/`.
   - `importBoundaries` (`config.mjs:96-102`): `runtime/`, `framework/`, `core/`, etc. must NEVER import `programs/<name>/`.
   - `forbiddenImports` (`config.mjs:46-50`): `apps/web/src` must NEVER import `@fluxiq/contracts` directly (use `fluxiq/*` subpaths).
   - `browserBundles` (`config.mjs:143-172`): `runtime/llm/models/index.ts`, `contracts/src/platform.ts`, and `ui-components/src/index.ts` must stay free of Node built-ins.
   - `file-lines <= 800`: `programs/secret-keys/runtime/service.ts` is already **774 lines** and `programs/_shared/runtime.ts` is **735 lines** — do not inline new router logic into either file.
   - `boundsRegister` (`config.mjs:446-450`): every new fixed numeric bound must be registered in `scripts/structure-audit/bounds-register.json`.

---

## 1. Audit of `D:\MeritRouter` and `D:\FluxBotV2`

### 1.1 Source Locations Checked
- **GitHub `aidens113/MeritRouter`:** Public (`private: false`, branch `main`). Local checkout exists at `D:\MeritRouter`.
  - Key files inspected:
    - `D:\MeritRouter\packages\router\src\providers\registry.ts` (762 lines) — 26 built-in provider definitions + `resolveProviders`, `customProvider`, `rebaseUrl`, `ollamaHostRoot`, `expandUrl`, `chatUrl`, `requestHeaders`.
    - `D:\MeritRouter\packages\router\src\providers\key-test.ts` (69 lines) — zero-token `testKeyListing` via model listing; clears `auth_invalid` when listing succeeds.
    - `D:\MeritRouter\packages\router\src\providers\openai-compatible.ts` (91 lines) — `buildOpenAiBody` + `completeOpenAiCompatible` applying per-provider rules (`tokenLimitParam`, `unsupportedParams`, `renameParams`, `stripMessageName`, `toolChoice`, `structuredOutputWithTools`, `imagesBase64Only`, `temperatureMax`, `bodyExtras`, `promptCache`).
    - `D:\MeritRouter\packages\router\src\providers\errors.ts` (183 lines) — `ProviderErrorKind`, `extractErrorBody` (OpenAI/OpenRouter/Anthropic/Google/Cloudflare shapes), `classifyProviderError`, `NOT_IN_PLAN` / `CREDITS` / `OLLAMA_MONTHLY_USAGE` regexes, `errorInOkBody` (HTTP 200 error bodies), `isKeyFailure`.
    - `D:\MeritRouter\packages\router\src\providers\discovery.ts` (lines 1-160 of 727) — paginated Zod schemas for `openai`, `openrouter`, `google_native`, `cohere`, `cloudflare_search`, `anthropic`, `ollama_tags`, `lmstudio_native`, `deepinfra_list`, `ovh_catalog`.
    - `D:\MeritRouter\packages\router\src\routing\select.ts` (lines 1-120 of 389) — `isPaid`, `freeKeyOnly`, `paidPolicyFor`, `modelFamily`, reviewer independence (`avoidEndpoints`, `avoidFamilies`, `avoidProviders`).
- **`D:\FluxBotV2`:** Pure-routing MeritRouter embed already completed inside Manager:
  - `D:\FluxBotV2\docs\working\meritrouter-integration.md` (39 lines) — architecture record.
  - `D:\FluxBotV2\packages\contracts\src\llm-router.ts` (289 lines) — Zod schemas for 25 built-in + `custom`, billing classes, paid policies, key/endpoint health, settings, probe/test responses.
  - `D:\FluxBotV2\packages\manager\src\llm-router\providers.ts` (395 lines) — provider catalog + suggested models + `resolveProviderBaseUrl`.
  - `D:\FluxBotV2\packages\manager\src\llm-router\selector.ts` (438 lines) — `isKeyUsable`, `resolveQuotaUsage` (`quotaGroup` summing), `orderKeysForProvider` (paid policy → priority → LRU `selectedSeq` → `createdAt` → `keyId`), `planRoute` (overrides `force`/`prefer`/`block`, circuit breakers, HTTP 413 `maxInputTokens` hard skip, cooling skip, paid policy, exact model, sticky affinity, provider hint, price, latency, context window).
  - `D:\FluxBotV2\packages\manager\src\llm-router\executor.ts` (558 lines) — two-tier failover (`keyLevelFailure` rotates keys on same provider first; `payload_too_large` & `bad_request` skip endpoint without tripping breaker; `server`/`timeout`/`transport`/`unknown_model` trip breaker + next endpoint), cooldown wait loop (`findEarliestCoolingEndpoint`), `resolveAttemptTimeoutMs`.
  - `D:\FluxBotV2\packages\manager\src\llm-router\probe.ts` (242 lines) — concurrent `probeCandidateEndpoints` (`"Reply OK"`, `maxTokens: 8`, TTL 5 min, concurrency 4, respects `paidPolicy === 'never'`).
  - `D:\FluxBotV2\packages\manager\src\llm-router\routed-fetch.ts` (128 lines) — zero-socket in-process `createRoutedFetchAdapter` intercepting `/chat/completions` and `/messages`.
  - Other files present (not read in full): `breaker.ts`, `client.ts`, `db.ts`, `endpoint-health.ts`, `errors.ts`, `index.ts`, `routes.ts`, `service.ts`, `wire-codec.ts`. Dashboard UI files present under `D:\FluxBotV2\packages\dashboard\src\pages\llm-keys\` (`key-modal-validation.ts`, `key-modal.ts`, `key-row.ts`, `keys-tab.ts`).

### 1.2 Built-in Provider Matrix (26 Built-In + `custom` = 27 Total)

`MeritRouter` has **26 built-ins**; `FluxBotV2` has **25 built-ins + `custom`** (it omitted `nvidia`). FluxIQ Core should include **all 26 built-ins + `custom` (27 IDs)**:

| Category | Provider IDs | Notes & Discrepancies to Verify at Implementation |
| --- | --- | --- |
| Native adapters kept | `anthropic`, `deepseek` | Keep `anthropic/` (Messages API, `cache_control`, strict grammar) and `deepseek/` (off-peak UTC half-price, keep-alive streaming, `/user/balance` probe). `FluxBotV2` sets DeepSeek base URL to `https://api.deepseek.com/v1`; MeritRouter uses `https://api.deepseek.com` (both work, verify `/models` & `/user/balance`). |
| Core OpenAI-compat cloud | `openai`, `google`, `openrouter`, `groq`, `mistral`, `cerebras`, `cohere`, `cloudflare`, `sambanova`, `together`, `huggingface`, `nvidia` | **`nvidia` is in MeritRouter (`integrate.api.nvidia.com/v1`) and missing in `FluxBotV2`.** Discrepancy: `together` is `api.together.ai/v1` (MeritRouter) vs `api.together.xyz/v1` (FluxBotV2). `google` needs native model-list auth (`x-goog-api-key`) and `quotaScope: "project"`. `cloudflare` requires `accountId` in URL template. `openrouter` supports `/key` quota probe, `HTTP-Referer`/`X-OpenRouter-Title` (never copy `FluxBotV2`!). |
| Additional hosted OpenAI-compat | `ollama-cloud`, `fireworks`, `deepinfra`, `nebius`, `scaleway`, `ovhcloud`, `zai`, `moonshot`, `vercel` | Discrepancy: `nebius` is `api.tokenfactory.nebius.com/v1` (MeritRouter) vs `api.studio.nebius.com/v1` (FluxBotV2). `ollama-cloud` supports `/api/balance`. `ovhcloud` supports anonymous keyless tier (`keyPolicy: "optional"`). `zai` has documented `freeModelIds`. |
| Local keyless / optional-key | `ollama`, `lmstudio`, `llamacpp` | `ollama`: `keyPolicy: "none"`, `OLLAMA_HOST` env support, `127.0.0.1:11434/v1`, `/api/tags` + `/api/show`. `lmstudio`: `keyPolicy: "optional"`, `127.0.0.1:1234/v1`. Discrepancy: `llamacpp` has empty default URL in MeritRouter (port 9931 vs 8080) vs `http://127.0.0.1:8080/v1` in FluxBotV2. |
| Custom endpoint | `custom` | User-supplied `baseUrl`, `apiKind: "openai_compatible" \| "anthropic"`, `keyPolicy: "optional"`. |

### 1.3 What to Adapt vs. Explicitly Exclude

- **Adapt directly into FluxIQ Core (domain-neutral):**
  - 26 built-in provider definitions + `custom` with MeritRouter's quirk flags (`tokenLimitParam`, `unsupportedParams`, `renameParams`, `stripMessageName`, `toolChoice`, `structuredOutputWithTools`, `imagesBase64Only`, `temperatureMax`, `bodyExtras`, `promptCache`, `freeModelIds`, `keyInfoUrl`, `modelListShape`, `concurrency`, `quotaScope`, `keyPolicy`).
  - Multi-key pool on top of **FluxIQ's existing Secret Keys** (no second vault or `.master-key`): `billingClass` (`free_tier` | `paid_credits` | `paid_postpaid` | `trial`), `priority`, `quotaGroup`, `accountId`, `baseUrl`, `apiKind`, `rpm`/`rpd`/`tpm`/`tpd`, `monthlyCapUsd`, `prepaidBalanceUsd`, `expiresAt`.
  - Routing policy & failover from `FluxBotV2` + `MeritRouter`: `paidPolicy` (`never` | `on_free_exhaustion` | `preferred` | `premium`), `prefer` (`smallest_sufficient` | `most_capable`), `freeOnlyByKey`, `stickyEndpoints`, `maxEndpointFallbacks`, `maxPaidAttempts`, `attemptTimeoutMs`, `autoProbe`, per-endpoint/provider `overrides` (`force` | `prefer` | `block`), LRU rotation, cooldowns, circuit breakers, HTTP 413 `maxInputTokens` learning, two-tier failover, secret masking, and **role routing** (`assistant`, `builder`, `judge`, `teacher`, `goal_compiler`).
  - Zero-token key validation (`testKeyListing` from MeritRouter + DeepSeek `/user/balance` from FluxIQ Core + OpenRouter `/key` + Ollama Cloud `/api/balance`) before saving (`checkModelKeyBeforeSaving`), plus opt-in endpoint latency probing (`probeCandidateEndpoints`, respecting `paidPolicy === 'never'`).
  - Model discovery parsers (MeritRouter `discovery.ts` shapes) with `OPENAI`-list fallback URL.
- **Explicitly exclude:**
  - MeritRouter's separate Next.js panel (`apps/panel/`), `@modelcontextprotocol/sdk`, `better-sqlite3`, coding runners, git workspaces, brain/memory, labs, charters, and job scheduler.
  - Any `FluxBotV2` branding (`X-Title: FluxBotV2`, `VaultLockedError`, `@fluxbot/contracts`).
  - Any separate HTTP router sidecar socket (everything runs in-process inside Core).

---

## 2. Audit of FluxIQ Core's Current LLM, Panel, and Symbolic Stack

### 2.1 Complete List of All 39 Non-Test Files Hardcoding `"anthropic"` / `"deepseek"`

Verified via workspace scan across `packages/contracts/src`, `packages/fluxiq/src`, `packages/ui-components/src`, `apps/web/src`, `packages/sdk/src`, `apps/cli/src`:

| Layer | Files (hit count) |
| --- | --- |
| **Contracts (1)** | `packages/contracts/src/platform/model-keys/model-access.ts` (1 — line 21 `MODEL_ACCESS_PROVIDERS = ["anthropic", "deepseek"] as const`) |
| **Runtime Models (8)** | `packages/fluxiq/src/runtime/models/catalog/default-model.ts` (7), `catalog/deepseek.ts` (1), `providers/anthropic/messages.ts` (1), `providers/anthropic/pricing.ts` (1), `providers/deepseek/completion.ts` (1), `providers/deepseek/pricing.ts` (1), `secrets/model-access/check-key.ts` (2), `secrets/session-key.ts` (2) |
| **Runtime LLM (11)** | `packages/fluxiq/src/runtime/llm/keyed-provider-resolution.ts` (2), `session-key-provider.ts` (1), `build-purse/priced.ts` (1), `caller-key-chat/model.ts` (1), `role-routing/starting-model.ts` (1), `anthropic/panel-command.ts` (1), `anthropic/provider.ts` (3), `deepseek/panel-command.ts` (1), `deepseek/panel-command-key.ts` (1), `deepseek/provider.ts` (2), `deepseek/session-key.ts` (1) — plus `runtime/llm/provider-factories.ts` (lines 1-7) re-exports only DeepSeek + Anthropic |
| **Runtime Conversations (1)** | `packages/fluxiq/src/runtime/conversations/assistant/model/key-model-source.ts` (5) |
| **Programs: Secret Keys (4)** | `packages/fluxiq/src/programs/secret-keys/api/check-before-saving.ts` (1), `contracts.ts` (1), `model-key-endpoints.ts` (3), `model-key-provider.ts` (3) |
| **Server & Local & SDK (4)** | `packages/fluxiq/src/server/program-route/program-route.ts` (1 — line 483 defaults missing provider to `"deepseek"`), `packages/fluxiq/src/local/model-binding.ts` (2), `packages/fluxiq/src/local/types.ts` (1), `packages/sdk/src/node/local-types.ts` (1) |
| **UI Components (5)** | `packages/ui-components/src/chat/onboarding/access-from-readiness.ts` (2), `model-readiness.ts` (2), `packages/ui-components/src/model-access/contract/from-core.ts` (1), `key/providers.ts` (2), `state.ts` (1) |
| **Web Panel (5)** | `apps/web/src/features/automation-studio/settings/ai-provider-model.ts` (1), `flow-settings-model.ts` (6), `apps/web/src/features/model-keys/access/read-core-model-access.ts` (1), `port/create-panel-model-keys-port.ts` (1), `apps/web/src/features/settings-page/model/provider-models.ts` (2) |

*(Total: 1 + 8 + 11 + 1 + 4 + 4 + 5 + 5 = 39 non-test files.)*

### 2.2 How the Existing LLMs Page & Secret Keys Stack Work

- **No `/llms` route exists.** `apps/web/src/app/(panel)/` contains `settings/page.tsx` (`SettingsPage.tsx`, 54 lines), `settings/branding/`, `settings/saved-logins/`, `settings/[tool]/`, and `security/keys/page.tsx` (redirects to `/settings#ai-keys`).
- **Existing LLMs surface (`apps/web/src/features/settings-page/ui/`):**
  - `SettingsPage.tsx` (54 lines): renders `AiKeysSection` (`#ai-keys`, 140 lines), `AssistantModelSection` (`#assistant-model`, 54 lines), `AllowanceSection`, `ApiKeysSection`, `StartingHumannessSection`, `EngineSettingsSection`, `AppearanceSection`, `EngineToolsSection`.
  - `AiKeysSection.tsx` embeds `@fluxiq/ui-components`'s `ModelKeyCardView` (using `packages/ui-components/src/model-access/key/form.ts`, 96 lines, and `providers.ts`, 10 lines) + `KeyList`, `ReplaceKeyForm`, `RemoveKeyConfirm`, and workspace key consent line (`offer-key`, `set-default-key`).
  - `AssistantModelSection.tsx` picks `{ keyId, model }` using `modelsOfProvider` (`settings-page/model/provider-models.ts`, 9 lines).
  - `apps/web/src/features/model-keys/port/create-panel-model-keys-port.ts` (102 lines) talks to the `secret-keys` program endpoints (`snapshot`, `create-key`, `rotate-key`, `delete-key`) and subscribes to `sharedPanelChanges()` (`modelAccess` topic).
- **Secret Keys backend (`packages/fluxiq/src/programs/secret-keys/`):**
  - `api/handlers.ts` (342 lines): registers `snapshot`, `create-key`, `update-key`, `rotate-key`, `reveal-key`, `delete-key`, `set-default-key`, `get-assistant-model`, `set-assistant-model`, `offer-key`, plus `registerModelKeyWriteEndpoints` (`save-model-key`, `replace-model-key`, `remove-model-key` in `api/model-key-endpoints.ts`, 201 lines).
  - `api/check-before-saving.ts` (55 lines) + `runtime/models/secrets/model-access/check-key.ts` (80 lines): probes BEFORE saving; rejects `provider_refused` / `no_credit` without storing; records verdict into `AutomationStudioModelAccessLedger` (`runtime/models/secrets/model-access/ledger.ts`, 143 lines).
  - `runtime/model-key-settings.ts` (396 lines) + `runtime/models/secrets/caller-key-choice.ts` (87 lines): persists default key, assistant key/model, allowance, per-person choices (`personKeyChoices`), and workspace sharing consents (`keyOffers` — both `chosenForWorkspace` and `offeredByHolder` required for another person's key).
  - `runtime/service.ts` is **774 lines** (only 26 lines under the 800-line ceiling).
  - `programs/_shared/runtime.ts` is **735 lines** (lines 350-600 wire `sessionKeyPorts`, `keyChoices`, `modelAccessLedger`, `resolveSessionProvider`, `bindLlmExecutionProvider`, `conversations.bindModel`, `symbolicHost`, `createFluxNodeService`, `registerSecretKeysApi`).
- **Browser-bundle & import boundary constraints:**
  - `packages/fluxiq/src/runtime/llm/models/index.ts` (2 lines) re-exports `../../models/catalog/index.ts` and is in `browserBundles.entries` — keep `catalog/` pure (no Node built-ins).
  - `apps/web/src` imports model catalog via `fluxiq/automation/llm-models` (never `@fluxiq/contracts`).

### 2.3 Symbolic↔LLM Hybrid & Teacher-on-Gap Audit

Exact call chain today:
1. `programs/_shared/runtime.ts:456-457` → creates `symbolicHost = createGlobalProgramSymbolicHost(...)` and passes it into `createFluxNodeService({ ..., symbolic: symbolicHost })`.
   - `modelCaller` is NOT passed into `createGlobalProgramSymbolicHost` and `discoverSymbolicModelPaths` (`symbolic-host-bridge.ts:111`) returns `undefined` if no `global-model.fxkm` exists.
2. `create-fluxnode-service.ts:114` has optional `modelCaller?: AutomationStudioLlmModelCaller`, defaults owner to `OWNER` (`create-fluxnode-service.ts:130`).
3. `run-fluxnode.ts:175-189` resolves `reasoner` (`"symbolic"` | `"llm"`) and `teacherOnGap` (`"auto"` | `"off"`, default `"auto"` from `packages/contracts/src/settings/registry/entries/teacher-on-gap.ts`). Lines `234-255` call `runFluxNodeSymbolic(...)` **without passing `modelCaller` or any router/teacher binding**.
4. `symbolic-run.ts:247` calls `resolveSymbolicGoal(...)`, then lines `281-300` call `runSymbolicFluxNode(...)` with `teacherOnGap: input.options.teacherOnGap`, **no `teacherPort`**, and **no `gapRecordings`**.
5. **Duplicate goal compilation bug:** `default-host.ts:443-468` defines `effectiveCompileGoal` (tries `compilePlainEnglishGoalAsync` / `compilePlainEnglishGoal`, falls back to `ports.compileGoal`), calls `resolveSymbolicGoal(...)` inside `prepare()` at line 461, and does NOT return `goal` when `compileGoal` failed — and `symbolic-run.ts:247` calls `resolveSymbolicGoal(...)` **a second time**! If `ports.compileGoal` invokes an LLM, an uncached failure or non-deterministic call fires twice.
6. `runtime/connections/adapter/driver.ts:116-300`:
   - `runSymbolicFluxNode` does NOT accept `teacherPort` or `gapRecordings` in `SymbolicFluxNodeRunInput` (`adapter/types.ts:266-288`).
   - On `decision.status === "knowledge_gap"` (`driver.ts:251-269`), it returns immediately with `status: "knowledge_gap"` and `llmCalls: 0` — it **never calls `resolveKnowledgeGap`** (`runtime/connections/knowledge-gap/teacher-bridge.ts:413-544`), even though `resolveKnowledgeGap` already implements the exact 4-step order: `offline_recording` → `safe_probe` → `teacher` (only when `teacherOnGap === "auto"` and `teacherPort` provided, secret-free request + validated proposal) → `waiting_for_person`.
   - `SymbolicFluxNodeRunOutcome` (`adapter/types.ts:297`) literally hardcodes `readonly llmCalls: 0;`.
7. `runtime/connections/goal-compiler/compiler.ts:52-100` already supports an injected `translator?: GoalTranslator` port invoked at most once per SHA-256 `(normalizedGoal, inputSchemaSignature)` hash, deduplicated in-flight, and schema-validated via `goalSpecSchema`. `default-host.ts` bypasses `createCachedGoalCompiler` and calls `compilePlainEnglishGoalAsync` directly.
8. `symbolic-run.ts` (`mapSymbolicOutcomeToResult`) currently reports `ZERO_COST` (`symbolic-run.ts:61`) rather than accumulating actual router call/token/USD cost when a teacher or goal translator ran!

---

## 3. File-Partitioned 3-Lane Parallel Execution Plan

### Phase 0 (Serial Interface Lock — Before Dispatching Parallel Lanes)
Freeze these shared interfaces first so Lanes 1, 2, and 3 build concurrently with zero conflicts:
1. `packages/contracts/src/platform/model-keys/` exports:
   - `MODEL_ACCESS_PROVIDERS` (26 built-ins + `"custom"` = 27 IDs)
   - `LlmBillingClass`, `LlmPaidPolicy`, `LlmRoutingPrefer`, `LlmEndpointOverrideMode`, `LlmRoutingRole` (`"assistant" | "builder" | "judge" | "teacher" | "goal_compiler"`), `LlmKeyHealthStatus`, `LlmEndpointHealthStatus`, `LlmRouterKeyMeta`, `LlmRouterSettings`, `LlmRouterEndpoint`, `LlmRouterEndpointHealth`, `LlmCircuitBreakerStatus`, `LlmProviderCatalogEntry`, `LlmRouterStatusResponse`, `LlmKeyProbeResult`, `LlmEndpointProbeResponse`.
2. New `secret-keys` endpoint names in `packages/fluxiq/src/programs/secret-keys/api/contracts.ts`:
   - `routerStatus: "router-status"`, `updateRouterSettings: "update-router-settings"`, `probeKey: "probe-key"`, `probeEndpoints: "probe-endpoints"`, `discoverModels: "discover-models"`.
   - Existing `create-key`, `update-key`, `rotate-key`, `delete-key`, `save-model-key`, `replace-model-key`, `remove-model-key`, `set-default-key`, `set-assistant-model`, `offer-key` stay as the single key lifecycle API (extended with optional `routerMeta` on create/update — no separate key store!).
3. `fluxiq/automation/llm-models` subpath re-exporting the browser-safe provider catalog (all 26 built-ins + `custom`, display names, key URLs, `keyPolicy`, `local`, `requiresAccountId`, `supportsFreeTier`, `suggestedModels`, role list) so `apps/web` never imports `@fluxiq/contracts`.
4. `ModelRouterService` port interface in `packages/fluxiq/src/runtime/models/router/types.ts` (consumed by Lane 3's teacher and goal-translator adapters without importing `programs/`).
5. **No backward compatibility:** remove `"anthropic" | "deepseek"` closed unions and legacy `"host"` provider shims in the same unit across all callers and tests.

### Lane 1: Contracts + Core Multi-Provider MeritRouter Engine & Key Probing
**Owned paths (disjoint from Lanes 2 & 3):**
- `packages/contracts/src/platform/model-keys/`: `model-access.ts`, new `providers.ts`, new `router.ts`, `index.ts` (browser-pure!)
- `packages/fluxiq/src/runtime/models/catalog/`: `default-model.ts`, `deepseek.ts`, new `provider-catalog.ts` (26 built-ins + `custom`, browser-pure!), `index.ts`
- `packages/fluxiq/src/runtime/models/providers/`:
  - Keep & align `anthropic/messages.ts`, `anthropic/pricing.ts`, `deepseek/completion.ts`, `deepseek/pricing.ts`
  - Add `openai-compatible/` (`request-body.ts`, `completion.ts`, `stream.ts`, `response.ts`, `index.ts`) implementing MeritRouter's quirk flags
  - Update `providers/index.ts`
- `packages/fluxiq/src/runtime/models/router/` (new pure engine, zero external sidecars, zero coding-agent bloat):
  - `types.ts`, `errors.ts` (MeritRouter `extractErrorBody`, `classifyProviderError`, `errorInOkBody`, `NOT_IN_PLAN`, `maskSecrets`), `breaker.ts`, `endpoint-health.ts` (latency EMA + HTTP 413 `maxInputTokens` ceiling), `selector.ts` (paidPolicy + priority + LRU + quotaGroup + freeOnlyByKey + role preference + overrides + sticky), `discovery.ts` (all `ModelListShape` parsers + fallbackUrl), `key-probe.ts` (zero-token listing + DeepSeek `/user/balance` + OpenRouter `/key` + Ollama Cloud `/api/balance` + keyless local ping), `endpoint-probe.ts` (`"Reply OK"`, `maxTokens: 8`, respects `paidPolicy === "never"`), `role-routing.ts` (`assistant` / `builder` / `judge` / `teacher` / `goal_compiler` → preferred tier/model/policy), `executor.ts` (two-tier failover + cooldown wait), `routed-fetch.ts` (optional in-process `fetch` interceptor for local/SDK consumers), `service.ts`, `index.ts`
- `packages/fluxiq/src/runtime/models/secrets/`: `session-key.ts`, `caller-key-choice.ts`, `model-access/check-key.ts`, `model-access/state.ts`, `model-access/ledger.ts`
- `packages/fluxiq/src/framework/persistence/automation/model-router/` (new SQLite store for router settings, key health/usage windows, endpoint health — keeps `runtime/` & `framework/` independent of `programs/secret-keys/`)
- `packages/fluxiq/src/runtime/llm/`: `provider-factories.ts`, `keyed-provider-resolution.ts`, `session-key-provider.ts`, `build-purse/priced.ts`, `caller-key-chat/model.ts`, `role-routing/starting-model.ts`, `anthropic/panel-command.ts`, `anthropic/provider.ts`, `deepseek/panel-command.ts`, `deepseek/panel-command-key.ts`, `deepseek/provider.ts`, `deepseek/session-key.ts` (support all 27 provider IDs + route non-Anthropic/DeepSeek through `openai-compatible/` + optional `router` service)
- `packages/fluxiq/src/runtime/conversations/assistant/model/key-model-source.ts`
- `packages/fluxiq/src/programs/secret-keys/`: `types.ts`, `api/contracts.ts`, `api/handlers.ts`, `api/model-key-endpoints.ts`, `api/model-key-provider.ts`, `api/check-before-saving.ts`, `api/saved-key-check.ts`, `runtime/model-key-settings.ts`, new `api/router-endpoints.ts` *(leave `runtime/service.ts` untouched or split before exceeding 800 lines!)*
- `packages/fluxiq/src/programs/_shared/`: new `model-router-bridge.ts`, `runtime.ts` *(keep < 800 lines by delegating to `model-router-bridge.ts`; pass `modelRouter` hook into `createGlobalProgramSymbolicHost` during integration!)*
- `packages/fluxiq/src/server/program-route/program-route.ts` (line 483 — stop defaulting missing provider to `"deepseek"`)
- `packages/fluxiq/src/local/`: `types.ts`, `model-binding.ts` (accept all 27 provider IDs + optional `baseUrl` / `apiKind` / `router` config)
- `packages/sdk/src/node/local-types.ts` (mirror `LocalModelConfig`)
- Corresponding tests under each directory's `tests/` subfolder.

### Lane 2: Existing LLMs Panel Page (`/settings#ai-keys`) & `@fluxiq/ui-components` Upgrade
**Owned paths (disjoint from Lanes 1 & 3; zero new routes, zero separate router panel):**
- `packages/ui-components/src/model-access/`: `state.ts`, `contract/from-core.ts`, `key/providers.ts` (populate from all 27 providers, grouped Cloud / Free-tier / Local / Custom), `key/form.ts` (dynamic fields: `billingClass`, optional `accountId` for Cloudflare, `baseUrl` + `apiKind` for `custom`/local overrides, hide key input when `keyPolicy === "none"` and mark optional when `"optional"`)
- `packages/ui-components/src/chat/onboarding/`: `access-from-readiness.ts`, `model-readiness.ts` (accept any catalog provider ID, not just Anthropic/DeepSeek)
- `apps/web/src/features/model-keys/`: `access/read-core-model-access.ts`, `port/create-panel-model-keys-port.ts` (support all 27 providers + router endpoints `router-status`, `update-router-settings`, `probe-key`, `probe-endpoints`, `discover-models`)
- `apps/web/src/features/settings-page/model/`: `provider-models.ts` (read catalog + discovered models from `fluxiq/automation/llm-models` + `router-status`), new `router-settings-model.ts`
- `apps/web/src/features/settings-page/ui/`:
  - `SettingsPage.tsx` (keep existing `#ai-keys` + `#assistant-model` layout; NO new router page/nav item)
  - `AiKeysSection.tsx` (multi-key per provider, billing class badge, health/cooling/auth-invalid/out-of-credits/RPM/RPD indicators, `Test key` button, `Discover models` action, priority/quota group/limits editor in-line)
  - `AssistantModelSection.tsx` (routing & fallback controls on the same page: `paidPolicy`, `prefer`, `stickyEndpoints`, `maxEndpointFallbacks`, `maxPaidAttempts`, `attemptTimeoutMs`, `autoProbe`, **role assignments** for `assistant` / `builder` / `judge` / `teacher` / `goal_compiler`, endpoint health/latency table with `Probe endpoints` button and `force` / `prefer` / `block` override toggles, circuit-breaker status badges)
  - New sibling components under `settings-page/ui/` as needed (keep every file < 800 lines, one exported component per file)
- `apps/web/src/features/automation-studio/settings/`: `ai-provider-model.ts`, `flow-settings-model.ts` (use full 27-provider catalog + `"auto (router)"` default option)
- Corresponding tests under each directory's `tests/` subfolder.

### Lane 3: Live Symbolic↔LLM Hybrid (Teacher-on-Gap & Ambiguous-English Goal Fallback)
**Owned paths (disjoint from Lanes 1 & 2; strictly obeys `connections-zero-llm`!):**
- `packages/fluxiq/src/runtime/connections/adapter/types.ts`:
  - Change `readonly llmCalls: 0` → `readonly llmCalls: number` (+ optional `readonly teacherCalls?: number`, `readonly teacherResolutions?: number`).
  - Add optional `readonly teacherPort?: KnowledgeGapTeacherPort`, `readonly gapRecordings?: readonly OfflineFlowRecording[]`, `readonly onGapResolution?: (res: KnowledgeGapResolution) => void | Promise<void>` to `SymbolicFluxNodeRunInput`.
- `packages/fluxiq/src/runtime/connections/adapter/driver.ts`:
  - On `decision.status === "knowledge_gap"` (lines 251-269), call `resolveKnowledgeGap(...)` with `teacherOnGap: input.options?.teacherOnGap ?? "auto"`, `teacherPort: input.teacherPort`, `recordings: input.gapRecordings`, `triedProbeKeys`, `proofTree`.
  - If `resolved` (`offline_recording` | `safe_probe` | `teacher`), run the resolved action through **the same `repeatGuard.check(...)` and `authorizeSymbolicAction(...)`** (as mandated at `teacher-bridge.ts:411`) before dispatching, increment `llmCalls` when `source === "teacher"`, record the transition in `recordings` (so offline verification & future replay capture it with 0 LLM calls!).
  - If `waiting_for_person`, pause cleanly with `question.prompt` / options surfaced in `reason`.
  - If `teacherOnGap === "off"`, skip `teacherPort` strictly (`llmCalls` stays `0`).
- `packages/fluxiq/src/framework/automation-service/service/fluxnode/symbolic/` (outside `runtime/connections/`, so `connections-zero-llm` passes!):
  - New `teacher-adapter.ts`: implements `KnowledgeGapTeacherPort` over `ModelRouterService` (role: `"teacher"`), sends ONLY the secret-free `KnowledgeGapTeacherRequest`, enforces run purse (`run.budgetUsd`), strict JSON schema output validated by `validateTeacherProposal`, records call/token/USD cost callback, masks secrets on errors, fails closed to `{ status: "declined", reason }` when no key is configured or budget is exhausted.
  - New `goal-translator-adapter.ts`: implements `GoalTranslator` for `createCachedGoalCompiler` over `ModelRouterService` (role: `"goal_compiler"`), invoked **at most once per unique `(goalText, inputSchemaSignature)` hash**, enforces run purse, validates via `goalSpecSchema`, fails closed on invalid output or missing key.
  - `default-host.ts`: wire `createCachedGoalCompiler({ translator: ports.goalTranslator })` when `compilePlainEnglishGoalAsync`/`compilePlainEnglishGoal` returns `ambiguous` / `unsupported_intent` (never when `unsafe_unconfirmed` or `contradictory_constraints`!); return resolved `goal` from `prepare()` so `resolveSymbolicGoal` is **NOT called twice**; forward `teacherPort` and `gapRecordings`.
  - `symbolic-run.ts`: stop re-calling `resolveSymbolicGoal` when `binding.goal` is already returned; pass `teacherPort` + `gapRecordings` into `runSymbolicFluxNode`; emit step events for `symbolic.goal_translated` and `symbolic.teacher_escalation`; populate `FluxNodeRunResult.cost` with real `{ calls, tokens, usd }` instead of hardcoded `ZERO_COST`.
- `packages/fluxiq/src/framework/automation-service/service/fluxnode/run-fluxnode.ts` + `create-fluxnode-service.ts`: thread caller `modelCaller` / router binding into `runFluxNodeSymbolic` (preserving `person` vs `owner` payer isolation from `callers/model-caller.ts`).
- `packages/fluxiq/src/programs/_shared/symbolic-host-bridge.ts`: attach `teacher-adapter` and `goal-translator-adapter` using the runtime's `ModelRouterService` passed from `programs/_shared/runtime.ts`.
- Corresponding tests under each directory's `tests/` subfolder.

### Serial Integration Touchpoints
1. **`packages/fluxiq/src/programs/_shared/runtime.ts`**: Lane 1 creates `model-router-bridge.ts` and exposes `modelRouter` on `runtime.ts`; after Lanes 1 & 3 finish, pass `modelRouter` into `createGlobalProgramSymbolicHost(...)` (one-line edit).
2. **`scripts/structure-audit/bounds-register.json`**: Update once at integration (or serially per lane) so every new timeout, retry/fallback cap, cooldown, concurrency limit, or cache bound passes `bounds-register`.
3. **Test fixtures**: Update existing `"anthropic"`/`"deepseek"` test files outside owned source dirs only where type signatures changed (e.g., `llmCalls: 0` assertions if widened, `ModelAccessProvider` unions).

---

## 4. Verification & Acceptance Checks

- **Structure & boundaries:** `pnpm check` (includes `scripts/structure-audit.mjs` — verifies `connections-zero-llm`, `importBoundaries`, `forbiddenImports` for `apps/web`, `browserBundles`, `file-lines <= 800`, `bounds-register`, `program-controllers`).
- **Lane 1 tests:**
  - All 27 provider IDs validate in contracts & catalog; `nvidia` present; zero `"anthropic" | "deepseek"` closed unions left in `packages/contracts`, `runtime/models`, `runtime/llm`, `secret-keys`, `local`, `sdk`.
  - Unit tests for `selector`, `breaker`, `endpoint-health` (413 ceiling skip), `errors` (200-error-body, `NOT_IN_PLAN`, `maskSecrets`), `discovery` (each `ModelListShape` + fallback URL), `key-probe` (valid/401/402/unreachable/keyless local/DeepSeek balance), `endpoint-probe` (never touches paid keys when `paidPolicy === "never"`), two-tier failover executor (key rotation before endpoint switch, 413 does not trip breaker, cooldown wait).
  - Secret-keys endpoint tests for `router-status`, `update-router-settings`, `probe-key`, `probe-endpoints`, `discover-models` (IAM enforced, zero secret leakage).
- **Lane 2 tests:**
  - Zero new routes under `apps/web/src/app/(panel)/`; `#ai-keys` and `#assistant-model` render all 27 providers, keyless local form, billing class/health badges, routing controls, role mappings, and endpoint overrides cleanly.
  - `apps/web` production build (`tsc -b` / Next.js build without tsconfig paths) passes with zero `@fluxiq/contracts` imports.
- **Lane 3 tests:**
  - `teacherOnGap: "off"` → 0 teacher calls even when `teacherPort` supplied; pauses cleanly at `waiting_for_person`.
  - `teacherOnGap: "auto"` → tries `offline_recording` → `safe_probe` → `teacher` (once, secret-free request, validated proposal, gated by `repeatGuard` + `authorizeSymbolicAction`, charged to purse) → records transition → subsequent run resolves at 0 LLM calls.
  - Ambiguous plain English → deterministic compiler fails → `GoalTranslator` runs **exactly once** (not twice!), caches by SHA-256 hash, refuses unsafe/contradictory phrasing without calling LLM.
  - `connections-zero-llm` audit rule passes 100%.

---

## 5. Not Verified / Open Questions & Contradictions Found

- **Not verified (read-only research):** Did not run `pnpm check`, tests, live provider HTTP calls, or inspect `D:\FluxBotV2\packages\manager\src\llm-router\{breaker,client,db,endpoint-health,errors,routes,service,wire-codec}.ts` or `D:\MeritRouter\packages\router\src\providers\{local-servers,enrich,rate-limits}.ts` line-by-line (referenced structure only). Did not inspect `apps/web/src/features/settings-page/ui/{KeyList,ReplaceKeyForm,RemoveKeyConfirm}.tsx` or `apps/web/src/features/automation-studio/settings/flow-settings-model.ts` past line 80.
- **Provider URL discrepancies between `D:\MeritRouter` and `D:\FluxBotV2` (verify against live docs during Lane 1):**
  - `deepseek`: `https://api.deepseek.com` (MeritRouter) vs `https://api.deepseek.com/v1` (FluxBotV2).
  - `together`: `https://api.together.ai/v1` (MeritRouter) vs `https://api.together.xyz/v1` (FluxBotV2).
  - `nebius`: `https://api.tokenfactory.nebius.com/v1` (MeritRouter) vs `https://api.studio.nebius.com/v1` (FluxBotV2).
  - `llamacpp`: `""` (MeritRouter — 9931 vs 8080) vs `http://127.0.0.1:8080/v1` (FluxBotV2).
  - `nvidia`: present in MeritRouter, missing in FluxBotV2 (include it in FluxIQ Core!).
- **Missing `/llms` route in FluxIQ Core:** The brief mentions "existing LLMs page", which in this repo is `/settings#ai-keys` + `#assistant-model` (`SettingsPage.tsx`). Confirm whether to keep the heading/anchor as `AI keys` / `#ai-keys` or rename/alias the section label inside `/settings` (still zero separate route or router panel).
- **Double-call bug in symbolic goal resolution:** `default-host.ts:461` and `symbolic-run.ts:247` both call `resolveSymbolicGoal`. Fix inside Lane 3 before wiring an LLM `compileGoal` fallback.
- **No `.fxkm` pack fallback:** `symbolic-host-bridge.ts:111` returns `undefined` if no `global-model.fxkm` file is found on disk, disabling symbolic runs completely even if a host wants symbolic + LLM teacher-on-gap. Decide during Lane 3 whether to keep `.fxkm`-required or allow starting with an empty KB when `teacherOnGap === "auto"`.
- **Unquoted/secondary hardcoded checks:** Also audit `packages/fluxiq/src/runtime/models/catalog/anthropic.ts`, `packages/fluxiq/src/runtime/llm/models/`, and all tests matching `"anthropic"|"deepseek"` during Lane 1 so zero stale closed unions remain.
