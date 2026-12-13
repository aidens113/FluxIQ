# FluxIQ

FluxIQ turns a task you describe in plain words into an automation you can run again and again. The first time, an
AI model works the task out, one step at a time. FluxIQ saves the steps that worked. Every time after that it replays
those steps with no model calls, and repairs them if something changes.

It can automate anything your program can look at and act on: a website, a phone app, a desktop program, a machine with an API.

## How it fits together

You connect FluxIQ to the thing you want to automate with a small program of your own, the **client**. The client
shows FluxIQ what is there and carries out the actions FluxIQ chooses. FluxIQ does the rest.

```text
       what you automate              your client                       FluxIQ
 ┌──────────────────────────┐   ┌──────────────────────┐   ┌───────────────────────────────┐
 │                          │──►│ "this is what I see" │──►│ chooses the next action       │
 │  a website, an app, ...  │   │  (environment nodes) │   │ learns the task once          │
 │                          │◄──│ does the action      │◄──│ replays it from then on       │
 └──────────────────────────┘   └──────────────────────┘   └───────────────────────────────┘
```

| Word | What it means |
| --- | --- |
| **Environment** | The place a task happens. You describe it once, in code. |
| **Environment node** | One thing in that place: a button, a row, a field. |
| **Client** | Your program. It reports the nodes and does the actions. |
| **FluxNode** | A task you declare in code: what you want, and where to run it. |
| **Flow** | The steps FluxIQ learned for a FluxNode. |
| **Run** | One go at a FluxNode. The first one explores. Later ones replay the Flow. |

FluxNodes are the only way to have FluxIQ do work. The same code runs embedded inside your own Node process
(`FluxIQ.local()`), against a server on your computer (`fluxiq dev`), a hosted one, or your own.

## Quick start

You will automate a very small online shop. It has a home page with two products, a page for each product with a Buy
button, and an "order placed" page with a link back. The shop is pretend and lives in memory, so you need no real
website, no real money and nobody else's client. The same steps fit any program: a real client reads a real page, app
or device instead.

There are two ways to run it:

- **One file, embedded (`FluxIQ.local()`):** Fastest for scripts, tests, and smaller projects. Everything runs in one
  Node process with no panel, no separate daemon, and no WebSocket pairing.
- **Multi-process (`fluxiq dev` and the panel):** Best when clients live in separate processes or on other machines, or
  when a team shares a panel, model keys, and approvals.

### One-file quick start (`FluxIQ.local()`)

Install Node 22 or newer and pnpm (`npm install -g pnpm`). The packages are not on npm yet, so build them from this
repository, then add `@fluxiq/sdk` and `fluxiq` to a project of your own (`FluxIQ.local()` from `@fluxiq/sdk` loads the
embedded engine from `fluxiq`; you can also import the same names directly from `fluxiq/local`):

```bash
git clone https://github.com/aidens113/FluxIQ.git
cd FluxIQ && pnpm install && pnpm build

mkdir ../shop-local && cd ../shop-local && pnpm init
pnpm add ../FluxIQ/packages/fluxiq ../FluxIQ/packages/sdk
```

Put the environment, the pretend shop, the FluxNode, and the run in one file:

