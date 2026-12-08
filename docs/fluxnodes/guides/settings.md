# Settings

Every setting in FluxIQ is declared in one registry and resolved through one order of seven layers. A self-hoster sets global values in a JSON file, a workspace or project admin adjusts them in the panel, and a client, FluxNode or single run can override any behaviour setting it needs. Each run records every effective value and the layer that set it.

Overrides change behaviour, never permissions: access settings can only be set by Core's default, the server's settings file, or the panel, never by a client, FluxNode or run.

## 1. The seven layers

Settings resolve from lowest to highest (`SETTING_LAYERS` in `@fluxiq/contracts/settings`):

| Order | Layer (`setBy`) | Where it comes from |
| --- | --- | --- |
| 1 | `default` | Core's built-in default (or derived when absent). |
| 2 | `server` | The server's `fluxiq.settings.json` file, read once at startup. |
| 3 | `workspace` | The panel's workspace settings (and person-scoped values for `startingHumanness`). |
| 4 | `project` | The panel's project settings (and Flow-scoped or task-scoped values where declared). |
| 5 | `client` | `FluxIQ.connect({ settings })`, sent on each run as `context.clientSettings`. |
| 6 | `fluxnode` | `defineFluxNode({ options, overrides })`. |
| 7 | `run` | `fluxiq.run(node, inputs, { overrides })`. |

### Kinds and merge rules

Every setting belongs to one of three kinds:

- **`behaviour`**: how Core runs tasks (budget, retries, model, judge, recordings, offline engine, deadlines, prompts, tools, pacing, humanness, assistant allowance). Settable at every layer the setting lists.
- **`access`**: who may do what (start-of-run permission prompt, sign-up, deployment profile, model provider admission, and pointers to IAM, tenancy and model-key records). Restricted to `SETTINGS_ACCESS_LAYERS` (`default`, `server`, `workspace`, `project`) or a narrower subset.
- **`server`**: server-only startup configuration (ports, storage directories, gateway limits, email delivery, provisioning, hosted runners, tracing and step logs). Settable at `default` and `server` only, read once when the server starts.

Layers combine according to each setting's `merge` rule:

- **`replace`** (the usual case): the highest layer that sets the key wins.
- **`lowest`**: the smallest number any layer sets wins. `budgetCeilingUsd` uses `lowest`, so a run's purse is `min(budgetUsd, budgetCeilingUsd)` (`settingsPurseUsd`). No higher layer can raise a run's spending past a ceiling set by the server file or a Flow.
- **`entries`**: a map merged key by key (`prompts` and `tools`). A higher layer replaces an entry for the same id whole, and `{ mode: "default" }` drops an entry set by a lower layer. Locked sections and safety rules in Core are still refused at every layer.

One setting uses a **`fallback`**: `humanness` falls back to `startingHumanness` when no Flow, task, FluxNode or run sets `humanness` directly. That keeps a Flow's or task's stored humanness level above a client's starting value.

There are no setting locks: any layer listed on a behaviour setting may override lower layers, and ceilings (`budgetCeilingUsd`) use `lowest` to cap spend without locking.

## 2. The self-host settings file (`fluxiq.settings.json`)

A self-hoster sets global values for a server in a JSON file. The file holds three top-level fields: `"$schema"` (optional, for editors), `"version": 1`, and `"settings"`. Inside `"settings"`, every key uses the same nested shape as FluxNode `options` and `overrides`, plus `"server"` for server-only and server-access settings.

