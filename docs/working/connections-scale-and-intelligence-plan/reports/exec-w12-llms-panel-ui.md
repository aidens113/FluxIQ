# Execution Report: W12 Existing LLMs Panel Page & `@fluxiq/ui-components` Upgrade (Lane 2)

## Outcome
Done. Upgraded FluxIQ's existing `/settings#ai-keys` and `/settings#assistant-model` sections, `@fluxiq/ui-components/src/model-access/`, `@fluxiq/ui-components/src/chat/onboarding/`, `apps/web/src/features/model-keys/`, and `apps/web/src/features/automation-studio/settings/{ai-provider-model.ts,flow-settings-model.ts}` to support all 27 Core MeritRouter providers (26 built-ins + `custom`) and inline routing, role-assignment, probing, model-discovery, and endpoint-override controls — with **zero** separate router panel, **zero** new routes under `apps/web/src/app/(panel)/`, and **zero** `@fluxiq/contracts` imports in `apps/web/src/`.

## What Changed and Why

1. **`packages/ui-components/src/model-access/` & `src/chat/onboarding/`:**
   - Expanded `key/providers.ts` with all 27 providers grouped into `Cloud`, `Free-tier`, `Local`, and `Custom` (matching `packages/fluxiq/src/runtime/models/catalog/provider-catalog.ts`), keeping Anthropic (Claude) first and default. Added `MODEL_KEY_PROVIDER_GROUPS`, `findModelKeyProvider`, `defaultBillingClassForProvider`, and optional metadata types (`ModelKeyProviderGroup`, `ModelKeyPolicy`, `ModelKeyApiKind`, `ModelKeyBillingClass`, `ModelKeyRouterMetaInput`).
   - Updated `contract/from-core.ts`, `state.ts`, `chat/onboarding/access-from-readiness.ts`, and `chat/onboarding/model-readiness.ts` to resolve all 27 catalog providers via `findModelKeyProvider` (dropping hardcoded `"anthropic" | "deepseek"` checks and the absent-provider `"deepseek"` fallback in `access-from-readiness.ts`; unknown providers like `"private-adapter"` still report `"missing"`).
   - Updated `key/form.ts`, `key/port.ts`, `key/card.ts`, `key/index.ts`, and `index.ts`: grouped `<optgroup>` provider selector, dynamic `billingClass` (`free | paid | local`), `accountId` when `requiresAccountId` (Cloudflare), `baseUrl` for `custom`/local overrides, `apiKind` for `custom`, hidden key input when `keyPolicy === "none"` (`ollama`), optional key label when `"optional"` (`lmstudio`, `llamacpp`, `custom`), hidden key URL link when absent, validation for required key / `accountId` / `custom` `baseUrl`, and optional `routerMeta` forwarded on `port.save(...)`.
   - Updated tests in `model-access/contract/tests/from-core.test.ts`, `model-access/key/tests/card.test.ts`, `chat/onboarding/tests/access-from-readiness.test.ts`, and `chat/onboarding/tests/model-readiness.test.ts`.

2. **`apps/web/src/features/model-keys/`:**
   - Updated `access/read-core-model-access.ts` to validate providers with `isAutomationStudioLlmProviderId` from `fluxiq/automation/llm-models` (no `@fluxiq/contracts` import, no hardcoded 2-provider array).
   - Updated `port/create-panel-model-keys-port.ts` to send canonical provider IDs plus optional `routerMeta` on `create-key`, allow empty value for keyless local providers, and wire all five Core `secret-keys` router endpoints (`router-status`, `update-router-settings`, `probe-key`, `probe-endpoints`, `discover-models`) using **type-only** imports from `fluxiq/secret-keys` (keeping browser bundles free of Node runtime code). Wrapped all five responses as `{ ok: true, status|probe|response|discovery }` so `ModelKeyProbeResult.ok` / `ModelDiscoveryResult.ok` cannot clobber `ModelKeysResult.ok`.
   - Updated `access/tests/read-core-model-access.test.ts` and `port/tests/create-panel-model-keys-port.test.ts`.