```js
// shop-local.mjs
import { FluxIQ, defineEnvironment, defineFluxNode, environmentNodeId, z } from "@fluxiq/sdk";

// 1. Describe the environment: what each link or button looks like, and what can be done to it.
const shop = defineEnvironment({
  id: "shop",       // The environment's id. Its actions are named shop.click and shop.buy.
  runtime: "shop",  // The name a FluxNode uses to say "run me here". You choose it.
  title: "Small shop",
  // Each attribute gets a matching weight. `showToModel` defaults to true; set false to hide it from the model.
  attributes: {
    type: { weight: 10 },
    text: { weight: 60 },
    name: { weight: 30, showToModel: false }
  },
  // FluxIQ generates each node's id from these attributes.
  identity: { idFrom: ["type", "name"] },
  actions: {
    click: { description: "Click a link.", params: z.object({ target: environmentNodeId() }) },
    // `lasting: "money"` marks an act that spends money, so a FluxNode must grant it in `scope.acts`.
    buy: { description: "Click a Buy button. It pays with the saved card.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },
  guidance: { instructions: "You are using a small online shop. Each line is one link or button on the page. Click a product to open its page." }
});

// 2. A pretend shop in memory. `ref` is your own handle for a node; FluxIQ never shows it to the model.
const pages = new Map([
  ["home", [
    { ref: "mug-link", attributes: { type: "link", text: "Coffee mug, 12.50", name: "mug" }, actions: ["click"] },
    { ref: "notebook-link", attributes: { type: "link", text: "Notebook, 4.00", name: "notebook" }, actions: ["click"] }
  ]],
  ["mug", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 12.50", name: "buy" }, actions: ["buy"] }]],
  ["notebook", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 4.00", name: "buy" }, actions: ["buy"] }]],
  ["order-placed", [{ ref: "home-link", attributes: { type: "link", text: "Order placed. Back to the shop", name: "home" }, actions: ["click"] }]]
]);
const leadsTo = new Map([["mug-link", "mug"], ["notebook-link", "notebook"], ["buy-button", "order-placed"], ["home-link", "home"]]);
let page = "home";

// What the page currently shows (`settled: true` means it has finished changing) and how to perform an action.
const capture = () => ({ settled: true, nodes: pages.get(page) ?? [] });
const perform = (action, refs) => {
  console.log(`${action} ${refs.target}`);
  page = leadsTo.get(refs.target ?? "") ?? page;
  return {};
};

// 3. Declare the task as a FluxNode.
const buyMug = defineFluxNode({
  name: "shop.buy-mug",
  runtime: shop.runtime,
  goal: "Buy one Coffee mug, then go back to the shop's home page.",
  start: "home",
  scope: { acts: ["money"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs.acts?.length === 1 || "there should be exactly one purchase"
});

// 4. Start FluxIQ embedded in this process: no panel, no daemon, no WebSocket pairing.
const apiKey = process.env.ANTHROPIC_API_KEY;
const fluxiq = await FluxIQ.local({
  dataDir: "./.fluxiq",
  model: apiKey ? { provider: "anthropic", apiKey } : undefined,
  environments: [{ environment: shop, capture, perform }]
});

try {
  const first = await fluxiq.run(buyMug, {});
  console.log("first:", first.status, first.path, first.cost.calls);

  const second = await fluxiq.run(buyMug, {});
  console.log("second:", second.status, second.path, second.cost.calls);
} finally {
  await fluxiq.close();
}
```

Run it once with a model key (Anthropic Claude or DeepSeek):

```bash
ANTHROPIC_API_KEY=sk-ant-... node shop-local.mjs
```

(In PowerShell: `$env:ANTHROPIC_API_KEY = "sk-ant-..."; node shop-local.mjs`.)

The first run explores (`first: achieved explored <calls>`) and saves the learned Flow and recordings to `./.fluxiq`.
The second run immediately replays it with zero model calls (`second: achieved replayed 0`). Run `node shop-local.mjs`
again later with **no** `ANTHROPIC_API_KEY` set and both runs replay straight from `./.fluxiq` with zero model calls.

**Options for `FluxIQ.local(...)`:**

- `dataDir` (optional): local SQLite folder for learned Flows and recordings. Omit it to use a temporary directory that
  `close()` deletes automatically (useful in tests).
- `model` (optional): `{ provider: "anthropic" | "deepseek", apiKey, model? }`. Kept in memory only and never written to
  disk. Omit it for zero-call replays of already-learned Flows.
- `environments`: `[{ environment, capture, perform, clientId?, name?, onRecording? }]`. Runs in-process with no
  WebSocket server or pairing code.
- `settings` (optional): client behaviour settings such as `{ budgetUsd, recordings, offlineEngine }`.

`FluxIQ.local(...)` returns a `LocalFluxIQ`: the same `FluxIQ` handle you get from `FluxIQ.connect()`, plus `dataDir`,
`record(environmentId, event)` for recording live events, `refresh(environmentId)` to push a fresh snapshot, `close()`,
and `await using` support.

**Ready for a server or a team?** Switch that one `FluxIQ.local(...)` call to `FluxIQ.connect({ url, credential })` to
move the exact same environment and FluxNodes onto a local `fluxiq dev` daemon, a self-hosted server, or a hosted cloud
server. See [connecting to servers](docs/fluxnodes/examples/connecting-to-servers.md).

### Multi-process quick start (`fluxiq dev` and the panel)

Use this setup when your client runs in a separate process (or on another machine) or when a team shares a panel for
keys, approvals, and project settings.

You will use three terminals: one for the engine, one for your client and one to run the task. Put every file in one
folder called `shop`.

