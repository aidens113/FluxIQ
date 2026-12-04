# FluxIQ

FluxIQ turns a task you describe in plain words into an automation you can run again and again. The first time, an
AI model works the task out, one step at a time. FluxIQ saves the steps that worked. Every time after that it replays
those steps with no model calls, and repairs them if something changes.

It can automate anything your program can look at and act on: a website, a phone app, a desktop program, a kiosk.

## How it fits together

You connect FluxIQ to the thing you want to automate. Your program, the **client**, shows FluxIQ what is there and
carries out the actions FluxIQ chooses. FluxIQ does the rest.

```text
  your device or program          your client                       FluxIQ
 ┌──────────────────────┐   ┌──────────────────────┐   ┌───────────────────────────────┐
 │                      │──►│ "this is what I see" │──►│ chooses the next action       │
 │  a kiosk, an app ... │   │  (environment nodes) │   │ learns the task once          │
 │                      │◄──│ does the action      │◄──│ replays it from then on       │
 └──────────────────────┘   └──────────────────────┘   └───────────────────────────────┘
```

| Word | What it means |
| --- | --- |
| **Environment** | The place a task happens. You describe it once, in code. |
| **Environment node** | One thing in that place: a button, a row, a field. |
| **Client** | Your program beside the device. It reports the nodes and does the actions. |
| **FluxNode** | A task you declare in code: what you want, and where to run it. |
| **Flow** | The steps FluxIQ learned for a FluxNode. |
| **Run** | One go at a FluxNode. The first one explores. Later ones replay the Flow. |

FluxNodes are the only way to have FluxIQ do work. The same code runs against a server on your computer, a hosted one
or your own.

## Quick start

You will automate a small ticket kiosk. The kiosk is pretend and lives in memory, so you need no device and nobody
else's client. Put every file in one folder called `kiosk`.

### 1. Install

You need Node 22 or newer, and pnpm. The packages are not on npm yet, so build them from this repository, then add
them to a project of your own:

```bash
git clone https://github.com/aidens113/FluxIQ.git
cd FluxIQ && pnpm install && pnpm build

mkdir ../kiosk && cd ../kiosk && pnpm init
pnpm add ../FluxIQ/packages/fluxiq ../FluxIQ/packages/sdk
pnpm add ../FluxIQ/packages/contracts ../FluxIQ/packages/client-gateway-websocket
```

### 2. Describe the environment

This says what the things on the kiosk are like and what can be done to them. Start with `id` and `runtime`. You
choose both names, and nothing else has to exist for them to work.

```js
// kiosk.mjs
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  // The environment's id. Its actions are named after it: kiosk.press, kiosk.pay.
  id: "kiosk",
  // The name a FluxNode uses to say "run me here" (step 6). You choose it.
  runtime: "kiosk",
  // What people see it called.
  title: "Ticket kiosk",

  // What your client reports about each environment node (each thing on the screen).
  // `weight`: how much this counts when FluxIQ looks for the same node again later.
  // `showToModel`: the model may read it. Leave it out and the model never sees it.
  attributes: {
    role: { weight: 10, showToModel: true },
    label: { weight: 60, showToModel: true },
    slot: { weight: 30 }
  },

  // The attributes that identify a node. FluxIQ makes each node's id from them.
  identity: { idFrom: ["role", "slot"] },

  // What your client can do. `target` is the node to do it to.
  actions: {
    press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) },
    // `lasting: "money"` says this one spends money, so a FluxNode needs permission to use it.
    pay: { description: "Pay with the card on file.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },

  // What to tell the model about this place.
  guidance: { instructions: "You are using a ticket kiosk. Each line is one thing on its screen. Press a ticket to choose it." }
});
```

### 3. Write the client

The client does two things. It says what the kiosk shows, and it does the action FluxIQ asks for.

