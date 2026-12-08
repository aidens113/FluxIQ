# Architecture

FluxIQ is split into framework packages and downstream domain packages.

Framework packages provide reusable mechanics:

- program routing and scoped control-panel surfaces;
- authentication, authorization, action gates, and vault contracts;
- data repositories and migration contracts;
- flow documents, validation, execution, and result semantics;
- component registry contracts and domain-neutral node packs;
- runtime sessions and compute dispatch contracts;
- the automation runtime, services, stores and model loop that Automation Studio
  controls: documents, recordings, policy artifacts, Flow building and runs;
- a reusable chat UI (`@fluxiq/ui-components`) any client can mount.

Downstream projects provide domain behavior:

- domain manifests;
- input definitions for observable state, events, records, or external signals;
- output definitions for actions, writes, dispatches, or other effects;
- domain component packs;
- runtime capabilities;
- data adapters;
- domain-specific programs;
- generated policies, recordings, and private assets.

Framework packages must not directly import downstream domains. Domain behavior
is loaded through manifests and explicit adapters.

## Hosted Web Request Ownership

The web host selects a customer's workspace through its trusted identity and
workspace adapters. `apps/web/src/lib/workspaces/routes` holds that exact
instance until the response finishes, with current session, membership, client
binding and IAM checks. Body-derived resources may be resolved after identity
selection and before target authorization; this does not grant permission to
execute an action while parsing the request. The selected workspace never
changes halfway through a request.

Buffered JSON routes retain their lease through serialization and a final
authority check. Dataset exports use the separate stream owner: no producer
read before consumer demand, authority/domain checks around each read, and one
cleanup path for EOF, cancellation, abort and failure. Cleanup requests producer
return and waits for pending work before releasing the instance. Already
delivered bytes cannot be recalled after authority changes.

`apps/web/src/lib/workspaces/presentation` owns panel and recording context per
exact workspace/runtime instance and user/client. Replacing or retiring an
instance invalidates its pending context writes and recording callbacks. The
web composition installs a provider on every primary and tenant instance;
primary reload preserves other tenants' contexts. Service status projects only
safe readiness fields and omits host paths and raw gateway errors. Presentation
is not authorization: routes must still verify current project visibility and
gateway-row ownership before returning it.

The shared `uploadTraceArtifact` helper accepts an optional synchronous
`beforeIntake` veto after its awaited authorization check. Only a literal `true`
allows intake when the hook is present; a false result preserves the stale-upload
403 and a thrown hook returns a fixed 503. No await separates this guard from
artifact intake. It supplements full authorization and does not replace it or
provide an atomic transaction across external identity stores. Existing callers
that omit the hook retain their behavior.

## Domain Inputs And Outputs

Importer repositories are responsible for specifying what a domain can observe
and what it can affect. FluxIQ should automate through those declared surfaces,
not through hidden domain globals.

Domain manifests can declare:

- `inputs`: state, events, records, snapshots, external data, or signals the
  domain exposes to the framework;
- `outputs`: actions, commands, writes, dispatches, generated artifacts, or
  effects the framework may request through domain adapters.

Framework components and Automation Studio actions can then declare
`requiredInputs` and `requiredOutputs`. The runtime can validate that a domain
can satisfy a policy before attempting to execute it.

## Package And Internal Boundaries

The framework runtime is published as `fluxiq`, with browser-safe contracts and
WebSocket transport separated so clients do not install the Node runtime. See
[`package-boundaries.md`](./package-boundaries.md) for package ownership,
compiled exports, clean-consumer validation, and release policy. Internally the
runtime keeps clear folders rather than many tiny workspace packages.