#### 1. Install

You need Node 22 or newer, and pnpm (`npm install -g pnpm`). The packages are not on npm yet, so build them from this
repository, then add them to a project of your own:

```bash
git clone https://github.com/aidens113/FluxIQ.git
cd FluxIQ && pnpm install && pnpm build

mkdir ../shop && cd ../shop && pnpm init
pnpm add ../FluxIQ/packages/fluxiq ../FluxIQ/packages/sdk
pnpm add ../FluxIQ/packages/contracts ../FluxIQ/packages/client-gateway-websocket
```

#### 2. Describe the environment

This says what the things on a page are like and what can be done to them. Start with `id` and `runtime`. You choose
both names, and nothing else has to exist for them to work.

```js
// shop.mjs
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

export default defineEnvironment({
  // The environment's id. Its actions are named after it: shop.click, shop.buy.
  id: "shop",
  // The name a FluxNode uses to say "run me here" (step 6). You choose it.
  runtime: "shop",
  // What people see it called.
  title: "Small shop",

  // What your client reports about each environment node (each link or button on the page).
  // `weight`: how much this counts when FluxIQ looks for the same node again later.
  // `showToModel`: shown to the model by default. Set `false` so the model never sees it.
  attributes: {
    type: { weight: 10 },
    text: { weight: 60 },
    name: { weight: 30, showToModel: false }
  },

  // The attributes that identify a node. FluxIQ makes each node's id from them.
  identity: { idFrom: ["type", "name"] },

  // What your client can do. `target` is the node to do it to.
  actions: {
    click: { description: "Click a link.", params: z.object({ target: environmentNodeId() }) },
    // `lasting: "money"` says this one spends money, so a FluxNode needs permission to use it.
    buy: { description: "Click a Buy button. It pays with the saved card.", params: z.object({ target: environmentNodeId() }), lasting: "money" }
  },

  // What to tell the model about this place.
  guidance: { instructions: "You are using a small online shop. Each line is one link or button on the page. Click a product to open its page." }
});
```

#### 3. Write the client

The client does two things. It says what the page shows, and it does the action FluxIQ asks for.

```js
// shop-client.mjs
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import shop from "./shop.mjs";

// A pretend website, held in memory. A real client reads a real page, app or device instead.
// `ref` is your own name for a node. FluxIQ hands it back to you and never shows it to the model.
const pages = new Map([
  ["home", [
    { ref: "mug-link", attributes: { type: "link", text: "Coffee mug, 12.50", name: "mug" }, actions: ["click"] },
    { ref: "notebook-link", attributes: { type: "link", text: "Notebook, 4.00", name: "notebook" }, actions: ["click"] }
  ]],
  ["mug", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 12.50", name: "buy" }, actions: ["buy"] }]],
  ["notebook", [{ ref: "buy-button", attributes: { type: "button", text: "Buy for 4.00", name: "buy" }, actions: ["buy"] }]],
  ["order-placed", [{ ref: "home-link", attributes: { type: "link", text: "Order placed. Back to the shop", name: "home" }, actions: ["click"] }]]
]);
// Which page each node leads to.
const leadsTo = new Map([["mug-link", "mug"], ["notebook-link", "notebook"], ["buy-button", "order-placed"], ["home-link", "home"]]);
let page = "home";

const client = createEnvironmentClient(shop, {
  // Where the engine listens for clients.
  connection: { url: "ws://127.0.0.1:4777/client" },
  // This client's own id. Keep it the same, and a person approves this client only once.
  clientId: "shop-1",

  // FluxIQ asks: what is on the page now? `settled: true` means it has stopped changing.
  capture: () => ({ settled: true, nodes: pages.get(page) ?? [] }),

  // FluxIQ says: do this action. `refs.target` is the `ref` of the node it chose.
  perform: (action, refs) => {
    console.log(`${action} ${refs.target}`);
    page = leadsTo.get(refs.target ?? "") ?? page;
    return {};
  },

  // The first time, a person approves this client (step 4).
  onPairing: (code) => console.log(`Waiting for approval. Code: ${code}`)
});

await client.start();
```

#### 4. Set up once, in the panel

The panel is where a person adds a model key and approves a client. In the first terminal, start it from the `FluxIQ`
folder, on the data folder the engine will use. Give the full path to your `shop.mjs`:

```bash
cd ../FluxIQ
FLUXIQ_ROOT=~/.fluxiq/data FLUXIQ_HOST_MODULE=/path/to/shop/shop.mjs pnpm dev
```

(In PowerShell, set the two variables first, then start it:
`$env:FLUXIQ_ROOT = "$HOME/.fluxiq/data"; $env:FLUXIQ_HOST_MODULE = "C:/path/to/shop/shop.mjs"; pnpm dev`.)

In the second terminal, in the `shop` folder, start your client. Leave it running for the rest of the quick start:

```bash
node shop-client.mjs
```

It prints `Waiting for approval` and a code. Open `http://127.0.0.1:3000` and sign in
([how](docs/fluxnodes/guides/keys-and-access.md#where-you-are-connecting)). Then:

1. **Settings > AI keys**: add a model key (Anthropic Claude or DeepSeek). Never put a key in your program.
2. **Security > Devices and apps**: approve the client that is waiting, when its code matches the one your client
   printed.

Stop the panel with Ctrl+C. Only one program can use a data folder at a time, and the engine is next.

#### 5. Start the engine

In the first terminal again, go to the `shop` folder and start the engine. `FLUXIQ_HOST_MODULE` is the file from
step 2:

```bash
cd ../shop
FLUXIQ_HOST_MODULE=./shop.mjs npx fluxiq dev
```

(In PowerShell: `$env:FLUXIQ_HOST_MODULE = "./shop.mjs"; npx fluxiq dev`.)

Leave it running. Your client connects to it by itself, within half a minute.

#### 6. Declare the task

A FluxNode says what you want. Its `runtime` comes straight from your environment.

```js
// buy-mug.mjs
import { defineFluxNode, z } from "@fluxiq/sdk";
import shop from "./shop.mjs";

export default defineFluxNode({
  // The task's name. FluxIQ files what it learns under it.
  name: "shop.buy-mug",
  // Where to run: the environment from step 2, by the `runtime` name you gave it there.
  runtime: shop.runtime,
  // What you want, in your own words.
  goal: "Buy one Coffee mug, then go back to the shop's home page.",
  // Where a run begins, in the environment's own terms. Here it is a page of the shop.
  start: "home",
  // The lasting acts this task may take. It may spend money, and nothing else.
  scope: { acts: ["money"] },
  // This task returns no data of its own. FluxIQ still lists what it did, as `acts`.
  outputs: z.any(),
  // Your own test of the result: true, or the reason it is wrong.
  check: ({ outputs }) => outputs.acts?.length === 1 || "there should be exactly one purchase"
});
```

#### 7. Run it

```js
// run.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyMug from "./buy-mug.mjs";

const fluxiq = await FluxIQ.connect(); // the engine from step 5
const run = await fluxiq.run(buyMug, {});
console.log(run.status, run.path, run.cost.calls);
```

In the third terminal, in the `shop` folder:

```bash
node run.mjs
```

The first run explores. It prints `achieved explored` and how many model calls it made. Your client prints each action
as it does it: `click mug-link`, `buy buy-button`, `click home-link`. All the model saw of the shop was lines like
this one:

```text
[n7hd2] type="link" text="Coffee mug, 12.50" · click
```

That is the node's id, its shown attributes, and its actions. It never saw `ref` or `name` (because `name` sets `showToModel: false`).

#### 8. Run it again

```bash
node run.mjs
```

It prints `achieved replayed 0`. The shop sold another mug, and no model was called.

These files are also in [docs/fluxnodes/quick-start](docs/fluxnodes/quick-start). A test in this repository runs them.

## Replay and the offline engine

This is what FluxIQ is for: a task costs model calls once, while it is learned, and nothing after that.

1. **Explore.** A model works the task out live, as in step 7. FluxIQ saves the steps that worked as a Flow. It also
   keeps a recording: what the model saw, and what happened at each step.
2. **Test offline.** FluxIQ plays the Flow against every recording it has. Each step gets exactly what the real run
   got. Nothing happens in the real environment, and the engine calls no model. If a step fails, the model fixes the
   Flow and FluxIQ plays it again.
3. **Replay.** Later runs follow the saved Flow, as in step 8. Each step finds its node again by its attributes, so a
   button that moved is still found.
4. **Repair.** If something changed and a step breaks, the run repairs the Flow and carries on. The repair's recording
   joins the others, so the next fix is tested against it too.

The quick start's own counts, from the test that runs it with a scripted model in place of a real one:

| Stage | Model calls | What happened in the shop |
| --- | --- | --- |
| First run, exploring | 5 | Opened the Coffee mug, bought it, went back |
| Offline test of the Flow | 0 | Nothing |
| Second run, replayed | 0 | Opened the Coffee mug, bought it, went back |

A real model may take more or fewer calls to explore. A replay takes none.

Recordings and the offline engine are on by default. A person can turn either off in the panel, and a FluxNode can in
its `options`. More: [replay and offline building](docs/fluxnodes/guides/replay-and-offline-building.md).

## Results

A run ends in one of five ways. `run.status` says which:

| Status | What it means |
| --- | --- |
| `achieved` | It did the task, and the result was accepted, by your check or by a model ([Checks](#checks), below). |
| `budget_out` | It spent its budget first. You get what it has, and `run.resumeHandle` to carry on. |
| `waiting_for_person` | Only a person can go on, for example to sign in or to add a model key. You get `run.resumeHandle` to carry on. |
| `stopped` | You or a person stopped it. |
| `failed` | It could not be carried out. `run.endingCode` and `run.endingCause` say why. This is rare. |

Every result also has `run.path` (`explored`, `replayed` or `repaired`) and `run.cost` (`{ calls, tokens, usd }`). An
achieved run has `run.outputs`. To carry on a run that gave you a `resumeHandle`, see
[how runs end, and carrying on](docs/fluxnodes/guides/runs-and-people.md#how-runs-end-and-carrying-on).

**What comes back.** Outputs are only ever what FluxIQ really did or read, never a model's own words. A task with
lasting acts lists them in `outputs.acts`, as the quick start's does.

A FluxNode may also declare `inputs` and `outputs` types, written with zod (the `z` the quick start imports). A
`{placeholder}` in its goal is filled from the input of that name. See the [spec](docs/fluxnodes/reference/spec.md).

One limit today: data an action returns reaches the model, but an environment made with `defineEnvironment` cannot yet
hand it back as the run's `outputs`
([details](docs/fluxnodes/guides/defining-an-environment.md#what-a-run-can-return-today)).

## Permissions

A lasting act is one that changes something that stays changed. There are four kinds: `change`, `send`, `money` and
`delete`. `scope.acts` lists the kinds a task may take. You grant them in code, before the run starts. Reading is
always allowed, so `acts: []` means read only. An act you did not grant is refused, and the run looks for another way.
Nothing stops to ask in the middle of a run. See [safety](docs/fluxnodes/guides/safety.md).

The scope is part of what the task is. Grant more, and you have a new task with a Flow of its own.

## Checks

A check is your own test of the result, like the `check` in step 6. It runs in your program. Return `true` to accept
the result, or a reason to send the run back to try again. With no check, a model judges the result instead. See
[judging results](docs/fluxnodes/guides/judging-results.md).

## Settings

Every FluxIQ setting is declared in one registry and resolves through seven layers, lowest first: Core's default, the
server's `fluxiq.settings.json` file, the panel's workspace, the panel's project, the client
(`FluxIQ.connect({ settings })` or `FluxIQ.local({ settings })`), the FluxNode (`defineFluxNode({ options, overrides })`), and the single run
(`fluxiq.run(..., { overrides })`). Overrides change behaviour, never permissions: access settings can only be set by
Core's default, the server file, or the panel, never by a client, FluxNode or run.

Self-hosters set global values in a JSON file passed explicitly with `--settings` or `FLUXIQ_SETTINGS_FILE` (FluxIQ
never searches directories for a settings file, and changes apply on restart):

```json
{
  "$schema": "https://getfluxiq.com/schemas/fluxiq.settings.json",
  "version": 1,
  "settings": {
    "budgetUsd": 1,
    "judge": "always",
    "deadlines": { "llmCallMs": 30000 },
    "permissions": { "askAtStart": "always" },
    "server": { "publicOrigin": "https://fluxiq.example.org", "signup": "off" }
  }
}
```

```bash
npx fluxiq dev --settings ./fluxiq.settings.json
```

Every completed run records its effective values and which layer set each one on `run.settings` (and in
`npx fluxiq inspect <runId>` or `npx fluxiq runs --settings`). See the [settings guide](docs/fluxnodes/guides/settings.md)
for all layers, access rules and schema details.

## Connecting to a server

For scripts, tests, and smaller single-process projects, start with [`FluxIQ.local()`](#one-file-quick-start-fluxiqlocal)
— no daemon, panel, or WebSocket pairing is needed. When you are ready for multiple processes, a separate panel, or a
team server, swap that one `FluxIQ.local(...)` call for `FluxIQ.connect(...)` below; your environment and FluxNodes stay
the same.

`FluxIQ.connect` reaches any server the same way: an address and a credential. With neither, it is the engine on your
own computer, as in step 7. This file shows the three forms side by side. Keep the one you use: the hosted and
self-hosted ones need a real address and a real credential.

```js
// connect.mjs
import { FluxIQ } from "@fluxiq/sdk";

// Your own computer: no address, no credential.
const local = await FluxIQ.connect();

// The hosted service, with an API key you made in its panel.
const hosted = await FluxIQ.connect({ url: "https://getfluxiq.com", credential: { type: "api-key", key: process.env["FLUXIQ_KEY"] ?? "" } });

// A self-hosted or cloud server, with the token of a client a person approved.
const own = await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { type: "paired-client", token: process.env["FLUXIQ_TOKEN"] ?? "" } });

console.log(local.url, hosted.url, own.url);
```

An address is `https://`, or `http://` on your own computer. `@fluxiq/sdk/client` is the same SDK for programs that
run outside Node. More: [connecting to servers](docs/fluxnodes/examples/connecting-to-servers.md) and
[keys and access](docs/fluxnodes/guides/keys-and-access.md).

## Learning ahead, and pinning

Learn a task before you ship it, so its first real run already replays. Pin its Flow, and every run follows exactly
that version.

```js
// learn.mjs
import { FluxIQ } from "@fluxiq/sdk";
import buyMug from "./buy-mug.mjs";

const fluxiq = await FluxIQ.connect();

// One run per set of inputs. This task takes none.
const runs = await fluxiq.learn(buyMug, [{}]);
for (const run of runs) console.log(run.status, run.path);

// From now on, every run replays this version.
const pinned = await fluxiq.exportFlow(buyMug.name, { pin: true });
console.log(pinned.flowVersion);
```

A pinned task still works on to its result if the environment changes. A change to its Flow then waits for you as a
proposal. See [pinning a Flow](docs/fluxnodes/guides/pinning.md).

## Testing with no device and no model

`createTestEnvironmentClient` stands in for your client. Give it what your environment shows at each point, and which
action moves it from one to the next. It calls each of those a screen.

```js
// check-shop.mjs
import assert from "node:assert/strict";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import shop from "./shop.mjs";

// Two recorded pages, and what moves the shop from one to the other.
const mugLink = { ref: "mug-link", attributes: { type: "link", text: "Coffee mug, 12.50", name: "mug" }, actions: ["click"] };
const buyButton = { ref: "buy-button", attributes: { type: "button", text: "Buy for 12.50", name: "buy" }, actions: ["buy"] };
const client = createTestEnvironmentClient(shop, {
  // `screens` is the option's name whatever the environment is. Here each one is a page.
  screens: { home: { settled: true, nodes: [mugLink] }, mug: { settled: true, nodes: [buyButton] } },
  on: [{ action: "click", target: "mug-link", from: "home", to: "mug" }]
});

// Hand it the message the engine would send, and see what it did.
await client.attach({ send: async () => {} });
await client.receive({ type: "server.execute_action", payload: { commandId: "1", actionType: "shop.click", lasting: false, parameters: { target: "mug-link" } } });
assert.equal(client.screen(), "mug");
console.log("The shop environment works.");
```

```bash
node check-shop.mjs
```

It prints `The shop environment works.` It needs no engine, no client and no model key.

The test client refuses what the real one would: an action you did not declare, a node that is not there, or
parameters that do not fit.

## Where to go next

- [Defining an environment](docs/fluxnodes/guides/defining-an-environment.md): every field, and a longer example.
- [Settings](docs/fluxnodes/guides/settings.md): the seven layers, `fluxiq.settings.json`, run provenance and access rules.
- [FluxNodes](docs/fluxnodes/README.md): every guide, example and reference.
- [All documentation](docs/README.md).

## Repository shape

```text
packages/
  sdk/                        Declare and run FluxNodes (embedded via FluxIQ.local() or against any server); the fluxiq command
  fluxiq/                     The engine: runs, the offline engine, environments, fluxiq/local, `fluxiq dev`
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
