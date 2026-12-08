# Settings Architecture

FluxIQ resolves every configuration value through one registry and one pure seven-layer resolver. Any client — CLI, SDK, hosted panel, or custom environment client — validates against the same declarations, and every FluxNode run records the effective value and layer behind each setting.

For the user-facing guide and complete `fluxiq.settings.json` examples, see [Settings](../fluxnodes/guides/settings.md).

## One registry, two halves

Settings are declared once as `SettingDefinition<T>` entries and split along the browser/server package boundary:

| Half | Package and export | Owns |
| --- | --- | --- |
| Contracts half | `@fluxiq/contracts/settings` (`SETTINGS_REGISTRY`) | Browser-safe (`zod` only) declarations of all 27 `behaviour` settings (`SETTINGS_BEHAVIOUR_REGISTRY`) and all 8 `access` settings (`SETTINGS_ACCESS_REGISTRY`), plus `SETTING_LAYERS`, `SETTINGS_ACCESS_LAYERS`, `SETTING_SCOPES`, `resolveSettings`, `checkSettingsAtLayer`, `settingsPurseUsd`, `flattenSettingsValues`, `nestSettingsValues`, `nearestSettingKey`, and `settingLayersInWords`. |
| Server half | `fluxiq/settings` (`SERVER_SETTINGS_REGISTRY`, `SERVER_FILE_REGISTRY`) | Server-only startup settings (`server.*`: deployment, diagnostics, gateway, storage, workspaces, email, provisioning, hosted environments), file loading/parsing (`packages/fluxiq/src/platform/server-settings/`), plain problem wording (`settingProblem`), and the generated JSON Schema (`packages/fluxiq/schemas/fluxiq.settings.schema.json`). |

`fluxiq/settings` re-exports `@fluxiq/contracts/settings` alongside `SERVER_SETTINGS_REGISTRY`, `SERVER_FILE_REGISTRY`, `SERVER_FILE_SETTINGS`, and `settingProblem` so server hosts and the panel consume one unified API.

### Wire-shape stability

The FluxNode contract schemas (`fluxNodeOptionsSchema`, `fluxNodeOverridesShape`, and `fluxIQClientSettingsSchema`) are constructed directly from the registry entries matching each setting's `carrier` (`options`, `overrides`, `context`, or `none`). Because each entry preserves its wire name, nesting, bounds and error messages:

- `canonicalFluxNodeSpec`, `fluxNodeSpecHash`, and `fluxNodeOverridesDigest` remain unchanged for existing specs;
- saved Flows continue replaying with zero model calls;
- unknown keys and disallowed layers are refused uniformly at every entry point (`checkSettingsAtLayer`).

## Seven-layer resolution and scopes

`resolveSettings` (`packages/contracts/src/settings/resolve.ts`) is pure and browser-safe. It evaluates layers in ascending precedence (`SETTING_LAYERS`):

```text
default -> server -> workspace (+ person) -> project (+ flow, task) -> client -> fluxnode -> run
```

Inside `workspace` and `project`, finer scopes from `SETTING_SCOPES` apply only to keys that explicitly list them in `definition.scopes`:

- `person` inside `workspace` (`startingHumanness`);
- `flow` inside `project` (`budgetCeilingUsd`, `humanness`);
- `task` inside `project` (`humanness`).

Resolution semantics:

- **`replace`**: highest layer that defines a non-null value wins.
- **`lowest`**: smallest numeric value across all layers wins (`budgetCeilingUsd`). `settingsPurseUsd` computes `min(budgetUsd, budgetCeilingUsd)` (defaulting `budgetUsd` to `FLUXNODE_DEFAULT_BUDGET_USD`, `$0.25`).
- **`entries`**: merges maps by id (`prompts`, `tools`); a higher layer's entry replaces a lower layer's entry whole, and `{ mode: "default" }` removes the entry. Each surviving entry tracks its own `{ setBy, from? }` in `entries`.
- **`fallback`**: when no layer sets a key (`setBy === "default"`), the resolver substitutes the resolved value of its `fallback` key and sets `via: "<fallbackKey>"` (`humanness` -> `startingHumanness`).
- **Pointer entries (`record`)**: access entries such as `models.keys`, `models.keyChoice`, `iam.policies`, and `tenancy.isolation` carry `record` metadata instead of scalar values. They are excluded from value resolution and refused as scalar writes, while remaining in the registry so layer ownership is declared in one place.

Resolution assumes validated layers and never silently drops disallowed keys; validation happens where values enter (`parseServerSettingsFile`, `SettingsPanelStore`, `PUT /api/panel/settings`, `FluxIQ.connect`, and `fluxiq.run`).