3. **Existing `/settings#ai-keys` & `#assistant-model` (`apps/web/src/features/settings-page/`):**
   - **No new route or separate router panel.** Kept `SettingsPage.tsx` untouched.
   - Upgraded `model/provider-models.ts` to read all 27 providers from `fluxiq/automation/llm-models` and merge live `discoveredModels` with catalog models.
   - Added `model/router-settings-model.ts` (<= 15 exported values) with grouped catalog helpers, health/breaker badge mappings, override/role-route mutators, latency formatting, and endpoint row aggregation.
   - Extended `model/{types.ts,key-rows.ts,assistant-choice.ts,index.ts}` and `data/use-settings-data.ts` to load `router-status` (without blocking key management if unavailable) and expose `updateKeyRouterMeta`, `updateRouterSettings`, `probeKey`, `probeEndpoints`, and `discoverModels`.
   - Added `ui/KeyRouterMetaForm.tsx` (inline billing class, priority, quota group, RPM/RPD limits, `freeOnly`, Cloudflare `accountId`, local/`custom` `baseUrl` & `apiKind`), upgraded `ui/KeyList.tsx` (health/billing/priority/quota/RPM/RPD badges + `Test key`, `Discover models`, `Routing` buttons), and upgraded `ui/AiKeysSection.tsx` (wired handlers + collapsible 27-provider directory).
   - Added `ui/EndpointHealthTable.tsx` (circuit-breaker chips, endpoint latency/count/learned `maxInputTokens`/error table, `Probe endpoints`, `default | force | prefer | block` toggles) and `ui/ModelRoutingControls.tsx` (`enabled`, `paidPolicy`, `prefer`, `stickyEndpoints`, `autoProbe`, `maxEndpointFallbacks`, `maxPaidAttempts`, `attemptTimeoutMs`, and per-role routing for `assistant | builder | judge | teacher | goal_compiler`), rendered inline inside `ui/AssistantModelSection.tsx` (`#assistant-model`). Fixed `exactOptionalPropertyTypes` on `EndpointHealthTable`'s `onProbeEndpoints` prop.
   - Added responsive token-based styles in `ui/settings-page.css`.
   - Extended `ui/tests/AiKeysSection.test.tsx` and added `ui/tests/ModelRoutingControls.test.tsx`.

4. **`apps/web/src/features/automation-studio/settings/{ai-provider-model.ts,flow-settings-model.ts,tests/**}`:**
   - Replaced the hardcoded 2-provider `FLOW_LLM_PROVIDERS` with all 27 catalog providers from `fluxiq/automation/llm-models`, added `FLOW_AUTO_LLM_PROVIDER` (`"auto"` / `"Auto (router)"`) and `FLOW_LLM_PROVIDER_OPTIONS` in `ai-provider-model.ts` (keeping `flow-settings-model.ts` at its exact 17-value `exported-values` baseline), defaulted new Flows without stored provider/model to `"auto"`, treated any enabled LLM key as ready under `"auto"`, skipped key requirement for keyless local providers, and preserved round-tripping when a concrete model is selected.
   - Extended `tests/ai-provider-model.test.ts` covering all 27 providers, `"auto"`, and keyless `ollama`.

## Commands Run and Observed Results

