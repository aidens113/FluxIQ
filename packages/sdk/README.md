# @fluxiq/sdk

The one client library for FluxIQ. A FluxNode is the only way into FluxIQ, and this package is how a program
declares one, runs it and reads typed results. The FluxIQ chat, the panel, the CLI and your own apps all use it.

It reaches any FluxIQ server the same way: the local engine, a hosted panel, a self-hosted server or the cloud.
It runs in Node and in a browser.

```sh
npm install @fluxiq/sdk
```

## Declare a FluxNode and run it

A FluxNode says what to achieve in a place (a runtime), what goes in, what must come out, and what it may do. The
example below works a task-list app on a phone. Nothing in the SDK is specific to phones: a website, a desktop app
or a machine with an API is another `runtime` that an environment plugs in.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const openTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the first {count} tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({ count: z.number().int().max(20) }),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] },
  check: ({ outputs, inputs }) => outputs.tasks.length <= inputs.count || "too many tasks"
});

const fluxiq = await FluxIQ.connect(); // Node: finds the local engine and any key itself
const run = await fluxiq.run(openTasks, { count: 5 });
if (run.status === "achieved") console.log(run.outputs.tasks); // typed
```

- `inputs` and `outputs` take zod schemas or raw JSON Schema in the contracts' subset. A `pattern` beside a `format` is dropped; a bare `pattern` is an `SdkError` that suggests a format.
- A run ends `achieved`, `budget_out`, `stopped`, `waiting_for_person` or `failed`. A budget-out, waiting or person-stopped run carries a `resumeHandle` for `fluxiq.resume(node, handle, { addBudgetUsd })`. The engine never keeps a run's secret inputs, so a run it read back after restarting goes on only once they are given again (its result lists them in `secretInputsNeeded`, and one that waits for a person says so in `waitingFor`): `fluxiq.resume(node, handle, { secretInputs: { password } })`. A `failed` run has nothing to resume: its `endingCode` names why (`offline_engine_failed`, `pipeline_failed` or `run_failed`) and its `endingCause` says it in plain words.
- `check` runs in your process when the engine asks. `onPersonNeeded` answers a person-only moment. `signal` stops the run.
- `fluxiq.stream(node, inputs)` yields every event of a run as it happens.
- `pipeline("name").fromInput("rows").map(node, {...}).sink(...).build()` builds a data pipeline definition.

## The first run learns, later runs replay

The first run of a FluxNode explores live with a model and saves a Flow. The build then tests that Flow offline
against every recording of how it was learned, with no live actions and no model calls of its own. Every later run
replays the Flow with no model call. A run that breaks repairs itself and saves the repair. Recordings and the
offline engine are on by default; a person can turn either off in the panel, or a FluxNode can set `options`.

```ts
import { defineFluxNode, z } from "@fluxiq/sdk";

const sameTask = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] },
  options: { recordings: true, offlineEngine: true } // both default to true
});
```

[Replay and offline building](https://github.com/aidens113/FluxIQ/blob/main/docs/fluxnodes/guides/replay-and-offline-building.md)
shows each stage and the measured model-call counts.

## Connecting to a server

`FluxIQ.connect` takes a `FluxIQServerConnection` (`@fluxiq/contracts/connection`): a `url` and a `credential`.

```ts
import { FluxIQ } from "@fluxiq/sdk/client"; // browser-safe; `@fluxiq/sdk` in Node

export async function connectEverywhere(key: string, token: string) {
  await FluxIQ.connect(); // the local engine, open mode
  await FluxIQ.connect({ url: "https://getfluxiq.com", credential: { kind: "api-key", key } });
  await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { kind: "paired-client", token } });
  return FluxIQ.connect({ url: location.origin, credential: { kind: "panel-session" } }); // the panel's own cookie
}
```

- `url`: `https://` anywhere, or `http://` on this computer. Only its origin is used. Omitted, the local engine at `http://127.0.0.1:3000`.
- With no credential the connection is open mode, which only a local engine accepts.
- `api-key` and `paired-client` are sent as `Authorization: Bearer`. Keep a token out of the `url`. A signing key (PEM, or `fxkey1.`) is never sent: `@fluxiq/sdk` proves it by the key exchange, and `@fluxiq/sdk/client` refuses it.
- `panel-session` sends no token; calls go with `credentials: "include"`.
- `settings: { recordings?, offlineEngine? }` go with every run as `context.clientSettings`.

There are two entries:

- `@fluxiq/sdk/client` imports nothing from `process`, `fs`, `os` or any `node:` module, and makes no request until the first call. Use it in a browser or extension.
- `@fluxiq/sdk` is for Node. It adds the conveniences below, and its `FluxIQ` is a subclass of the client entry's.

The full reference is [SDK: connecting to a server](https://github.com/aidens113/FluxIQ/blob/main/docs/fluxnodes/reference/sdk-connect.md).
A walk through each kind of server is [connecting to servers](https://github.com/aidens113/FluxIQ/blob/main/docs/fluxnodes/examples/connecting-to-servers.md).

### Node: finding the server and the key

In Node, `FluxIQ.connect({ url?, credential?, apiKey?, keyFile?, profile?, settings? })` uses a `credential` as given. Without one it walks a credential chain and stops at the first key it is told about. A key that is named and cannot be used is an error; it never falls through.

1. the explicit option (`apiKey`, `keyFile` or `profile`);
2. `FLUXIQ_KEY` (PEM, or `fxkey1.<base64url>`), then `FLUXIQ_KEY_FILE`;
3. `FLUXIQ_KEY_PROFILE`;
4. a `profile` in the project's `fluxiq.config.json` (which never holds a key);
5. the `[default]` profile of `~/.fluxiq/credentials`;
6. no key: open mode, which only a local engine accepts.

Private keys live only under `~/.fluxiq/keys/` (`FLUXIQ_CONFIG_DIR` moves the folder). The address defaults to `http://127.0.0.1:3000`; `FLUXIQ_ENDPOINT` or a profile's `endpoint` changes it, and it follows the same address rule as `url`.

## Data pipelines

`pipeline(name).fromInput("rows")...build()` builds a data pipeline (map a FluxNode over records, filter, transform, join, sort, sink). Run it like a FluxNode:

```ts
import { FluxIQ, defineFluxNode, pipeline, z } from "@fluxiq/sdk";

const lookup = defineFluxNode({
  name: "tasks.title-of",
  runtime: "android",
  goal: "Read the title of the task numbered {number}.",
  start: "com.example.tasks",
  inputs: z.object({ number: z.number().int() }),
  outputs: z.object({ title: z.string() }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const built = pipeline("tasks.title-report").fromInput("numbers").map(lookup, { inputs: { number: { field: "number" } } }).build();

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.runPipeline(built, { numbers: [{ number: 1 }, { number: 2 }] });
if (run.status === "achieved") console.log(run.outputs); // the final records, with lineage on `run.lineage`
```

The engine compiles the pipeline to a Flow and registers it on the way (`fluxiq.registerPipeline(built)` registers without running), so the second run replays every mapped call at no model cost. Function transforms and sinks written in your program run here: the engine asks for them over `transform_needed`, and `runPipeline` answers from the built callbacks (`options.transforms` adds to or replaces them). A mapped call that ends budget out, stopped or waiting ends the pipeline the same way; continue it with `fluxiq.resumePipeline(built, run.resumeHandle)`.

## Building a client

A client wraps FluxNodes and shows what is happening. Mount the chat from
[`@fluxiq/ui-components`](https://github.com/aidens113/FluxIQ/blob/main/packages/ui-components/README.md) over a connected
SDK client, and attach an environment with
[`@fluxiq/client-gateway-websocket`](https://github.com/aidens113/FluxIQ/blob/main/packages/client-gateway-websocket/README.md)
when the client holds a device. Keys, settings and projects live in the panel.

## The `fluxiq` command

| Command | Does |
| --- | --- |
| `fluxiq init` | Creates `~/.fluxiq` with an owner Ed25519 key pair (owner-only permissions) and a `[default]` profile. Writes nothing into the project. |
| `fluxiq dev` | Starts the local engine. Runs in the `fluxiq` package, so it needs that package in the project and says how to install it otherwise. |
| `fluxiq storage <step>` | Inspects, sets up, migrates or rolls back a data directory's storage, offline. Needs the `fluxiq` package, like `dev`. |
| `fluxiq help` | Lists every command with its flags and environment variables; `fluxiq <command> --help` prints one command's part. |
| `fluxiq runs` | Lists runs. |
| `fluxiq inspect <runId> [--events]` | Shows a run's state, result and events. |
| `fluxiq pin <name>` | Pins the learned Flow and writes `fluxiq/pinned/<name>.flow.json` for review. |
| `fluxiq learn <module> --samples <file.json>` | Runs a FluxNode over sample inputs before deployment. The module is `.js` or `.mjs`. |

## License

Source-available under the FluxIQ license included with this package.