```json
{
  "$schema": "https://getfluxiq.com/schemas/fluxiq.settings.json",
  "version": 1,
  "settings": {
    "budgetUsd": 1,
    "budgetCeilingUsd": 5,
    "retries": 4,
    "judge": "always",
    "model": "claude-haiku-5-5",
    "recordings": true,
    "offlineEngine": true,
    "deadlines": {
      "llmCallMs": 30000,
      "personWaitMs": 600000
    },
    "retryWaits": {
      "backoffMs": [250, 1000, 2000]
    },
    "assistant": {
      "allowanceUsd": 0.5
    },
    "permissions": {
      "askAtStart": "always"
    },
    "server": {
      "profile": "self-hosted",
      "publicOrigin": "https://fluxiq.example.org",
      "signup": "off",
      "modelProvidersEnabled": true,
      "gatewayTrace": false,
      "trustProxy": true,
      "drainSeconds": 30,
      "logFormat": "json",
      "gateway": {
        "host": "127.0.0.1",
        "port": 4777,
        "path": "/client"
      },
      "storage": {
        "fluxiqDir": ".fluxiq"
      }
    }
  }
}
```

The generated JSON Schema ships in Core at `packages/fluxiq/schemas/fluxiq.settings.schema.json` with `$id` `https://getfluxiq.com/schemas/fluxiq.settings.json`.

### Passing the file to a server

FluxIQ never searches directories for a settings file, so a stray `fluxiq.settings.json` on disk changes nothing. Name the file explicitly with either the `--settings` flag or the `FLUXIQ_SETTINGS_FILE` environment variable:

```bash
# With the local engine (`--settings` wins over FLUXIQ_SETTINGS_FILE):
npx fluxiq dev --settings ./fluxiq.settings.json

# Or through the environment variable (works for both `fluxiq dev` and the panel):
FLUXIQ_SETTINGS_FILE=./fluxiq.settings.json npx fluxiq dev
```

In PowerShell:

```powershell
$env:FLUXIQ_SETTINGS_FILE = "./fluxiq.settings.json"; npx fluxiq dev
```

Startup behaviour:

- **Validated once at start.** When a file is named, the server loads and checks every key before opening its instance, then prints `Settings file: <path> (N values)`.
- **Fail-fast with all problems at once.** If the named file does not exist or any key is invalid, startup stops immediately and prints every issue as `<file>: settings.<key>: <problem>` (suggesting the nearest registered name for typos).
- **Restart to apply changes.** The file is read once at start. After editing `fluxiq.settings.json`, restart the server for the new values to take effect. The panel notes this beside every value coming from the file.
- **No secrets in the file.** Never put API keys, passwords or tokens in `fluxiq.settings.json`. Credentials for platform services use `*File` path settings (such as `server.email.apiKeyFile`, `server.email.smtpPasswordFile` and `server.provisioning.tokenFile`), and AI model keys are managed in the panel under **Settings > AI keys**.
- **No legacy behaviour environment variables.** Behaviour settings that previously used environment variables (`FLUXIQ_LLM_DEFAULT_MODEL`, `FLUXIQ_LLM_RUN_COST_CEILING_USD`, `FLUXIQ_CLIENT_GATEWAY_TRACE`) now live in `fluxiq.settings.json` (`model`, `budgetCeilingUsd`, `server.gatewayTrace`) with no backward-compatibility aliases.

## 3. Overriding settings at each layer

Each layer below overrides the layers beneath it according to the setting's merge rule.

### Server layer (`server`)