- `pnpm --filter @fluxiq/ui-components exec vitest run src/model-access/ src/chat/onboarding/; if ($LASTEXITCODE -eq 0) { pnpm --filter @fluxiq/ui-components check }` (final run, after `packages/fluxiq/dist` rebuilt) -> **exit 0** (`Test Files 7 passed (7), Tests 44 passed (44)`; `ui-components:check` succeeded).
- `pnpm --filter @fluxiq/web exec tsc --noEmit` (final run, after `packages/fluxiq/dist` rebuilt and `EndpointHealthTable.tsx` fix) -> **exit 0** (0 errors).
- `node scripts/structure-audit.mjs` (final run, after moving `FLOW_AUTO_LLM_PROVIDER`/`FLOW_LLM_PROVIDER_OPTIONS` out of `flow-settings-model.ts`) -> **exit 0** (`structure-audit: passed (614 warning(s), 1113 baselined).`).
- `Push-Location apps/web; node ../../scripts/vitest-groups.mjs --groups=parallel src/features/model-keys/ src/features/settings-page/ui/ src/features/automation-studio/settings/` -> **exit 0** (`Test Files 22 passed (22), Tests 162 passed (162); [vitest-groups] all groups passed: parallel`).
- `Push-Location apps/web; node ../../scripts/vitest-groups.mjs --groups=parallel src/features/settings-page/model/ src/features/settings-page/data/` -> **exit 0** (`Test Files 9 passed (9), Tests 40 passed (40); [vitest-groups] all groups passed: parallel`).
- `git status --short -- apps/web/src/app/(panel) ...` -> zero changes under `apps/web/src/app/(panel)/`.
- `Select-String ... -Pattern "@fluxiq/contracts"` across owned `apps/web` directories -> only 1 comment line in `read-core-model-access.ts:5` (zero imports).
- Earlier transient run note: an initial `pnpm --filter @fluxiq/ui-components test` hit 47 unrelated file-load errors (`Failed to load url fluxiq/ui`) and an initial `tsc --noEmit` hit `TS2307` while the lead was mid-rebuild of `packages/fluxiq/dist`; both cleared once `packages/fluxiq/dist/runtime/models/catalog/index.d.ts` finished rebuilding.

## Not Verified
- Full `pnpm --filter @fluxiq/ui-components test` (142 files) was not re-run after `packages/fluxiq/dist` finished rebuilding (only the 7 owned test files under `src/model-access/` and `src/chat/onboarding/` were re-run).
- Full `apps/web` Next.js production build (`pnpm --filter @fluxiq/web build` / `tsconfig.build.json`) and live browser visual/interactive testing against a running server and real providers were not run.
- `packages/ui-components` `dist/` rebuild (`pnpm --filter @fluxiq/ui-components build`) was not run.

## Open Questions or Contradictions Found
- **Core router enum mismatch vs brief wording:** The brief listed `paidPolicy` (`never | fallback_only | always`) and `prefer` (`free_first | fastest | quality | cheapest`), whereas Core's actual `ModelRouterSettings` contract (`packages/contracts/src/platform/model-keys/router.ts`) defines `paidPolicy: "never" | "on_free_exhaustion" | "preferred" | "premium"` and `prefer: "smallest_sufficient" | "most_capable"`. The UI uses Core's exact contract values so `sanitizeModelRouterSettings` does not drop saved settings.
- **Follow-up outside owned paths for Flow Settings view:** `apps/web/src/features/automation-studio/settings/FlowSettingsView.tsx` (lines 169, 344) and `AiProviderSettingsSection.tsx` (line 40) were outside owned paths, so they still iterate `FLOW_LLM_PROVIDERS` (27 providers) and call `automationStudioLlmProviderDefaultModel(flowLlmProvider(draft.llmProvider).id)`. Switching their `<select>` to the exported `FLOW_LLM_PROVIDER_OPTIONS` and guarding `draft.llmProvider === "auto"` completes the Flow UI selector for `"auto (router)"`.
- **Browser-standalone provider list in `@fluxiq/ui-components`:** Because `packages/fluxiq/dist` was stale at task start and `packages/ui-components/tsconfig.build.json` resolves against built `dist`, `packages/ui-components/src/model-access/key/providers.ts` defines the 27-provider list directly (matching `provider-catalog.ts`). Consider generating or importing from `fluxiq/automation/llm-models` later if single-definition sharing across packages is preferred.
