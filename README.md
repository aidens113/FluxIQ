# FluxIQ

FluxIQ turns a task you describe in code into a saved, repeatable automation. You declare the task as a
**FluxNode**: what you want, where to start, and what the answer looks like. The first run works the task out
with a model and saves what worked as a **Flow**; every later run replays that Flow with no model calls at all.

FluxNodes are the only way into FluxIQ. Every client wraps them:

- **`@fluxiq/sdk`** connects to any FluxIQ server: the local engine on your computer, the hosted service, a
  self-hosted server or a cloud server. `@fluxiq/sdk/client` is the browser-safe entry; `@fluxiq/sdk` adds the
  Node conveniences (the key chain, profiles, signing keys and the `fluxiq` command).
- **An environment** is where the work happens: a website, a phone app, a desktop, a kiosk, anything. It plugs in
  through `defineEnvironment`. FluxIQ ships no environment of its own; the web one lives in the
  [FluxIQ web extension](https://github.com/aidens113/FluxIQWebExtension) repository.
- **The chat** (`@fluxiq/ui-components`) is a wrapper over FluxNode runs that every client mounts.
- **The panel** owns configuration: model keys, settings and projects. Clients show what is happening.

## Quick start

### 1. Install

You need Node 22 or newer.

```bash
pnpm add @fluxiq/sdk
pnpm add -D fluxiq
```

### 2. Start an engine, or point at one

To run everything on your computer, create your owner key and start the local engine:

```bash
npx fluxiq init     # makes ~/.fluxiq and an owner key; writes nothing into your project
npx fluxiq dev      # starts the local engine on http://127.0.0.1:3000
```

`fluxiq dev` serves the environment named by `FLUXIQ_HOST_MODULE` and listens for that environment's client on
port 4777 (`--port` and `--gateway-port` change the two ports, `--data-dir` where it keeps its data).

To use a hosted, self-hosted or cloud server instead, skip `fluxiq dev` and pass its address and a credential
to `FluxIQ.connect` (see [connecting to a server](#connecting-to-a-server)).

### 3. Add a model key in the panel

The first run of a task explores, and exploring calls a model. Add a model key (Anthropic Claude or DeepSeek)
in the panel under **Settings > AI keys**. Never put a key in your program. For the local engine, the
[FluxNodes guide](docs/fluxnodes/README.md) explains which data directory the key goes into. For how to get a
FluxIQ credential (an API key, a paired client or a panel session) for a local, self-hosted or hosted server, and
what each may do, see [keys and access](docs/fluxnodes/guides/keys-and-access.md).

With no key, a run that needs a model does not fail: it waits with `waitingReason: "setup"` and carries on once
the key is added. A run that only replays needs no key.

### 4. Write a FluxNode and run it

This FluxNode uses the web environment, so it needs the FluxIQ web extension connected to the same server. Any
other environment works the same way; only `runtime`, `start` and `scope` change.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const cheapestListings = defineFluxNode({
  name: "market.cheapest-listings",
  runtime: "web",
  goal: "Find the {count} cheapest listings for {query}.",
  start: "https://market.example/",
  inputs: z.object({ query: z.string(), count: z.number().int().max(10) }),
  outputs: z.object({ listings: z.array(z.object({ title: z.string(), price: z.number() })) }),
  scope: { sites: ["market.example"], acts: [] }
});

const fluxiq = await FluxIQ.connect(); // no address: the local engine
const run = await fluxiq.run(cheapestListings, { query: "lens hood", count: 3 });

console.log(run.status); // "achieved", "budget_out", "stopped" or "waiting_for_person"
console.log(run.path); // "explored", "repaired" or "replayed"
console.log(run.cost); // { calls, tokens, usd }
if (run.status === "achieved") console.log(run.outputs.listings); // typed by `outputs`
```

### 5. Read the result

- `status` says how the run ended. `achieved` means the outputs passed their type, then your check, then the
  judge as configured.
  `budget_out` and `waiting_for_person` come back with a `resumeHandle` for `fluxiq.resume`. A `stopped` run
  was stopped by your program or a person.
- `path` says how it got there: `explored` on the first run, `replayed` once a Flow is saved, `repaired` when a
  saved Flow broke and the run fixed it.
- `cost` is what the run spent: model calls, tokens and billed dollars.
- `outputs` holds the answer. Narrow on `status === "achieved"` and it is typed by your zod `outputs`.

The first run prints `explored` and a cost above zero. Run it again: it prints `replayed` and `calls: 0`.

## Replay and the offline engine

This is FluxIQ's core feature. A task costs model calls once, while it is learned, and then costs nothing.

1. **Explore.** The first run has no Flow, so a model works the task out live, step by step. FluxIQ saves the
   steps that worked as a Flow and records what the model saw and what happened at each step.
2. **Test offline.** The build plays the Flow back against every recording of how it was learned. Each step
   gets exactly the inputs the real run got. The engine takes no live actions and makes no model calls of its
   own. When something fails, the model fixes the Flow and the engine runs again.
3. **Replay.** Every later run replays the saved Flow with zero model calls.
4. **Repair.** If the environment changes and a step breaks, the run repairs the Flow, saves the repair, and
   adds its recording to the Flow's offline tests.

Recordings and the offline engine are on by default. A person can turn either off in the panel, and a FluxNode
can set them in its `options` (`recordings`, `offlineEngine`).

**A worked example.** These counts come from tests in which a scripted model stands in for the real one and
every call is counted. A web FluxNode that searches a job site and saves the first job listed:

| Stage | Model calls |
| --- | --- |
| Exploring run | 4 |
| Offline engine, between its start and end | 0 |
| The next run, replayed | 0 |
| The same Flow exported and imported into a fresh engine, then replayed | 0 |

The full story, the settings, the events a client sees and more measured counts are on
[replay and offline building](docs/fluxnodes/guides/replay-and-offline-building.md).

## Examples

Each example is a complete program. They use a made-up Android task-list app (`runtime: "android"`); a FluxNode
for any other environment differs only in `runtime`, `start` and `scope`.

### Inputs, outputs and a check

`inputs` and `outputs` are zod schemas. Each `{placeholder}` in the goal names an input. `check` runs in your
program when the engine asks: return `true` to pass, or a reason to send the run back to try again.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const openTasks = defineFluxNode({
  name: "tasks.open-for-person",
  runtime: "android",
  goal: "List the open tasks assigned to {person}, at most {limit}.",
  start: "com.example.tasks",
  inputs: z.object({ person: z.string(), limit: z.number().int().max(50) }),
  outputs: z.object({ tasks: z.array(z.object({ title: z.string(), due: z.string() })) }),
  scope: { apps: ["com.example.tasks"], acts: [] },
  check: ({ outputs, inputs }) => outputs.tasks.length <= inputs.limit || `more than ${inputs.limit} tasks came back`
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(openTasks, { person: "Sam", limit: 5 });
if (run.status === "achieved") for (const task of run.outputs.tasks) console.log(task.title, task.due);
```

### Permissions: `acts`

`scope.acts` is a standing grant, given before the run starts. It lists the lasting acts the run may take:
`change`, `send`, `money` and `delete`. Reading is always allowed, so `acts: []` means read only. An act outside
the grant is refused and the run looks for another way. Nothing asks for permission in the middle of a run.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const addTask = defineFluxNode({
  name: "tasks.add",
  runtime: "android",
  goal: "Add a task called {title}.",
  start: "com.example.tasks",
  inputs: z.object({ title: z.string() }),
  outputs: z.object({ added: z.boolean() }),
  scope: { apps: ["com.example.tasks"], acts: ["change"] } // may add or edit; may not send or delete
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(addTask, { title: "Water plants" });
console.log(run.status);
```

The scope is part of the task's identity. Granting more makes a new task with its own Flow. See
[safety](docs/fluxnodes/guides/safety.md).

### Connecting to a server

`FluxIQ.connect` reaches every kind of server the same way: a `url` and a `credential`. No `url` means the
local engine. No credential is open mode, which only a local engine accepts. The address must be `https://`, or
`http://` on this computer only.

```ts
import { FluxIQ } from "@fluxiq/sdk";

// The local engine on this computer, in open mode.
const local = await FluxIQ.connect();

// The hosted service, with a FluxIQ key. A signing key is proven by a key exchange and never sent.
const hosted = await FluxIQ.connect({ url: "https://getfluxiq.com", credential: { kind: "api-key", key: process.env.FLUXIQ_KEY! } });

// A self-hosted or cloud server, from a client a person paired in the panel.
const selfHosted = await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { kind: "paired-client", token: process.env.FLUXIQ_PAIRED_TOKEN! } });

// Any server, with this client's own settings sent on every run.
const withSettings = await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { kind: "api-key", key: process.env.FLUXIQ_KEY! }, settings: { recordings: true, offlineEngine: true } });
```

From a page the panel serves, use the browser-safe entry and the panel's own sign-in:

```ts
import { FluxIQ } from "@fluxiq/sdk/client";

const fluxiq = await FluxIQ.connect({ url: location.origin, credential: { kind: "panel-session" } });
```

In Node, `FluxIQ.connect()` with no credential also looks for a key itself: `FLUXIQ_KEY`, `FLUXIQ_KEY_FILE`,
`FLUXIQ_KEY_PROFILE`, then the `[default]` profile in `~/.fluxiq/credentials`. Keep tokens out of a start
address. More: [connecting to servers](docs/fluxnodes/examples/connecting-to-servers.md) and the
[SDK connection reference](docs/fluxnodes/reference/sdk-connect.md).

### Learning and pinning a Flow

`learn` runs a FluxNode over sample inputs before you deploy it, so the first real run replays. Pinning then
fixes the version every run replays.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const openTasks = defineFluxNode({
  name: "tasks.open-for-person",
  runtime: "android",
  goal: "List the open tasks assigned to {person}.",
  start: "com.example.tasks",
  inputs: z.object({ person: z.string() }),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();

// One run per sample. The first explores; the next ones replay or repair.
const outcomes = await fluxiq.learn(openTasks, [{ person: "Sam" }, { person: "Ana" }]);
for (const outcome of outcomes) console.log(outcome.status, outcome.path, outcome.cost.calls);

// Pin the learned Flow: every run now replays exactly this version.
const pinned = await fluxiq.exportFlow(openTasks.name, { pin: true });
console.log(pinned.flowVersion, pinned.stepsDigest);
```

The command line does the same: `npx fluxiq learn ./node.mjs --samples samples.json` and
`npx fluxiq pin tasks.open-for-person`, which writes the Flow to `fluxiq/pinned/` for review. A pinned run still
works on to its result. A change it makes waits as a proposal instead of replacing the pinned Flow. See
[pinning a Flow](docs/fluxnodes/guides/pinning.md).

### Defining an environment

An environment says what its **environment nodes** are (the things on its screen) and what can be done with
them. Each attribute has a matching **weight** and an opt-in **`showToModel`**. Core scores the attributes to
recognise the same node from one view to the next and makes each node's id. The model sees only those ids, the
attributes marked `showToModel`, and each node's actions.

```ts
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export const kiosk = defineEnvironment({
  id: "kiosk",
  title: "Parking kiosk",
  runtime: "kiosk",
  attributes: {
    role: { weight: 10, showToModel: true },
    label: { weight: 60, showToModel: true, modelFormat: "quoted" },
    slot: { weight: 30, compare: "exact" } // counts toward matching; the model never sees it
  },
  identity: { idFrom: ["role", "slot"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: {
    press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) },
    read: { description: "Read a panel's full text.", params: z.object({ target: environmentNodeId() }), returns: "data" },
    pay: { description: "Pay the amount shown.", params: z.object({}), lasting: "money" }
  },
  guidance: { instructions: "You are using a parking kiosk. Each line is one thing on its screen. Press buttons and read panels." }
});
```

The engine loads it from a host module (`FLUXIQ_HOST_MODULE`, a module that default-exports the definition) or
through `registerEnvironment` from the `fluxiq` package. A client beside the device runs
`createEnvironmentClient` from `@fluxiq/client-gateway-websocket`. Read
[defining an environment](docs/fluxnodes/guides/defining-an-environment.md) and the worked
[Android environment](docs/fluxnodes/examples/android-environment.md).

### Testing with no device and no model calls

`createTestEnvironmentClient` stands in for a real client. You give it recorded screens and rules for how actions
move between them, then hand it the messages the server would send.

```ts
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import assert from "node:assert/strict";

const kiosk = defineEnvironment({
  id: "kiosk",
  title: "Parking kiosk",
  runtime: "kiosk",
  attributes: { role: { weight: 10, showToModel: true }, label: { weight: 60, showToModel: true }, slot: { weight: 30 } },
  identity: { idFrom: ["role", "slot"] },
  actions: { press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "You are using a parking kiosk." }
});

const start = { ref: "b1", attributes: { role: "button", label: "Start", slot: "a1" }, actions: ["press"] };
const done = { ref: "p1", attributes: { role: "panel", label: "Ticket printed", slot: "b1" } };

const client = createTestEnvironmentClient(kiosk, {
  screens: { welcome: { settled: true, nodes: [start] }, printed: { settled: true, nodes: [done] } },
  on: [{ action: "press", target: "b1", from: "welcome", to: "printed" }]
});

const sent: Array<{ type: string; payload: unknown }> = [];
await client.attach({ send: async (type, payload) => { sent.push({ type, payload }); } });
await client.receive({ type: "server.execute_action", payload: { commandId: "c1", actionType: "kiosk.press", parameters: { target: "b1" } } });

assert.equal(client.screen(), "printed");
assert.deepEqual(client.performed().map((action) => action.action), ["press"]);
```

The test client refuses what a real one would: an undeclared action, parameters that do not fit, a node that is
not on the screen, and an action the node does not list.

## Repository shape

```text
apps/
  web/                        The panel: configuration, model keys, projects, and the chat
packages/
  sdk/                        @fluxiq/sdk: define and run FluxNodes against any server; the fluxiq command
  fluxiq/                     The engine: FluxNode runs, the offline engine, environments, `fluxiq dev`
  contracts/                  Browser-safe wire types (@fluxiq/contracts/fluxnode, /connection, /environment-nodes)
  client-gateway-websocket/   The transport under the SDK and environment clients: createEnvironmentClient,
                              createTestEnvironmentClient
  ui-components/              The chat: a wrapper over FluxNode runs that every client mounts
docs/
  fluxnodes/                  Developer documentation: start here
  architecture/               How the engine and panel are built
```

The panel's Automation Studio and the client gateway are panel and transport internals: builds and runs go
through FluxNode runs only, over the [FluxNode HTTP API](docs/fluxnodes/reference/http-api.md) that the SDK
wraps. The [documentation index](docs/README.md) lists every page.

## Development

```bash
pnpm install
pnpm check
pnpm test
pnpm build
```

Distribution changes also run `pnpm package:validate`, which checks the packed packages in clean Node and
browser projects. Package ownership and the release gate are in
[package boundaries](docs/architecture/package-boundaries.md).

## License

FluxIQ is source-available under a fair-code model. Personal, non-commercial and internal business use is
available under the [FluxIQ license](LICENSE.md). Customer-facing automation, hosted or managed services,
embedding, OEM distribution, resale and white-labeling require a separate written agreement.

See the [licensing guide](docs/legal/licensing.md) for examples, or contact
[license@getfluxiq.com](mailto:license@getfluxiq.com) about commercial terms.