Put server-wide defaults in `fluxiq.settings.json` and pass it with `--settings` or `FLUXIQ_SETTINGS_FILE`, as shown in [section 2](#2-the-self-host-settings-file-fluxiqsettingsjson).

### Panel workspace and project layers (`workspace`, `project`)

In the FluxIQ panel, open **Settings > Engine settings** to view effective values, see which layer each value comes from (including `fluxiq.settings.json` when present), and edit workspace or project overrides.

The panel's HTTP endpoint is `/api/panel/settings` (signed-in panel sessions only; API keys and paired clients cannot call it). Keys in `PUT /api/panel/settings` are flat dotted setting names; setting a key to `null` clears the override at that layer so lower layers take over again.

Workspace override:

```json
PUT /api/panel/settings
Content-Type: application/json

{
  "scope": "workspace",
  "values": {
    "budgetUsd": 1.5,
    "deadlines.llmCallMs": 30000,
    "permissions.askAtStart": "always"
  }
}
```

Project override (clearing `judge` back to lower layers with `null`):

```json
PUT /api/panel/settings
Content-Type: application/json

{
  "scope": "project",
  "projectId": "proj_123",
  "values": {
    "budgetUsd": 0.5,
    "offlineEngine": true,
    "judge": null
  }
}
```

To inspect effective settings and their sources from the panel API, call `GET /api/panel/settings` (or `GET /api/panel/settings?projectId=proj_123`). Pass `?kind=behaviour` or `?kind=access` to request one group explicitly.

Inside the `workspace` and `project` layers, three settings also read finer panel scopes when set:

- `startingHumanness`: `person` scope inside `workspace`.
- `budgetCeilingUsd`: `flow` scope inside `project` (a Flow's chosen cost limit).
- `humanness`: `flow` and `task` scopes inside `project`.

### Client layer (`client`)

Pass `settings` to `FluxIQ.connect` to set client-wide defaults for every run started through that connection. The SDK validates them before connecting and sends them on each run as `context.clientSettings`. Any behaviour setting allowed at the `client` layer is accepted (`FluxIQClientSettings`: FluxNode options, override groups, and `startingHumanness`). Access-only and server-only settings are refused at connect time with `SdkError` (`code: "invalid_settings"`).

```ts
import { FluxIQ } from "@fluxiq/sdk";

// `fluxiq` sends these client-layer defaults with every run it starts.
const fluxiq = await FluxIQ.connect({
  settings: {
    budgetUsd: 0.5,
    recordings: true,
    offlineEngine: true,
    startingHumanness: 20,
    deadlines: { llmCallMs: 25000 }
  }
});
```

### FluxNode layer (`fluxnode`)

Declare task-specific defaults in `defineFluxNode` using `options` (for options-carrier settings) and `overrides` (for overrides-carrier settings). Changing `options` or `overrides` keeps the FluxNode's spec hash and saved Flow intact.

```ts
// read-tasks.ts
import { defineFluxNode, z } from "@fluxiq/sdk";

// `readTasks` declares task-level options and prompt/deadline overrides.
export const readTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the open tasks.",
  start: "com.example.tasks",
  inputs: z.object({}),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] },
  options: {
    retries: 4,
    judge: "auto",
    budgetUsd: 0.75,
    recordings: true,
    offlineEngine: true
  },
  overrides: {
    deadlines: { llmCallMs: 25000 },
    judgeCriteria: ["Every returned task must be marked open."],
    prompts: {
      "explorer.role.task": { mode: "append", text: "Skip archived items." }
    }
  }
});
```

### Run layer (`run`)

Pass `overrides` to `fluxiq.run` to override any run-settable behaviour setting for one run. `RunOptions.overrides` takes a single nested object combining both `options`-carrier keys and `overrides`-carrier keys; the SDK splits them automatically by each setting's `carrier` and refuses access-only keys before sending a request.

```ts
import { FluxIQ } from "@fluxiq/sdk";
import { readTasks } from "./read-tasks.ts";

const fluxiq = await FluxIQ.connect();

// Override budget, mode, prompt text and deadlines for this single run.
const run = await fluxiq.run(
  readTasks,
  {},
  {
    overrides: {
      budgetUsd: 0.25,
      mode: "auto",
      deadlines: { llmCallMs: 15000 },
      prompts: {
        // `{ mode: "default" }` drops an entry set by a lower layer.
        "explorer.role.task": { mode: "default" }
      }
    }
  }
);
```

When resuming a paused or budget-out run (`fluxiq.resume`), the run keeps its original caller layers (`client`, `fluxnode`, `run`) and does not accept new `overrides`. The server and panel layers are read again on each resumed segment.

## 4. Reading a run's settings provenance

Every completed FluxNode run records its resolved settings on `result.settings` (`FluxNodeRunSettings`). Each entry is keyed by dotted setting name and contains:

| Field | Meaning |
| --- | --- |
| `value` | Effective value used by the run. Omitted when no layer set the key and Core derived it. |
| `setBy` | Layer that supplied the value: `default`, `server`, `workspace`, `project`, `client`, `fluxnode`, or `run`. |
| `from` | Optional source within that layer, such as the settings file's basename (`"fluxiq.settings.json"`) or a finer scope (`"flow:<id>"`). |
| `via` | Present when a `fallback` supplied the value (for example, `humanness` resolved `via: "startingHumanness"`). |
| `entries` | For `entries`-merged settings (`prompts`, `tools`), a map from each surviving id to `{ setBy, from? }`. |
| `applied` | Present when Core's engine applied a rule over the resolved value: `{ value?, why }` (for example, raising `retries` to the minimum of 3, or running the judge when `judge` is `"auto"` and criteria changed or no `check` function was declared). |

To keep run records compact and avoid duplicating prompt text, `prompts` and `tools` are recorded in `result.settings` as `{ mode, digest }` per id (SHA-256 of the text), and `judgeCriteria` as `{ count, digest }` when non-empty. Secrets never appear in settings provenance. `result.offline.settings` remains populated from `result.settings` for `recordings` and `offlineEngine`.

### Reading provenance in code

```ts
import { FluxIQ } from "@fluxiq/sdk";
import { readTasks } from "./read-tasks.ts";

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(readTasks, {});

for (const [key, entry] of Object.entries(run.settings ?? {})) {
  const source = entry.from ? `${entry.setBy} (${entry.from})` : entry.setBy;
  const note = entry.applied ? ` -> applied ${JSON.stringify(entry.applied.value)} (${entry.applied.why})` : "";
  console.log(`${key} = ${JSON.stringify(entry.value)} [${source}]${note}`);
}
```

### Reading provenance from the CLI

`fluxiq inspect` prints a run's `settings:` block automatically, and `fluxiq runs --settings` includes recorded settings under each listed run. Add `--json` to either command for machine-readable JSON output.

```bash
# Show one run's state, result and recorded settings provenance:
npx fluxiq inspect <runId>

# List recent runs along with their recorded settings:
npx fluxiq runs --settings
```

Example output from `fluxiq inspect <runId>`:

```text
tasks.read-open  achieved  $0.0142 spent
  path explored, verdict confirmed by check, 4 model calls, 3180 ms
  settings:
    budgetUsd: 0.25 (run)
    deadlines.llmCallMs: 30000 (server: fluxiq.settings.json)
    judge: "auto" (default)
    offlineEngine: true (default)
    recordings: true (default)
    retries: 4 (fluxnode)
```

## 5. Access settings and IAM permissions

Overrides change behaviour, never permissions. The single switch `SETTINGS_ACCESS_LAYERS` in `@fluxiq/contracts/settings` limits access settings to:

```text
default, server, workspace, project
```

Clients (`FluxIQ.connect({ settings })`), FluxNodes (`defineFluxNode`), and single runs (`fluxiq.run(..., { overrides })`) can never set an access setting. Attempting to do so is refused by name (`settings.not_at_layer` / `SdkError("invalid_settings")`).

### All access settings

`SETTINGS_ACCESS_REGISTRY` declares eight access settings. Four are direct values and four are pointer entries whose records stay in their own programs (listed in the registry so "who may set this" is answered in one place):

| Key | Kind | Allowed layers | Default / Record |
| --- | --- | --- | --- |
| `permissions.askAtStart` | Value (`"when-asked"` \| `"always"`) | `default`, `server`, `workspace`, `project` | `"when-asked"` |
| `server.signup` | Value (`"off"` \| `"open"`) | `default`, `server` | `"off"` (honoured only on `service` profile) |
| `server.profile` | Value (`"local"` \| `"self-hosted"` \| `"service"`) | `default`, `server` | `"local"` |
| `server.modelProvidersEnabled` | Value (`boolean`) | `default`, `server` | `true` |
| `models.keys` | Pointer record | `default`, `workspace` | Secret keys (Settings > AI keys) |
| `models.keyChoice` | Pointer record | `default`, `workspace` | Secret keys (Settings > AI keys) |
| `iam.policies` | Pointer record | `default`, `workspace` | Identity and access (IAM policies) |
| `tenancy.isolation` | Pointer record | `default`, `server` | Platform tenant records |

A FluxNode's `scope.acts` is not a setting: it is the grant declared on the FluxNode spec and hashed into its identity. Setting `permissions.askAtStart` to `"always"` in the server file or panel ensures every run asks its one start-of-run permission question even when a client did not request `confirmActs: "at_start"`.

### Separate IAM permissions in the panel

On `/api/panel/settings`, reading or changing behaviour settings and reading or changing access settings are guarded by separate IAM actions (for signed-in panel callers only):

| Endpoint and scope | Action | Required permission | Resource |
| --- | --- | --- | --- |
| `GET /api/panel/settings` (behaviour) | `studio:GetSettings` | `programs.read` | Project (when `?projectId=` is given) or workspace |
| `GET /api/panel/settings?kind=access` (and access/server items in unfiltered `GET`) | `iam:GetAccessSettings` | `identity.manage` | Project or workspace |
| `PUT /api/panel/settings` (workspace behaviour) | `studio:SetWorkspaceSettings` | `programs.write` | Workspace |
| `PUT /api/panel/settings` (project behaviour) | `studio:SetProjectSettings` | `flows.write` | Project |
| `PUT /api/panel/settings` (workspace access) | `iam:SetWorkspaceAccessSettings` | `identity.manage` | Workspace |
| `PUT /api/panel/settings` (project access) | `iam:SetProjectAccessSettings` | `identity.manage` | Project |

An unfiltered `GET /api/panel/settings` returns behaviour settings when `studio:GetSettings` is allowed, and includes access and read-only server settings only when `iam:GetAccessSettings` is also allowed.

## 6. Reference: behaviour and server settings

### Behaviour settings (`SETTINGS_BEHAVIOUR_REGISTRY`)

| Key | Default | Merge | Layers | Carrier |
| --- | --- | --- | --- | --- |
| `retries` | `3` (min 3, max 100) | `replace` | All 7 | `options` |
| `judge` | `"auto"` (`auto`, `always`, `off`) | `replace` | All 7 | `options` |
| `budgetUsd` | `0.25` (0 to 100000) | `replace` | All 7 | `options` |
| `budgetCeilingUsd` | None (derived) | `lowest` | All 7 (`flow` scope) | `options` |
| `model` | Derived from provider / task | `replace` | All 7 | `options` |
| `mode` | `"auto"` (`auto`, `explore`) | `replace` | All 7 | `options` |
| `timeoutMs` | None (1 to 604800000 ms) | `replace` | All 7 | `options` |
| `humanness` | Fallback `startingHumanness`, else `0` | `replace` | All 7 (`flow`, `task` scopes) | `options` |
| `startingHumanness` | None (0 to 100) | `replace` | `default`, `server`, `workspace` (`person`), `client` | `context` |
| `recordings` | `true` | `replace` | All 7 | `options` |
| `offlineEngine` | `true` | `replace` | All 7 | `options` |
| `prompts` | `{}` | `entries` | All 7 | `overrides` |
| `judgeCriteria` | `[]` (max 20 items) | `replace` | All 7 | `overrides` |
| `tools` | `{}` | `entries` | All 7 | `overrides` |
| `models.explore` | Derived (`model`) | `replace` | All 7 | `overrides` |
| `models.judge` | Derived (`model`; reserved) | `replace` | All 7 | `overrides` |
| `models.repair` | Derived (`model`; reserved) | `replace` | All 7 | `overrides` |
| `deadlines.llmCallMs` | `20000` (1000 to 45000) | `replace` | All 7 | `overrides` |
| `deadlines.judgeMs` | Derived (30000 to 1800000) | `replace` | All 7 | `overrides` |
| `deadlines.personWaitMs` | `600000` (1000 to 604800000) | `replace` | All 7 | `overrides` |
| `deadlines.modelSilence.baseMs` | `5000` (1000 to 60000) | `replace` | All 7 | `overrides` |
| `deadlines.modelSilence.capMs` | `60000` (1000 to 600000) | `replace` | All 7 | `overrides` |
| `retryWaits.backoffMs` | `[250, 1000, 2000]` | `replace` | All 7 | `overrides` |
| `retryWaits.perNodeMs` | Derived (60s base) | `replace` | All 7 | `overrides` |
| `retryWaits.perRunMs` | None | `replace` | All 7 | `overrides` |
| `pace.minStepGapMs` | None (0 to 600000) | `replace` | All 7 | `overrides` |
| `assistant.allowanceUsd` | `0.5` | `replace` | `default`, `server`, `workspace` | `none` |

### Server-only settings (`SERVER_SETTINGS_REGISTRY`)

Server-only settings live under `server.*` in `fluxiq.settings.json`, are settable only at `default` and `server`, and are read once when the server starts:

- **Deployment:** `server.publicOrigin`, `server.trustProxy`, `server.drainSeconds`, `server.setupCodeFile`, `server.logFormat`.
- **Diagnostics:** `server.gatewayTrace`, `server.llmStepLogDir`.
- **Client gateway:** `server.gateway.enabled`, `host`, `port`, `path`, `publicUrl`, `allowedOrigins`, and `server.gateway.limits.*` (`maxFrameBytes`, `helloDeadlineMs`, `messagesPerSecond`, `messageBurst`, `pendingPairingsPerAddress`, `pendingPairingsTotal`).
- **Storage paths:** `server.storage.*` (`rootDir`, `fluxiqDir`, `dataDir`, `databasesDir`, `inputsDir`, `outputsDir`, `streamsDir`, `domainsDir`, `domainProgramsDir`, `domainInputsDir`, `domainOutputsDir`, `domainConfigsDir`, `domainDataDir`, `domainDatabasesDir`, `recordingsDir`, `policiesDir`, `logsDir`, `tempDir`).
- **Workspaces:** `server.workspaces.primaryId`, `idleMs`, `cacheMax`.
- **Email delivery:** `server.email.sender`, `from`, `apiKeyFile`, `smtpUsername`, `smtpPasswordFile`, `smtpCaFile`.
- **Provisioning listener:** `server.provisioning.tokenFile`, `listen`, `allowedCidrs`.
- **Panel (also settable by the workspace):** `panel.preset` (`full`, `data-collection` or `task-automation`), `panel.brand.name`, `panel.brand.logo` (an https address or a path on the panel's own origin) and `panel.brand.accent` (a six-digit hex colour that reads clearly on white). They are access settings set at `default`, `server` and `workspace` only: they change what the panel shows, never how a run behaves.
- **Hosted environments:** `server.environments.driver`, `clientDomain`, `docker.{project,image,network}`, `runner.{authorityFile,resolveTo,memory,cpus,pids,stopSeconds}`.

For every key's exact type, default and bounds, see `packages/fluxiq/schemas/fluxiq.settings.schema.json`.

## See also

- [Options reference](../reference/options.md)
- [Overrides reference](../reference/overrides.md)
- [Keys and access](keys-and-access.md)
- [Replay and offline building](replay-and-offline-building.md)
- [Settings architecture](../../architecture/settings.md)
