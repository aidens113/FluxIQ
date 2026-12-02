# FluxNodes

A FluxNode is a task you declare in code and FluxIQ does for you. You say what you
want, where to start, and what the answer looks like. FluxIQ works out how.

FluxNodes are the only way into FluxIQ. A script, a chat, an extension and an app all wrap
them. A FluxNode runs in an **environment**: a web browser, an Android device, a desktop app,
a kiosk, anything a client can show to Core as environment nodes and act on. The web is one
environment among others. This one runs in a web environment:

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const cheapestListings = defineFluxNode({
  name: "market.cheapest-listings",
  runtime: "web",
  goal: "Find the {count} cheapest listings for {query}.",
  start: "https://market.example/",
  inputs: z.object({ query: z.string(), count: z.number().int().max(10) }),
  outputs: z.object({ listings: z.array(z.object({ title: z.string(), price: z.number() })) }),
  scope: { sites: ["market.example"], acts: ["read"] },
  check: ({ outputs, inputs }) => outputs.listings.length === inputs.count || "wrong number of listings"
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(cheapestListings, { query: "lens hood", count: 3 });
if (run.status === "achieved") console.log(run.outputs.listings);
```

This one runs in an Android environment. Only `runtime`, `start` and `scope` differ:

```ts
import { defineFluxNode, z } from "@fluxiq/sdk";

const openTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});
```

> **Key feature: replay and offline building.** A task is explored with a model once, tested offline against
> every recording of how it was learned, then replayed with zero model calls. Read
> [replay and offline building](guides/replay-and-offline-building.md).

## The learned Flow

The first run of a FluxNode explores. A model works the task out in the real environment, step by
step, and FluxIQ saves what worked as a **Flow**. The build then tests that Flow offline against
every recording of how it was learned, with no live actions and no model calls of its own.

Later runs replay that Flow. A replay that passes your check makes no model call and costs
$0. If the environment changes and a step breaks, FluxIQ repairs the Flow and saves the repair.
If repair cannot fix it, it explores again. You never write selectors, and you never maintain a
script. Recordings and the offline engine are on by default. A person can turn either off in the
panel, or in a FluxNode's `options`.

## What the model sees

An environment describes itself to Core as environment nodes. The client defines each node's
attributes with `defineEnvironment`, and gives each attribute a matching weight and an opt-in
`showToModel`. Core scores the attributes to recognize the same node again and mints each node's id.
The model sees only the ids, the attributes marked `showToModel`, and each node's actions. See
[an Android environment](examples/android-environment.md).

The Flow is filed under the FluxNode's name and spec hash. Change the goal, the types, the
scope, the runtime or the start, and you get a new task beside the old one. Change an option,
the check or an override, and the learned Flow is kept. See [spec](reference/spec.md).

## How a run ends

A run keeps going until it has its result or its budget is gone, so a run rarely fails. It ends one of five ways.

| Status | Meaning |
| --- | --- |
| `achieved` | The outputs passed the type, then your check, then the judge as configured. |
| `budget_out` | The budget is gone. You get the best partial result and a resume handle. |
| `stopped` | Your program aborted it, or a person pressed Stop. A person's Stop comes with a resume handle, so they can carry it on. |
| `waiting_for_person` | Only a person can go on (a sign-in, a robot check, or something to set up first, such as a model key: `waitingReason: "setup"`). You get a resume handle. |
| `failed` | The run could not do what it set out to, and says why in `endingCode` and, in plain words, `endingCause`. There is nothing to resume. |

`failed` is set in only three cases:

- `offline_engine_failed`: the Flow has recordings, the offline engine is on, and it could not run the Flow on them.
- `pipeline_failed`: a pipeline step could not go on.
- `run_failed`: a defect stopped Core from carrying the run out.

A person's Stop stays `stopped`, and a spent budget stays `budget_out`. A step that fails is retried or worked
around; it does not end the run.

A person's request from a chat runs as a FluxNode too, as that person, in their own project. See
[runs, people and home projects](guides/runs-and-people.md).

## Five-minute quickstart

You need Node 22 or newer.

```bash
pnpm add @fluxiq/sdk
pnpm add -D fluxiq
npx fluxiq init     # makes ~/.fluxiq and an owner key; writes nothing into your project
npx fluxiq dev      # starts the local engine on http://127.0.0.1:3000
```

Give the engine a model key before the first run. The first run of a FluxNode explores, and
exploring calls a model.

- **Where the key lives.** The engine reads no model key from an environment variable or a file, and
  `fluxiq dev` has no flag for one. A model key is an entry of kind `llm` in the engine's Secret
  Keys, stored in its data directory, for the provider Anthropic (Claude) or DeepSeek. Add it in the
  FluxIQ web panel under Settings > AI keys, with the panel serving that data directory
  (`FLUXIQ_ROOT=<data directory>`, by default `~/.fluxiq/data`) while `fluxiq dev` is stopped; then
  stop the panel and start `fluxiq dev` again. The key is sealed in the data directory under a
  per-key data key, which the host's own protection key wraps. A connected client uses the
  configured key straight away: there is no unlock step, and revoking the client or removing its
  access (IAM) is what stops it.
- **One server per data directory.** Only one process serves a data directory at a time: the web
  panel, `fluxiq dev`, or offline `fluxiq accounts` while its command runs. Each keeps a live view of
  the data in memory, so a second process writing the same directory would leave the first serving
  stale chats, permissions and pairings. A second server started on a directory in use refuses with
  a message naming the one that holds it; give it its own `--data-dir`, or stop the first. The claim
  is the file `.fluxiq.owner` in the data directory, which the server renews every few seconds. A
  server that exits removes it. One that crashed or was killed leaves it behind for the next
  server, which takes it over once it has checked that the recorded process is gone, or, for a
  server in another container or on another machine, that nobody renewed the claim for 20 seconds.
- **Which model.** `FLUXIQ_LLM_DEFAULT_MODEL` names the default model, for either provider, in the
  environment of `fluxiq dev`. It is a model name, never a key. Without it the engine uses its own
  default model. A FluxNode can name another with its `model` option.
- **If it is missing.** With no enabled model key the engine has no model to call and says so: "No
  model is available for this. Add a model key in FluxIQ's settings, then ask again." A missing
  key is a setup step, never a lock: the run ends `waiting_for_person` with `waitingReason: "setup"`
  and those words in `waitingFor`, and its resume handle carries it on once the key is added. A key stored before host protection (a legacy key) needs its
  owner to sign in to the FluxIQ panel once to finish upgrading it, and a legacy key with no owner
  has to be added again. A run that replays a learned Flow makes no model call and needs no key.

Never put a key value in your program, your FluxNode, or this repository.

A FluxNode that runs in a web environment needs a client attached to that environment. The
[Android example](examples/android-environment.md) shows how an environment client attaches.

The four steps are connect, define, run and read the result. This program does all four. Save it
as `node.ts` and run it with your usual TypeScript runner.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

// Define: what to do, where to start, and what the answer looks like.
const cheapestListings = defineFluxNode({
  name: "market.cheapest-listings",
  runtime: "web",
  goal: "Find the {count} cheapest listings for {query}.",
  start: "https://market.example/",
  inputs: z.object({ query: z.string(), count: z.number().int().max(10) }),
  outputs: z.object({ listings: z.array(z.object({ title: z.string(), price: z.number() })) }),
  scope: { sites: ["market.example"], acts: ["read"] },
  check: ({ outputs, inputs }) => outputs.listings.length === inputs.count || "wrong number of listings"
});

// Connect: the local engine here. Pass a url and a credential for any other server.
const fluxiq = await FluxIQ.connect();

// Run, then read the result.
const run = await fluxiq.run(cheapestListings, { query: "lens hood", count: 3 });
console.log(run.status, run.path, run.cost);
if (run.status === "achieved") console.log(run.outputs.listings);
```