```js
// kiosk-client.mjs
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import kiosk from "./kiosk.mjs";

// A pretend kiosk, held in memory. Yours is a real device or program.
// `ref` is your own name for a node. FluxIQ hands it back to you and never shows it to the model.
const screens = new Map([
  ["menu", [
    { ref: "day", attributes: { role: "button", label: "Day pass, 12.50", slot: "1" }, actions: ["press"] },
    { ref: "week", attributes: { role: "button", label: "Week pass, 40.00", slot: "2" }, actions: ["press"] }
  ]],
  ["day-checkout", [{ ref: "pay", attributes: { role: "button", label: "Pay 12.50", slot: "3" }, actions: ["pay"] }]],
  ["week-checkout", [{ ref: "pay", attributes: { role: "button", label: "Pay 40.00", slot: "3" }, actions: ["pay"] }]],
  ["printed", [{ ref: "back", attributes: { role: "button", label: "Ticket printed. Back to menu", slot: "4" }, actions: ["press"] }]]
]);
// Which screen each node leads to.
const leadsTo = new Map([["day", "day-checkout"], ["week", "week-checkout"], ["pay", "printed"], ["back", "menu"]]);
let screen = "menu";

const client = createEnvironmentClient(kiosk, {
  // Where the engine listens for clients.
  connection: { url: "ws://127.0.0.1:4777/client" },
  // This kiosk's own id. Keep it the same, and a person approves this client only once.
  clientId: "kiosk-1",

  // FluxIQ asks: what does the kiosk show now? `settled: true` means it has stopped changing.
  capture: () => ({ settled: true, nodes: screens.get(screen) ?? [] }),

  // FluxIQ says: do this action. `refs.target` is the `ref` of the node it chose.
  perform: (action, refs) => {
    console.log(`${action} ${refs.target}`);
    screen = leadsTo.get(refs.target ?? "") ?? screen;
    return {};
  },

  // The first time, a person approves this client (step 4).
  onPairing: (code) => console.log(`Waiting for approval. Code: ${code}`)
});

await client.start();
```

### 4. Set up once, in the panel

The panel is where a person adds a model key and approves a client. Start it from the `FluxIQ` folder, on the data
folder the engine will use. Give the full path to your `kiosk.mjs`:

```bash
FLUXIQ_ROOT=~/.fluxiq/data FLUXIQ_HOST_MODULE=/path/to/kiosk/kiosk.mjs pnpm dev
```

In a second terminal, in the `kiosk` folder, start your client. Leave it running for the rest of the quick start:

```bash
node kiosk-client.mjs
```