## Self-host file lifecycle

`packages/fluxiq/src/platform/server-settings/` owns `fluxiq.settings.json`:

1. **Explicit path only.** `serverSettingsFileNamed` accepts `--settings <file>` (highest precedence) or `FLUXIQ_SETTINGS_FILE`. FluxIQ never searches the working directory or parent directories for a settings file.
2. **Parse and validate once at start.** `loadServerSettingsFile` / `parseServerSettingsFile` requires `{ "version": 1, "settings": { ... } }` (with optional `"$schema"`). Unknown keys, misplaced top-level keys, out-of-range values, and pointer records are collected and thrown together in `ServerSettingsFileError` formatted as `<file>: settings.<key>: <problem>`. Missing files abort startup.
3. **Read-only until restart.** Server-kind settings are applied before the instance and storage layout open (`FluxIQ.create({ settingsFile })` and `runDev`). Changing the file requires a process restart.
4. **No secrets, no locks, no legacy behaviour aliases.** Credentials stay in `*File` paths or secret-key stores, never inline in `fluxiq.settings.json`. Legacy behaviour environment variables (`FLUXIQ_LLM_DEFAULT_MODEL`, `FLUXIQ_LLM_RUN_COST_CEILING_USD`, `FLUXIQ_CLIENT_GATEWAY_TRACE`) are removed rather than aliased; `refuseLegacyAuthoringModeEnv` rejects obsolete authoring-mode variables at startup.
5. **Schema parity.** `packages/fluxiq/schemas/fluxiq.settings.schema.json` is generated from `SERVER_FILE_REGISTRY` and verified against the registry by automated tests.

## Runtime delivery and cross-copy safety

Resolved settings reach engine code through two cooperating packages in `packages/fluxiq/src/`:

- **`framework/settings/`**
  - `SettingsPanelStore`: persists workspace, project, person, Flow and task overrides in workspace SQLite storage under record kind `automation.settings` (validating each write against `checkSettingsAtLayer`; `null` clears a key).
  - `SettingsBinding`: binds the server layer (from `fluxiq.settings.json` or host code) and `SettingsPanelStore` to a service instance.
  - `SettingsCallerFrame`: carries per-run `client`, `fluxnode`, and `run` layers across async boundaries.
  - `resolveSettingsForRun`: gathers all seven layers (plus `person`, `flow`, and `task` scopes) and calls `resolveSettings`.
- **`runtime/run-settings/`**
  - Holds the active run's `ResolvedSettings` in an `AsyncLocalStorage` frame (`runWithAutomationStudioRunSettings`) and the process-wide server layer (`bindAutomationStudioServerSettings`).
  - Stores both handles under `Symbol.for(...)` on `globalThis` so two loaded copies of `fluxiq` in the same Node process (for example, a bundled panel and an imported host module) observe the exact same server layer and run frame.
  - Engine readers call `automationStudioSetting(key)`, `automationStudioOverriddenText(...)`, and `automationStudioJudgeCriteriaText(...)` at call time rather than reading `process.env` at import time.

`fluxiq.programs.settings` (`GlobalProgramSettings` in `packages/fluxiq/src/programs/_shared/runtime.ts`) exposes `server()`, `workspace()`, `project(projectId)`, `resolvedFor(projectId)`, `setWorkspace(change)`, and `setProject(projectId, change)` for panel routes.

## The panel's own settings

`panel.preset`, `panel.brand.name`, `panel.brand.logo` and `panel.brand.accent` choose what a deployment's panel shows (a named selection of screens and Settings tools, a product name, a logo and an accent colour). They are declared in `packages/fluxiq/src/platform/server-settings/registry/entries/panel.ts` (`PANEL_SETTINGS_REGISTRY`), joined to `SERVER_FILE_REGISTRY` and left out of `SERVER_SETTINGS_REGISTRY` (whose entries are `server.*` and settable only at `default` and `server`).