To connect to a hosted panel, a self-hosted server or the cloud instead, give `FluxIQ.connect` a `url`
and a `credential`. See [connecting to servers](examples/connecting-to-servers.md), and
[keys and access](guides/keys-and-access.md) for how to get each credential.

The first run prints `path: "explored"` and a cost above zero. Run it again. It prints
`path: "replayed"` and `calls: 0`.

The command line works on what you have run:

```bash
npx fluxiq runs --name market.cheapest-listings   # list runs, newest first
npx fluxiq inspect <runId> --events                # one run, with its events
npx fluxiq pin market.cheapest-listings            # write the learned Flow to fluxiq/pinned/ for review
```

`fluxiq learn ./node.mjs --samples samples.json` runs a FluxNode over sample inputs before
you deploy it, so the first real run replays. `learn` loads a `.js` or `.mjs` module.

## Customize everything

Every part of how a FluxNode works is yours to change, down to the prompts Core sends the
model. Core keeps a short list of safety words and gates out of reach.

- Retries, judge, budget, model, mode, timeout and humanness: [options](reference/options.md).
- Prompts, judge criteria, tool descriptions, models, deadlines, waits and pace:
  [overrides](reference/overrides.md).
- What can never be changed: [safety](guides/safety.md).

## Pages

Reference

- [Spec](reference/spec.md): every field of a FluxNode declaration.
- [Options](reference/options.md): retries, judge, budget, model, mode, timeout, humanness.
- [Overrides](reference/overrides.md): prompt sections, tools, criteria, models, deadlines, waits, pace.
- [HTTP API](reference/http-api.md): every endpoint, request, response and the event stream.
- [Connecting the SDK](reference/sdk-connect.md): `FluxIQ.connect` for the local engine, hosted, self-hosted and cloud servers, and each credential.
- [Errors](reference/errors.md): every named code, its cause and its fix.
- [Limits](reference/limits.md): every bound in one table.

Guides

- [Customizing prompts](guides/customizing-prompts.md)
- [Retries and deadlines](guides/retries-and-deadlines.md)
- [Judging results](guides/judging-results.md)
- [Choosing models](guides/choosing-models.md)
- [Pinning a Flow](guides/pinning.md)
- [Safety](guides/safety.md)
- [Runs, people and home projects](guides/runs-and-people.md)
- [Keys and access](guides/keys-and-access.md): how to get an API key, a paired-client token or a panel session, where model keys go, and what each may do.
- [Authenticating](guides/authenticating.md): the two servers, the three credentials, and what a person may reach.
- [How a chat message becomes a FluxNode run](guides/chat-runs.md)

Examples

- [Connecting to servers](examples/connecting-to-servers.md): the local engine, a hosted panel, a self-hosted server and the cloud, with each credential.
- [A scraping node with a check](examples/scraping-with-check.md)
- [A node with custom prompts and criteria](examples/custom-prompts-and-criteria.md)
- [A pipeline](examples/pipeline.md)
- [Per-run overrides over HTTP](examples/per-run-overrides-http.md)
- [An Android environment](examples/android-environment.md) (an example: no Android host is built)

## Coming soon

- Ready-made person-needed handlers (notify a person, wait for the answer).
