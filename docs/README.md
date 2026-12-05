# FluxIQ Documentation

Start with FluxNodes. A FluxNode is how you use FluxIQ: every client, the panel's chat included, runs FluxNodes
through `@fluxiq/sdk`. These pages are readable here and through the Docs program in the panel.

## FluxNodes: start here

- [FluxNodes](fluxnodes/README.md): what a FluxNode is, a five-minute quick start, and how a run ends.
- [Replay and offline building](fluxnodes/guides/replay-and-offline-building.md): explore once, test offline
  against every recording, then replay with zero model calls. FluxIQ's core feature.

### Guides

- [Defining an environment](fluxnodes/guides/defining-an-environment.md): plug in any environment with
  `defineEnvironment`, with attribute weights and `showToModel` (opt-out with `false`).
- [Authenticating](fluxnodes/guides/authenticating.md): the servers, the three credentials, and what a person may
  reach.
- [Runs, people and home projects](fluxnodes/guides/runs-and-people.md)
- [How a chat message becomes a FluxNode run](fluxnodes/guides/chat-runs.md)
- [Pinning a Flow](fluxnodes/guides/pinning.md)
- [Judging results](fluxnodes/guides/judging-results.md)
- [Choosing models](fluxnodes/guides/choosing-models.md)
- [Customizing prompts](fluxnodes/guides/customizing-prompts.md)
- [Retries and deadlines](fluxnodes/guides/retries-and-deadlines.md)
- [Safety](fluxnodes/guides/safety.md)

### Examples

- [Connecting to servers](fluxnodes/examples/connecting-to-servers.md): the local engine, hosted, self-hosted and
  cloud servers, with each credential.
- [An Android environment](fluxnodes/examples/android-environment.md)
- [Reading a list, with a check](fluxnodes/examples/scraping-with-check.md)
- [Custom prompts and criteria](fluxnodes/examples/custom-prompts-and-criteria.md)
- [A pipeline](fluxnodes/examples/pipeline.md)
- [Per-run overrides over HTTP](fluxnodes/examples/per-run-overrides-http.md)

### Reference

- [Spec](fluxnodes/reference/spec.md), [options](fluxnodes/reference/options.md) and
  [overrides](fluxnodes/reference/overrides.md)
- [SDK: connecting to a server](fluxnodes/reference/sdk-connect.md)
- [HTTP API](fluxnodes/reference/http-api.md)
- [Errors](fluxnodes/reference/errors.md) and [limits](fluxnodes/reference/limits.md)
- [Framework API reference](reference/framework-reference.md) (generated)

## Running FluxIQ

- [Self-hosting](operations/self-hosting.md)
- [Cloud portability](operations/cloud-portability.md)
- [Data and state](operations/data-and-state.md)
- [Quality and dependency security](operations/quality-and-security.md)
- [Licensing](legal/licensing.md)

## How FluxIQ is built

- [Architecture overview](architecture/README.md)
- [Environments](architecture/environments.md)
- [Package boundaries and distribution](architecture/package-boundaries.md)
- [Code structure](architecture/code-structure.md)
- [Current system](architecture/current-system.md)
- [Runtime kernel](architecture/runtime-kernel.md)
- [Runtime ownership](architecture/runtime-ownership.md)
- [Program layout](architecture/program-layout.md) and [global programs](programs/global-programs.md)
- [Documentation system](architecture/docs-system.md)
- [UI theme](architecture/ui-theme.md)
- [Migration plan](architecture/migration-plan.md) and [roadmap](architecture/roadmap.md)

## Panel and transport internals

These pages describe how the panel and its transport work inside. You do not need them to build with FluxNodes:
builds and runs go through FluxNode runs only, and the SDK handles the transport.

- [Client gateway WebSocket integration](integrations/client-gateway-websocket.md): the transport under the SDK
  and environment clients.
- [Automation Studio](architecture/automation-studio.md): the panel's controller for configuration and projects.
- [Automation Studio importer guide](integrations/automation-studio-importing-repos.md)
- [Automation Studio Flow regions](architecture/automation-studio-flow-regions.md)
- [Automation Studio Flow DSL](architecture/automation-studio-flow-dsl.md)
- [Automation Studio native and code nodes](architecture/automation-studio-native-nodes.md)
- [Automation Studio adaptive release checklist](operations/automation-studio-adaptive-release-checklist.md)
- [Automation Studio scale certification](operations/automation-studio-scale-certification.md)
- [Automation Studio legacy retirement runbook](operations/automation-studio-legacy-retirement.md)

## Stable reference and runtime snapshots

The [framework API reference](reference/framework-reference.md) is generated and versioned with the authored
docs. Regenerate it with `pnpm docs:reference`; `pnpm docs:check` checks that it is fresh and that local
Markdown links resolve.

The Docs program also shows pages built from the running host at `.fluxiq/cache/docs/`. They are ignored
runtime state and include:

- the platform map;
- the global program catalog and API map;
- the database inventory;
- background task state;
- deployment sync state;
- host domain registrations;
- host input and output contracts;
- a browsable TypeDoc reference and reflection model.

Runtime rebuilds never write into this repository's `docs/` tree.