- **Panel-only.** Kind `access`, layers `default`, `server`, `workspace`, carrier `none`: Core's default, the settings file and the panel's workspace set them; a client, a FluxNode or a run never does (they change what the panel shows, not how a run behaves). Being access settings, reading and changing them takes the administrator's access actions (`iam:GetAccessSettings`, `iam:SetWorkspaceAccessSettings`) on `/api/panel/settings`. The panel's settings store validates against `SERVER_FILE_REGISTRY` so the workspace layer can hold them.
- **Checked where they enter.** The preset is one of `PANEL_PRESET_IDS` (a web test keeps the panel's presets equal to it). The logo is an https address or a path on the panel's own origin starting with a single `/`; http, `data:`, `javascript:` and protocol-relative addresses are refused. The accent is a six-digit hex colour that passes `checkPanelBrandContrast` on the panel's light surfaces. A refusal is said in plain words by the file loader and by the settings route alike.
- **Resolution.** `resolvePanelSettings({ server, workspace })` (`platform/panel/settings/`, pure and edge-safe) resolves the four over the standing order and says which layer set each. `serverPanelSettings(env)` reads the file layer only, for the request middleware, which cannot reach a workspace's storage. It sees the file only where its loader is registered: a Node module graph that opens no framework instance imports `fluxiq/settings-file` for that, which is why the panel's middleware runs on Node (`runtime: "nodejs"`), not the edge, where the preset would silently stay Core's default. `applyPanelBrandSettings` lays the brand over `panelBranding(product)`: a registered product's branding still applies beneath the settings, value by value.
- **The panel.** `apps/web/src/app/product/server/current-panel-settings.ts` reads the file and the signed-in workspace; `currentPanelBranding()` and `effectivePanelPreset()` use it. `currentPanelPreset()` (synchronous) reads the file layer only. The Branding tool (`/settings/branding`, `features/settings-page/branding/`) shows the value in use and its source and sets the workspace's values. The old `FLUXIQ_PANEL_PRESET` variable is removed, not aliased.

## SDK client, FluxNode and run layers

`@fluxiq/sdk` validates settings before sending requests and maps them onto the existing wire fields:

- **Client layer:** `FluxIQ.connect({ settings })` validates `FluxIQClientSettings` against the `client` layer (`checkedClientSettings`) and refuses access-only or server-only keys with `SdkError("invalid_settings")`. Every started run sends them in `context.clientSettings` (with a run's explicit `context.clientSettings` overriding key by key).
- **FluxNode layer:** `defineFluxNode({ options, overrides })` carries options-carrier and overrides-carrier behaviour settings on the spec.
- **Run layer:** `RunOptions.overrides` accepts one nested object of all run-settable behaviour settings. `splitRunOverrides` routes each key to the run request's `options` or `overrides` field using `definition.carrier`, refusing disallowed layers before any network call. Resumes do not accept new `overrides`.
- **CLI provenance:** `fluxiq inspect <runId>` and `fluxiq runs --settings` format `result.settings` (or emit it verbatim under `--json`).

## Run provenance

In `packages/fluxiq/src/framework/automation-service/service/fluxnode/run-fluxnode.ts`:

1. `fluxNodeCallerSettingsLayers` flattens `context.clientSettings` (and `context.humanness`), `spec.{options,overrides}`, and `run.{options,overrides}` into caller layers.
2. `resolveSettingsForRun` produces `ResolvedSettings` once before the attempt opens.
3. `fluxNodeRunSettingsProvenance` (`overrides-frame.ts`) builds `FluxNodeRunSettings` (`fluxNodeRunSettingsSchema`):
   - `prompts` and `tools` store `{ mode, digest }` (SHA-256 of the text) per id instead of raw prompt text;
   - `judgeCriteria` stores `{ count, digest }` when non-empty;
   - `applied` records engine rules applied on top of resolved values (`retries` floor of `FLUXNODE_MIN_RETRIES`, or `judge` promotion when criteria changed or declared outputs lack a `check` function).
4. `run.settings` is persisted on the run record and copied onto `FluxNodeRunResult.settings`. `result.offline.settings` is derived directly from `run.settings`.

## Access boundary and panel IAM

`SETTINGS_ACCESS_LAYERS` (`packages/contracts/src/settings/access-layers.ts`) is frozen as `["default", "server", "workspace", "project"]`. A contracts registry test enforces that no entry with `kind: "access"` declares a layer outside `SETTINGS_ACCESS_LAYERS`.

In `apps/web`, `/api/panel/settings` enforces panel-only authentication (no API keys or paired clients) and splits IAM authorization by kind and scope (`apps/web/src/lib/app-route-iam/contracts.ts`):

- **Behaviour reads/writes:** `studio:GetSettings` (`programs.read`), `studio:SetWorkspaceSettings` (`programs.write` on workspace), `studio:SetProjectSettings` (`flows.write` on project).
- **Access reads/writes (and read-only server display):** `iam:GetAccessSettings`, `iam:SetWorkspaceAccessSettings`, `iam:SetProjectAccessSettings` (all requiring `identity.manage`).

When a `PUT /api/panel/settings` request modifies both behaviour and access keys in one call, the route checks both IAM contracts before writing anything.