Open `http://127.0.0.1:3000` and sign in ([how](docs/fluxnodes/guides/keys-and-access.md#where-you-are-connecting)).
Then:

1. **Settings > AI keys**: add a model key (Anthropic Claude or DeepSeek). Never put a key in your program.
2. **Security > Devices and apps**: approve the kiosk, when its code matches the one your client printed.

Stop the panel with Ctrl+C. Only one program can use a data folder at a time, and the engine is next.

### 5. Start the engine

In the `kiosk` folder. `FLUXIQ_HOST_MODULE` is the file from step 2:

```bash
FLUXIQ_HOST_MODULE=./kiosk.mjs npx fluxiq dev
```

Your client connects to it by itself, within half a minute. (In PowerShell, set the variable first:
`$env:FLUXIQ_HOST_MODULE = "./kiosk.mjs"; npx fluxiq dev`.)

### 6. Declare the task

A FluxNode says what you want. Its `runtime` comes straight from your environment.

```js
// buy-day-pass.mjs
import { defineFluxNode, z } from "@fluxiq/sdk";
import kiosk from "./kiosk.mjs";

export default defineFluxNode({
  // The task's name. FluxIQ files what it learns under it.
  name: "kiosk.buy-day-pass",
  // Where to run: the environment from step 2, by the `runtime` name you gave it there.
  runtime: kiosk.runtime,
  // What you want, in your own words.
  goal: "Buy one Day pass, then go back to the menu.",
  // Where the kiosk stands when a run begins, in the kiosk's own terms.
  start: "menu",
  // The lasting acts this task may take. It may spend money, and nothing else.
  scope: { acts: ["money"] },
  // This task returns no data of its own. FluxIQ still lists what it did, as `acts`.
  outputs: z.any(),
  // Your own test of the result: true, or the reason it is wrong.
  check: ({ outputs }) => outputs.acts?.length === 1 || "there should be exactly one payment"
});
```

### 7. Run it

```js
// run.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyDayPass from "./buy-day-pass.mjs";

const fluxiq = await FluxIQ.connect(); // the engine from step 5
const run = await fluxiq.run(buyDayPass, {});
console.log(run.status, run.path, run.cost.calls);
```

```bash
node run.mjs
```

The first run explores. It prints `achieved explored` and how many model calls it made. Your client prints each action
as it does it. All the model saw of the kiosk was lines like this one:

```text
[n7hd2] role="button" label="Day pass, 12.50" · press
```

That is the node's id, the attributes you marked `showToModel`, and its actions. It never saw `ref` or `slot`.

### 8. Run it again

```bash
node run.mjs
```

It prints `achieved replayed 0`. The kiosk sold another ticket, and no model was called.

These files are also in [docs/fluxnodes/quick-start](docs/fluxnodes/quick-start). A test in this repository runs them.

## Replay and the offline engine

This is what FluxIQ is for: a task costs model calls once, while it is learned, and nothing after that.

1. **Explore.** A model works the task out live, as in step 7. FluxIQ saves the steps that worked as a Flow. It also
   keeps a recording: what the model saw, and what happened at each step.
2. **Test offline.** FluxIQ plays the Flow against every recording it has. Each step gets exactly what the real run
   got. Nothing happens on your device, and the engine calls no model. If a step fails, the model fixes the Flow and
   FluxIQ plays it again.
3. **Replay.** Later runs follow the saved Flow, as in step 8. Each step finds its node again by its attributes, so a
   button that moved is still found.
4. **Repair.** If something changed and a step breaks, the run repairs the Flow and carries on. The repair's recording
   joins the others, so the next fix is tested against it too.

The quick start's own counts, from the test that runs it with a scripted model in place of a real one:

| Stage | Model calls | What happened on the kiosk |
| --- | --- | --- |
| First run, exploring | 5 | Pressed Day pass, paid, pressed Back |
| Offline test of the Flow | 0 | Nothing |
| Second run, replayed | 0 | Pressed Day pass, paid, pressed Back |

A real model may take more or fewer calls to explore. A replay takes none.

Recordings and the offline engine are on by default. A person can turn either off in the panel, and a FluxNode can in
its `options`. More: [replay and offline building](docs/fluxnodes/guides/replay-and-offline-building.md).

## Results

A run ends in one of five ways. `run.status` says which:

| Status | What it means |
| --- | --- |
| `achieved` | It did the task, and the result passed your type, your check and the judge, as you set them. |
| `budget_out` | It spent its budget first. You get what it has, and `run.resumeHandle` to carry on. |
| `waiting_for_person` | Only a person can go on, for example to sign in or to add a model key. Carry on with `run.resumeHandle`. |
| `stopped` | You or a person stopped it. |
| `failed` | It could not be carried out. `run.endingCode` and `run.endingCause` say why. This is rare. |

Every result also has `run.path` (`explored`, `replayed` or `repaired`) and `run.cost` (`{ calls, tokens, usd }`). An
achieved run has `run.outputs`.

**What comes back.** Outputs are only ever what FluxIQ really did or read, never a model's own words. A task with
lasting acts lists them in `outputs.acts`. A FluxNode may also declare typed `inputs` and `outputs` with zod, and a
`{placeholder}` in its goal names an input ([spec](docs/fluxnodes/reference/spec.md)). One limit today: data an action
returns reaches the model, but an environment made with `defineEnvironment` cannot yet hand it back as the run's
`outputs` ([details](docs/fluxnodes/guides/defining-an-environment.md#what-a-run-can-return-today)).

## Permissions

`scope.acts` lists the lasting acts a task may take: `change`, `send`, `money` and `delete`. You grant them in code,
before the run starts. Reading is always allowed, so `acts: []` means read only. An act you did not grant is refused,
and the run looks for another way. Nothing stops to ask in the middle of a run. See
[safety](docs/fluxnodes/guides/safety.md).

The scope is part of what the task is. Grant more, and you have a new task with a Flow of its own.

## Checks

A check is your own test of the result. It runs in your program. Return `true` to accept the result, or a reason to
send the run back to try again. With no check, a model judges the result instead. See
[judging results](docs/fluxnodes/guides/judging-results.md).

## Connecting to a server

`FluxIQ.connect` reaches any server the same way: an address and a credential. With neither, it is the engine on your
own computer, as in step 7.

```js
// connect.mjs
import { FluxIQ } from "@fluxiq/sdk";

// Your own computer: no address, no credential.
const local = await FluxIQ.connect();

// The hosted service, with an API key you made in its panel.
const hosted = await FluxIQ.connect({ url: "https://getfluxiq.com", credential: { kind: "api-key", key: process.env["FLUXIQ_KEY"] ?? "" } });

// A self-hosted or cloud server, with the token of a client a person approved.
const own = await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { kind: "paired-client", token: process.env["FLUXIQ_TOKEN"] ?? "" } });

console.log(local.url, hosted.url, own.url);
```

An address is `https://`, or `http://` on your own computer. The private half of a key is never sent.
`@fluxiq/sdk/client` is the same SDK for programs that run outside Node. More:
[connecting to servers](docs/fluxnodes/examples/connecting-to-servers.md) and
[keys and access](docs/fluxnodes/guides/keys-and-access.md).

## Learning ahead, and pinning

Learn a task before you ship it, so its first real run already replays. Pin its Flow, and every run follows exactly
that version.

```js
// learn.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyDayPass from "./buy-day-pass.mjs";

const fluxiq = await FluxIQ.connect();

// One run per set of inputs. This task takes none.
const runs = await fluxiq.learn(buyDayPass, [{}]);
for (const run of runs) console.log(run.status, run.path);

// From now on, every run replays this version.
const pinned = await fluxiq.exportFlow(buyDayPass.name, { pin: true });
console.log(pinned.flowVersion);
```

A pinned task still works on to its result if the environment changes. A change to its Flow then waits for you as a
proposal. See [pinning a Flow](docs/fluxnodes/guides/pinning.md).

## Testing with no device and no model

`createTestEnvironmentClient` stands in for your client. Give it recorded screens and what moves between them.

```js
// check-kiosk.mjs
import assert from "node:assert/strict";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import kiosk from "./kiosk.mjs";

// Two recorded screens, and what moves the kiosk from one to the other.
const day = { ref: "day", attributes: { role: "button", label: "Day pass, 12.50", slot: "1" }, actions: ["press"] };
const pay = { ref: "pay", attributes: { role: "button", label: "Pay 12.50", slot: "3" }, actions: ["pay"] };
const client = createTestEnvironmentClient(kiosk, {
  screens: { menu: { settled: true, nodes: [day] }, checkout: { settled: true, nodes: [pay] } },
  on: [{ action: "press", target: "day", from: "menu", to: "checkout" }]
});

// Hand it the message the engine would send, and see what it did.
await client.attach({ send: async () => {} });
await client.receive({ type: "server.execute_action", payload: { commandId: "1", actionType: "kiosk.press", lasting: false, parameters: { target: "day" } } });
assert.equal(client.screen(), "checkout");
console.log("The kiosk environment works.");
```

It refuses what the real one would: an action you did not declare, a node that is not on the screen, or parameters
that do not fit.

## Where to go next

- [Defining an environment](docs/fluxnodes/guides/defining-an-environment.md): every field, and a longer example.
- [FluxNodes](docs/fluxnodes/README.md): every guide, example and reference.
- [All documentation](docs/README.md).

## Repository shape

```text
packages/
  sdk/                        Declare and run FluxNodes, against any server; the fluxiq command
  fluxiq/                     The engine: runs, the offline engine, environments, `fluxiq dev`
  contracts/                  The shared types, and defineEnvironment
  client-gateway-websocket/   createEnvironmentClient and createTestEnvironmentClient
  ui-components/              The chat a client can mount: a wrapper over FluxNode runs
apps/
  web/                        The panel: model keys, settings, projects and the chat
docs/
  fluxnodes/                  Start here
  architecture/               How it is built
```

## Development

```bash
pnpm install
pnpm check
pnpm test
pnpm build
```

Changes to what is published also run `pnpm package:validate`. Package ownership and the release gate are in
[package boundaries](docs/architecture/package-boundaries.md).

## License

FluxIQ is source-available under a fair-code model. Personal, non-commercial and internal business use is
available under the [FluxIQ license](LICENSE.md). Customer-facing automation, hosted or managed services,
embedding, OEM distribution, resale and white-labeling require a separate written agreement.

See the [licensing guide](docs/legal/licensing.md) for examples, or contact
[license@getfluxiq.com](mailto:license@getfluxiq.com) about commercial terms.
