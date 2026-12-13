# FluxNodes

A FluxNode is a task you declare in code and FluxIQ does for you. You say what you want, where to run it, and how to
tell that it worked. FluxIQ works out how.

FluxNodes are the only way into FluxIQ. A script, a chat and an app all run them.

> **Key feature: replay and offline building.** A task is explored with a model once, tested offline against every
> recording of how it was learned, then replayed with zero model calls. Read
> [replay and offline building](guides/replay-and-offline-building.md).

## How it fits together

| Word | What it means |
| --- | --- |
| **Environment** | The place a task happens: a website, a phone app, a desktop program. You describe it once with `defineEnvironment`. |
| **`runtime`** | The environment's name. You choose it in `defineEnvironment`, and a FluxNode says where to run by that name. |
| **Environment node** | One thing in that place: a button, a row, a field. |
| **Client** | Your program. It reports the nodes and does the actions FluxIQ chooses. |
| **FluxNode** | A task declared in code. |
| **Flow** | The steps FluxIQ learned for a FluxNode. |
| **Run** | One go at a FluxNode. The first explores. Later ones replay the Flow. |

Your client shows the environment to FluxIQ as environment nodes, and carries out the actions FluxIQ chooses. FluxIQ
learns the task once and replays it.

## Quick start

There are two ways to run the same small in-memory online shop:

- **One file, embedded (`FluxIQ.local()`):** Fastest for scripts, tests, and smaller projects. Runs the engine and your
  environments in one Node process with no panel, no separate daemon, and no WebSocket pairing. Import everything from
  `@fluxiq/sdk` (with `fluxiq` installed alongside it) or directly from `fluxiq/local`:
  - `dataDir` (optional): local SQLite folder for learned Flows and recordings; when omitted, FluxIQ uses a temporary
    directory and deletes it on `close()`.
  - `model` (optional): `{ provider: "anthropic" | "deepseek", apiKey, model? }`, kept in memory only and never written
    to disk. Omit it for zero-call replays of already-learned Flows.
  - `environments`: `[{ environment, capture, perform, clientId?, name?, onRecording? }]`, running in-process.
  - `settings` (optional): client behaviour settings such as `{ budgetUsd, recordings, offlineEngine }`.
  - Returns a `LocalFluxIQ` (`FluxIQ` with `dataDir`, `record(environmentId, event)`, `refresh(environmentId)`,
    `close()`, and `await using` support).
  - See the full one-file shop walkthrough in the [one-file quick start](../../README.md#one-file-quick-start-fluxiqlocal)
    and [embedded local mode](examples/connecting-to-servers.md#embedded-local-mode-no-server).
- **Multi-process (`fluxiq dev` and the panel):** Best when clients run in separate processes or on other machines, or
  when a team shares a panel. The [quick start](../../README.md#quick-start) builds all of it, with the same small
  online shop: the environment, its client, a FluxNode, the first run and the replay. Its files are in
  [quick-start/](quick-start):

| File | What it is |
| --- | --- |
| [shop.mjs](quick-start/shop.mjs) | The environment. It gives the `runtime` name. |
| [shop-client.mjs](quick-start/shop-client.mjs) | The client. |
| [buy-mug.mjs](quick-start/buy-mug.mjs) | The FluxNode. It names the environment as `runtime: shop.runtime`. |
| [run.mjs](quick-start/run.mjs) | Runs it. The first run prints `achieved explored`, the next `achieved replayed 0`. |
| [check-shop.mjs](quick-start/check-shop.mjs) | Tests the environment with no device and no model. |

Switching one line from `FluxIQ.local(...)` to `FluxIQ.connect({ url, credential })` moves the exact same environment
and FluxNodes onto `fluxiq dev`, a self-hosted server, or a hosted cloud server. For every field of an environment, read
[defining an environment](guides/defining-an-environment.md).

### The model key

The first run of a FluxNode explores, and exploring calls a model.

- **In embedded local mode (`FluxIQ.local()`).** Pass `model: { provider: "anthropic" | "deepseek", apiKey, model? }`
  with the key read from an environment variable (such as `process.env.ANTHROPIC_API_KEY`) or a secrets store. FluxIQ
  holds the key in memory only and never writes it to disk. Omit `model` when replaying already-learned Flows with zero
  model calls.
- **With `fluxiq dev` or a panel server.** A person adds the key in the panel, under Settings > AI keys, for Anthropic
  (Claude) or DeepSeek. The daemon reads no model key from an environment variable or a file, and `fluxiq dev` has no
  flag for one. For the local engine, run the panel on the engine's data directory (`FLUXIQ_ROOT=<data directory>`, by
  default `~/.fluxiq/data`) while `fluxiq dev` is stopped. Then stop the panel and start `fluxiq dev` again. The key is
  sealed in the data directory under a per-key data key, which the host's own protection key wraps. A connected client
  uses the configured key straight away: there is no unlock step, and revoking the client or removing its access (IAM)
  is what stops it.
- **Which model.** Set `settings.model` in `fluxiq.settings.json` (passed with `--settings` or `FLUXIQ_SETTINGS_FILE`)
  or in the panel to change the default model for either provider; see [settings](guides/settings.md). It is a model
  name, never a key. Without it the engine uses the key's provider default. In embedded mode you can also set
  `model.model`, and a client, FluxNode (`options.model`) or run can override it.
- **If it is missing.** A missing key is a setup step, never a lock. The run ends `waiting_for_person` with
  `waitingReason: "setup"`, says in `waitingFor` "No model is available for this. Add a model key in FluxIQ's settings,
  then ask again.", and its resume handle carries it on once the key is added. A key stored before host protection (a
  legacy key) needs its owner to sign in to the panel once to finish upgrading it, and a legacy key with no owner has
  to be added again. A run that replays a learned Flow makes no model call and needs no key.

Never hard-code a key value in your program, your FluxNode, or this repository.

### One server for each data directory

Only one process serves a data directory at a time: an open `FluxIQ.local({ dataDir })` instance, the panel,
`fluxiq dev`, or offline `fluxiq accounts` while its command runs. Each keeps a live view of the data in memory, so a
second process writing the same directory would leave the first serving stale chats, permissions and pairings. A second
server started on a directory in use refuses, and names the one that holds it. Give it its own `--data-dir` (or omit
`dataDir` in `FluxIQ.local()` for an isolated temporary folder deleted on `close()`), or stop the first.

The claim is the file `.fluxiq.owner` in the data directory, which the server renews every few seconds. A server that
exits removes it. One that crashed or was killed leaves it for the next server, which takes it over once it has checked
that the recorded process is gone, or, for a server in another container or on another machine, that nobody renewed
the claim for 20 seconds.

## The learned Flow

The first run of a FluxNode explores. A model works the task out in the real environment, step by step, and FluxIQ
saves what worked as a **Flow**. The build then tests that Flow offline against every recording of how it was learned,
with no live actions and no model calls of its own.

Later runs replay that Flow. A replay that passes your check makes no model call and costs $0. If the environment
changes and a step breaks, FluxIQ repairs the Flow and saves the repair. If repair cannot fix it, it explores again.
You never maintain a script. Recordings and the offline engine are on by default. A person can turn either off in the
panel, or in a FluxNode's `options`.

The Flow is filed under the FluxNode's name and spec hash. Change the goal, the types, the scope, the runtime or the
start, and you get a new task beside the old one. Change an option, the check or an override, and the learned Flow is
kept. See [spec](reference/spec.md).

## What the model sees

The definition gives each attribute of a node a matching weight and an optional `showToModel` flag (default `true`; opt out with `false`). Core scores the attributes
to recognize the same node again, and mints each node's id. The model sees only the ids, the shown
attributes, and each node's actions. See
[what the model sees](guides/defining-an-environment.md#what-the-model-sees-and-never-sees).

## How a run ends

A run keeps going until it has its result or its budget is gone, so a run rarely fails. It ends one of five ways.

| Status | Meaning |
| --- | --- |
| `achieved` | The outputs passed the type, then your check, then the judge as configured. |
| `budget_out` | The budget is gone. You get the best partial result and a resume handle. |
| `stopped` | Your program aborted it, or a person pressed Stop. A person's Stop comes with a resume handle, so they can carry it on. |
| `waiting_for_person` | Only a person can go on (a sign-in, a robot check, or something to set up first, such as a model key: `waitingReason: "setup"`; or a client to connect: `waitingReason: "client"`). You get a resume handle. |
| `failed` | The run could not do what it set out to, and says why in `endingCode` and, in plain words, `endingCause`. There is nothing to resume. |

`failed` is set in only three cases:

- `offline_engine_failed`: the Flow has recordings, the offline engine is on, and it could not run the Flow on them.
- `pipeline_failed`: a pipeline step could not go on.
- `run_failed`: a defect stopped Core from carrying the run out.

A person's Stop stays `stopped`, and a spent budget stays `budget_out`. A step that fails is retried or worked
around; it does not end the run.

A person's request from a chat runs as a FluxNode too, as that person, in their own project. See
[runs, people and home projects](guides/runs-and-people.md).

## Permissions and checks

`scope.acts` grants the lasting acts a task may take, before it starts: `change`, `send`, `money`, `delete`. Nothing
asks in the middle of a run. See [safety](guides/safety.md). `check` is your own test of the result, run in your
program. See [judging results](guides/judging-results.md).

## Connecting to a server

For scripts, tests, and single-process projects, `FluxIQ.local()` runs FluxIQ embedded inside your Node process with no
server, panel, or WebSocket pairing. When you need a separate daemon or a shared server, swap that one line for
`FluxIQ.connect`, which reaches the local engine (`fluxiq dev`), a hosted service, a self-hosted server, or a cloud
server — only the address and the credential change. See [connecting to servers](examples/connecting-to-servers.md), and
[keys and access](guides/keys-and-access.md) for how to get each credential.

## The command line

`npx fluxiq learn ./buy-mug.mjs` runs a FluxNode before you deploy it, so the first real run replays. It loads a
`.js` or `.mjs` module, and `--samples samples.json` gives it inputs to run with. These work on what you have run:

```bash
npx fluxiq runs --name shop.buy-mug   # list runs, newest first
npx fluxiq inspect <runId> --events   # one run, with its events
npx fluxiq pin shop.buy-mug           # write the learned Flow to fluxiq/pinned/ for review
```

There is one `fluxiq` command. It does `init`, `dev`, `storage`, `runs`, `inspect`, `pin`, `learn` and `help`, whether
you installed `@fluxiq/sdk`, the engine (`fluxiq`) or both. `dev` and `storage` run the engine, so they need the
`fluxiq` package in the project and say so when it is missing. `fluxiq help` lists every command with its flags and
environment variables, and `fluxiq <command> --help` prints one command's part.

## Customize everything

Every part of how a FluxNode works is yours to change, down to the prompts Core sends the model. Core keeps a short
list of safety words and gates out of reach.

- Every layer, `fluxiq.settings.json`, run provenance, and access boundaries: [settings](guides/settings.md).
- Retries, judge, budget, model, mode, timeout and humanness: [options](reference/options.md).
- Prompts, judge criteria, tool descriptions, models, deadlines, waits and pace: [overrides](reference/overrides.md).
- What can never be changed: [safety](guides/safety.md).

## All of it

Guides

- [Settings](guides/settings.md): the seven layers, `fluxiq.settings.json`, run provenance, and access permissions.
- [Defining an environment](guides/defining-an-environment.md): every field, the client, and tests with no device.
- [Replay and offline building](guides/replay-and-offline-building.md)
- [Safety](guides/safety.md)
- [Judging results](guides/judging-results.md)
- [Keys and access](guides/keys-and-access.md): how to get an API key, a paired-client token or a panel session, where model keys go, and what each may do.
- [Authenticating](guides/authenticating.md): the two servers, the three credentials, and what a person may reach.
- [Pinning a Flow](guides/pinning.md)
- [Choosing models](guides/choosing-models.md)
- [Customizing prompts](guides/customizing-prompts.md)
- [Retries and deadlines](guides/retries-and-deadlines.md)
- [Runs, people and home projects](guides/runs-and-people.md)
- [How a chat message becomes a FluxNode run](guides/chat-runs.md)

Examples

- [Connecting to servers](examples/connecting-to-servers.md): embedded local mode (`FluxIQ.local()`), the local engine, a hosted panel, a self-hosted server and the cloud, with each credential.
- [An Android environment](examples/android-environment.md) (an example: no Android host is built)
- [Reading a list, with a check](examples/scraping-with-check.md) (a website example)
- [A node with custom prompts and criteria](examples/custom-prompts-and-criteria.md)
- [A pipeline](examples/pipeline.md)
- [Per-run overrides over HTTP](examples/per-run-overrides-http.md)

Reference

- [Spec](reference/spec.md): every field of a FluxNode declaration.
- [Options](reference/options.md): retries, judge, budget, model, mode, timeout, humanness.
- [Overrides](reference/overrides.md): prompt sections, tools, criteria, models, deadlines, waits, pace.
- [HTTP API](reference/http-api.md): every endpoint, request, response and the event stream.
- [Connecting the SDK](reference/sdk-connect.md): `FluxIQ.connect` for the local engine, hosted, self-hosted and cloud servers, and each credential.
- [Errors](reference/errors.md): every named code, its cause and its fix.
- [Limits](reference/limits.md): every bound in one table.

## Coming soon

- Ready-made person-needed handlers (notify a person, wait for the answer).