| Internal Area | Owns | Must Not Own |
| --- | --- | --- |
| `src/core` | shared primitives and result types | domain concepts |
| `src/domains` | domain manifest and registry contracts | built-in domain packages |
| `src/programs` | global framework programs, program catalog, scope model, and global program API registry. A controller program such as Automation Studio holds only endpoint registration, view state and metadata | domain program implementations, and backend logic for any program |
| `src/api-contracts` | shared API schemas, including `api-contracts/automation` for Automation Studio's endpoints | private domain payloads |
| `src/flows` | flow graph model, executable graph contracts and validation, and the authoring model and Flow source language (`flows/authoring`) | runtime side effects or editor/project persistence |
| `src/framework` | host-project bootstrap, the top-level FluxIQ class, the automation service (`framework/automation-service`) and automation persistence (`framework/persistence/automation`) | domain implementation code |
| `src/components` | component metadata and neutral node packs | domain actions |
| `src/engine` | session lifecycle, node dispatch and automation graph execution | domain decision logic or editor/project persistence |
| `src/runtime` | runtime services, host ports, execution support, the Flow-building model loop (`runtime/llm`), Flow authoring, result verification, adaptation, conversations, activity and domain adapter boundaries | concrete browser/DOM interpretation or program persistence |
| `src/io` | input/output adapter contracts, streams, dispatch, and validation | domain implementation details |
| `src/ui` | reusable React UI primitives | domain-specific screens |

Nothing under `src/` other than the program catalog imports a program; the
structure audit enforces it. The chat UI is not part of `fluxiq`: it is the
separate package `packages/ui-components`, which each client mounts through
ports. See [runtime ownership](runtime-ownership.md) for where each Automation
Studio capability lives.

Global program internals use the layout described in
[`program-layout.md`](./program-layout.md).

## Authored Architecture Docs

- [Managed hosts](managed-hosts.md): launcher lifecycle, gateway enrolment,
  service IAM authority, per-run leases and execution-provider binding.

- [Current System](current-system.md)
- [Automation Studio Architecture](automation-studio.md)
  - [Workspace And Authoring UI](automation-studio/workspace.md)
  - [Canonical Persistence](automation-studio/persistence.md)
  - [Dataset Source Captures](automation-studio/dataset-captures.md): immutable
    originals, framed streaming, integrity, owner scopes and read capabilities
  - [Client Gateway](automation-studio/client-gateway.md)
  - [Flow Authoring](automation-studio/flow-authoring.md) — written steps,
    bindings and Flow inputs, and the build's test of a loop
- [Automation Studio Importer Guide](../integrations/automation-studio-importing-repos.md)
- [Client Gateway WebSocket Integration](../integrations/client-gateway-websocket.md)
- [Environments](environments.md): defining an environment for a client, its
  environment nodes, ids, what the model sees, actions, and the client and test client
- [Runtime Kernel](runtime-kernel.md)
- [Runtime Ownership](runtime-ownership.md)
- [Pure Data Processing](pure-data-processing.md): pure processing kernels over complete data
  - [Model Presentation](model-presentation.md): token-bounded views of complete processed JSON,
    with authority-bound handles and resumable cursors; computation and storage stay complete
- [Settings](settings.md) — unified registry, seven-layer resolver, self-host
  `fluxiq.settings.json`, runtime delivery, run provenance and access IAM
- [Humanness](humanness.md) — the 0-100 setting: what each level changes, level 0 as
  today's path, the safety lines, seeds and replay
- [Platform: The IAM Engine](platform.md) — inert IAM evaluator, store, audit,
  authorizer and catalog generator under `src/platform/`
- [Documentation System](docs-system.md)
- [Program Layout](program-layout.md)
- [Code Structure](code-structure.md) — placement procedure, feature and kind
  directories, `tests/` mirroring, size budgets, and how to divide a file
- [Package Boundaries And Distribution](package-boundaries.md)
- [UI Theme](ui-theme.md)
- [Panel Page Kit](panel-kit.md)
- [Migration Plan](migration-plan.md)
- [Roadmap](roadmap.md)

## Loading Model

The framework should discover domains from downstream registrations supplied by
the host application. A domain registration is data plus adapters:

```ts
import type { DomainRegistration } from "fluxiq";

export const domain: DomainRegistration = {
  manifest: {
    id: "example",
    title: "Example Domain",
    category: "Examples",
    description: "A downstream domain package.",
    icon: "blocks",
    capabilities: ["capture", "input"]
  },
  componentPacks: ["@example/components"],
  programExtensions: ["@example/programs"]
};
```

An importer can register its IO surface as one package:

```ts
import { defineDomainIo, defineInput, defineOutput } from "fluxiq";

const io = defineDomainIo({
  domainId: "example",
  inputs: [defineInput({
    definition: {
      id: "primary-pressed",
      title: "Primary control pressed",
      role: "action",
      outputId: "activate-element"
    },
    mode: "stream",
    outputBinding: {
      outputId: "activate-element",
      toPayload: (event) => ({ elementId: String(event.payload.elementId) })
    }
  })],
  outputs: [defineOutput({
    definition: {
      id: "activate-element",
      title: "Activate element",
      description: "Activates one domain-owned element.",
      safety: { level: "review" }
    },
    mode: "request",
    dispatch: async ({ payload }) => ({ ok: true, outputId: "activate-element", payload })
  })]
});

fluxiq.registerDomainIo(io);
```

The framework can display and scope this domain without importing its
implementation directly.

## Host Project Setup

Downstream projects can import the main framework package and let FluxIQ create
the local folder structure it needs:

```ts
import { FluxIQ } from "fluxiq";
import { domain } from "./domains/example/domain";

const fluxiq = FluxIQ.create({
  rootDir: process.cwd(),
  domains: [domain]
});

await fluxiq.setup();
```

On a fresh importing repository this creates only:

```text
.fluxiq/
  config.json
```

Databases and artifact directories appear lazily on first write. Global
framework state uses `.fluxiq/global.sqlite`; domain runtime state uses
`.fluxiq/domains/{domain-id}/`. The active domain can
come from `FluxIQ.create({ domainId })`, `FLUXIQ_DOMAIN_ID`,
`FLUXIQ_HOST_DOMAIN`, or the first domain passed to `FluxIQ.create({ domains })`.
The Next.js web runtime also infers the active domain when the importing host
module registers exactly one domain; hosts with multiple registered domains
must select one explicitly with `FLUXIQ_DOMAIN_ID` or `FLUXIQ_HOST_DOMAIN`.

Host projects own
domain-specific programs in the configured domain program root, which defaults
to `domains/{domain-id}/programs` outside `.fluxiq`. Their registered domain
manifest remains the authority for domain names and labels in the global
editor. "Global" describes shared framework ownership, not generic branding.

Host projects can set `FLUXIQ_ROOT` to move the framework root without changing
code. They can set `FLUXIQ_DOMAIN_ID` or `FLUXIQ_HOST_DOMAIN` to choose the
active domain target. They can also supply legacy folder overrides such as `FLUXIQ_DATA_DIR`,
`FLUXIQ_DOMAINS_DIR`, `FLUXIQ_DOMAIN_PROGRAMS_DIR`, `FLUXIQ_RECORDINGS_DIR`,
`FLUXIQ_POLICIES_DIR`, `FLUXIQ_LOGS_DIR`, and `FLUXIQ_TEMP_DIR`. Constructor
options override environment variables; externally managed overrides are not
automatically migrated. `FluxIQ.create()` loads `.env` and
`.env.local` from the current working directory by default for non-Next.js Node
hosts.
### Recording and policy boundary

Inputs carry a recording role: `state`, `event`, `telemetry`, or `action`.
Only an `action` input may name an `outputId`. During recording, that binding
creates an output-native action candidate; it is never treated as policy state.
State inputs contribute observation and condition evidence, while events,
telemetry, and unmapped actions remain non-executable evidence.

Importing repositories define the output node's title, description, payload
schema, capabilities, safety metadata, and `dispatch` implementation. FluxIQ
stores the output ID and mapped payload in the proposed policy, then dispatches
it through the registered adapter at runtime. It never stores or evaluates
domain JavaScript in a recording or policy.
