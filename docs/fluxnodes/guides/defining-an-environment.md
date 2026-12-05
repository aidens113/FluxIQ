# Defining an environment

An environment is anything FluxIQ can see and act on through a client: a phone app, a desktop
program, a terminal, a website. You describe it once with `defineEnvironment`. After that,
FluxNodes run in it the same way they run anywhere else, and the first run learns a Flow that later
runs replay with no model calls.

This guide is for a developer adding a new environment. The worked example is a small online shop: the one
the [quick start](../../../README.md#quick-start) builds, with more in it. For a longer one with a client, secrets and
tests, read [an Android environment](../examples/android-environment.md).
For the full reference of every field, see [environments](../../architecture/environments.md).

## What you build, and what Core builds

You write two things:

- **A definition.** It says what the things in the environment are like, what can be done to
  them, and what the model should know. The server and the client both import it.
- **A client.** It runs beside the thing you automate. It reports what is there and does what Core
  asks.

Core does the rest: it gives each thing on the screen an id, decides when two readings mean the
same thing, shows the model a short view, runs the model's actions, saves what worked as a Flow,
and tests and replays that Flow later. Nothing in that list needs code from you.

Say **environment node** for a thing in the environment: a button, a row, a field, a file, a
window. Each environment node has attributes (a label, a role, a position) that the client reports.

## 1. Define it

```ts
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

export default defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop", // the name a FluxNode uses to say "run me here". You choose it.

  // What the client reports for each thing on the page.
  attributes: {
    type: { weight: 10 },
    key: { weight: 40, compare: "exact", showToModel: false },
    text: { weight: 60, modelFormat: "quoted" },
    selected: {},
    bounds: { weight: 5, showToModel: false } // a box: { x, y, width, height }
  },

  // An id is made from type and key. A node counts as the same one from 0.5 up.
  identity: { idFrom: ["type", "key"], sameNodeAt: 0.5 },

  // What the client can do. Each action is a library node named shop.<action>.
  actions: {
    click: {
      description: "Click a link, a button or an item.",
      params: z.object({ target: environmentNodeId() })
    },
    type: {
      description: "Type text into a field.",
      params: z.object({ target: environmentNodeId(), text: z.string().min(1) })
    },
    read: {
      description: "Read a node's full text.",
      params: z.object({ target: environmentNodeId() }),
      returns: "data"
    },
    buy: {
      description: "Pay for the chosen products.",
      params: z.object({}),
      lasting: "money" // always lasting, whatever it targets
    }
  },

  guidance: {
    instructions: "You are working a small online shop. Each line is one thing on the page. Click links and buttons, type text into fields, and read a node to get its full text."
  }
});
```

`defineEnvironment` checks the definition and returns it frozen. A mistake throws an
`EnvironmentDefinitionError` whose message begins with a fixed code, such as
`environment.undeclared_id_attribute`.

### Attributes

Each attribute has up to four settings.

| Setting | What it does |
| --- | --- |
| `weight` | How much the attribute counts when Core decides whether two readings are the same node. Absent or 0 means it does not count. |
| `compare` | How two values are compared: `exact`, `loose`, `text`, `path`, `set`, `pairs` or `bounds`. Left out, it follows the value: a string is `text`, a number or flag is `exact`. |
| `showToModel` | Whether the model sees this attribute. Defaults to `true`; set `false` so the model never sees it. |
| `modelFormat` | How a shown attribute is written: `named` (`text="x"`, the default), `value`, `quoted`, `flag` (the bare name when true) or `node` (the value is another node's `ref`, or a list of them, and the model reads that node's id; never weighted, never in `idFrom`). |

You decide which attributes a model sees. In the shop, `type`, `text` and `selected` omit `showToModel` (so they are shown).
`key` and `bounds` set `showToModel: false` so they are hidden, while `key` still feeds the id and the matching.

### Identity

`idFrom` names the attributes Core hashes into an id. Core mints the ids with a key only it
holds, so an id says nothing about the values it came from, and the client never makes one. When a
node changes a little (its text is edited), Core scores the new reading against the old one using
the weights, and keeps the id if the match is clear and at least `sameNodeAt`.

## What the model sees, and never sees

The model reads the screen as lines. Each has an id, then the shown attributes
(those without `showToModel: false` or node secrets), in the order declared, then the node's actions after a middle dot:

```
[nq4bx] type="list"
  [n7hd2] type="item" "Coffee mug" selected=false · click, read
  [nfw3k] type="item" "Notebook" selected=true · click, read
[nc6vm] type="button" "Buy" · click
[n3p5e] type="field" "Name for the order" · type, read
```

The model:

- **sees** ids, the declared attributes that do not set `showToModel: false`, and each node's actions;
- **never sees** the client's own pointer to a node (its `ref`), any attribute with
  `showToModel: false`, any undeclared attribute, a secret value, or the raw data the client read the screen from.

The model names a node only by its id. Core refuses a call whose id was never shown, whose node
is gone, or whose node no longer reads as it did when shown, and the model is then shown the
screen as it now stands.

## Lasting acts

An act is lasting when it changes something that stays changed: `change`, `send`, `money` or
`delete`. An action's `lasting` field marks it as always lasting (`buy` above). When it depends on
the call, add `lastingAct`, which looks at one call and returns a class or nothing:

```ts
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

export default defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop",
  attributes: { type: { weight: 10 }, text: { weight: 60 } },
  identity: { idFrom: ["type", "text"] },
  actions: {
    click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) }
  },
  // Clicking is not lasting, except on the button that cancels an order.
  lastingAct: (call) => (call.action === "click" && call.nodes.target?.text === "Cancel order" ? "delete" : undefined),
  guidance: { instructions: "You are working a small online shop." }
});
```

A lasting call is allowed only when the FluxNode's `scope.acts` grants its class, and it asks a
plain permission question once, when the run starts. See [safety](safety.md).

## 2. Register it on the server

The usual way is a host module: a built ES module that default-exports the definition.

```js
// host.mjs
export { default } from "./dist/shop-environment.js"; // the built output of step 1
```

Start the engine with `FLUXIQ_HOST_MODULE=./host.mjs`. When the instance opens, Core calls
`registerEnvironment` for you. You can also call it on an instance you hold:

```ts
import type { FluxIQ } from "fluxiq";
import { defineEnvironment, registerEnvironment } from "fluxiq/automation";

declare const fluxiq: FluxIQ; // the instance you hold

const environment = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop",
  attributes: { type: { weight: 10 }, text: { weight: 60 } },
  identity: { idFrom: ["type", "text"] },
  actions: {},
  guidance: { instructions: "You are working a small online shop." }
});

registerEnvironment(fluxiq, environment); // your real definition is the one from step 1
```

An instance takes one environment today. A mistake, such as a domain id that is already taken,
throws an `EnvironmentRegistrationError` before anything is registered.

## 3. Connect a client

The client reports what is there and does what Core asks. The `site` here is a stand-in object; in
your code it is whatever reads and drives the real thing.

```ts
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

const environment = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop",
  attributes: { type: { weight: 10 }, key: { weight: 40, compare: "exact", showToModel: false }, text: { weight: 60 } },
  identity: { idFrom: ["type", "key"] },
  actions: { click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "You are working a small online shop." }
});

// Yours: not part of FluxIQ.
const site = {
  idle: async () => true,
  controls: async () => [{ pointer: "p1", kind: "button", key: "buy", text: "Buy", clickable: true }],
  click: async (pointer: string) => { console.log("clicked", pointer); }
};

const client = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "shop-1", // this client's own id, the same every time, so it stays approved

  // The page as a view. `ref` is your own pointer to each node.
  capture: async () => ({
    settled: await site.idle(),
    nodes: (await site.controls()).map((control) => ({
      ref: control.pointer,
      attributes: { type: control.kind, key: control.key, text: control.text },
      actions: control.clickable ? ["click"] : []
    }))
  }),

  // Core names an action; `refs.target` is the ref you gave in `capture`.
  perform: async (action, refs) => {
    if (action === "click") await site.click(refs.target!);
    return {}; // the client captures the page after the act
  },

  onPairing: (code) => console.log(`Approve this client in the panel. Code: ${code ?? "(none)"}`)
});

await client.start();
```

Things to know:

- Give every client its own `clientId` (it is required) and never change it. The server ties an approval to it: a client that
  connects with another is asked to pair again after every reconnect. The approval's token is kept in memory
  unless you pass a `tokenStorage`, so a client that restarts needs one to stay approved.
- With no `credential`, the client asks to be paired and a person approves it in the panel. Give
  it a `{ type: "paired-client", token }` credential once you have a token. `panel-session` also
  works. `createEnvironmentClient` refuses the `api-key` credential today.
- A `wss:` or `https:` address may name any machine. A `ws:` or `http:` address works only for a
  server on the same machine as the client. For a server on a trusted local network, set
  `allowUnencryptedConnection: true` in the client's options. It is off by default, is never
  allowed with an API key, and sends the token in clear.
- Keep tokens out of the address.
- A client marks an attribute secret by listing its name in a node's `secret` and leaving the value
  out. The value never leaves the client.
- `settled: true` is the client's own report that the screen has stopped changing. Core never
  guesses it with a timer.

## 4. Run a FluxNode on it

A FluxNode names the environment's `runtime`, the name from step 1. `start` and the scope say where it begins and what it
may do. The environment decides the form of `start` (an app id, a screen, a path).

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const buyMugs = defineFluxNode({
  name: "shop.buy-mugs",
  runtime: "shop",
  goal: "Buy {count} coffee mugs for {name}.",
  start: "home",
  inputs: z.object({ count: z.number().int().min(1).max(6), name: z.string() }),
  scope: { acts: ["money"] } // the one lasting act it may take
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(buyMugs, { count: 2, name: "Sam" });
console.log(run.status, run.path);
```

The first run explores with a model and saves a Flow. Later runs replay it. See
[replay and offline building](replay-and-offline-building.md).

A scope that only grants acts runs anywhere. A scope that restricts where the run may go (its other lists, such as
`apps`) needs the environment's own say: give the definition a `scope.allows`. With none, Core refuses that FluxNode
before it starts.

### What a run can return today

- **What it did.** With no `outputs` type (or `z.any()`), the result holds the lasting acts that landed, in
  `outputs.acts`.
- **Its inputs.** An `outputs` property named for an input holds that input. A step that typed an input's value types
  the new value when a later run replays it.
- **Not yet: what it read.** An action that `returns: "data"` shows its data to the model. Core does not yet keep that
  data as the run's rows for an environment made with `defineEnvironment`. So a FluxNode there that declares an
  `outputs` type made of read values cannot end `achieved` yet.

## 5. Test it with no device and no model

`createTestEnvironmentClient` stands in for the client. You give it screens and rules for how actions
move between them. No device is touched and no model is called.

```ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

const environment = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop",
  attributes: { type: { weight: 10 }, key: { weight: 40, compare: "exact", showToModel: false }, text: { weight: 60 } },
  identity: { idFrom: ["type", "key"] },
  actions: { click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "You are working a small online shop." }
});

const mugLink = { ref: "b1", attributes: { type: "link", key: "mug", text: "Coffee mug" }, actions: ["click"] };
const buyButton = { ref: "b2", attributes: { type: "button", key: "buy", text: "Buy" }, actions: ["click"] };

it("moves from the home page to the product page", async () => {
  const client = createTestEnvironmentClient(environment, {
    screens: {
      home: { settled: true, nodes: [mugLink] },
      product: { settled: true, nodes: [buyButton] }
    },
    on: [{ action: "click", target: "b1", from: "home", to: "product" }]
  });

  await client.attach({ send: async () => {} });
  await client.receive({ type: "server.execute_action", payload: { commandId: "c1", actionType: "shop.click", lasting: false, parameters: { target: "b1" } } });

  assert.equal(client.screen(), "product");
  assert.deepEqual(client.performed().map((done) => done.action), ["click"]);
});
```

The test client refuses what a real one would: an action the environment does not declare,
parameters that do not fit, a node that is not on the screen, and an action the node does not
list. Each refusal is a `failed` reply with a code such as `environment.action_not_offered`.

## The offline engine comes with it

You write no code for learning or offline testing. `registerEnvironment` gives every environment
its half of the offline build engine, made from what the definition declares. A run that explores or
repairs saves its recording. The build then tests the Flow offline against every recording, with
no live actions and no model calls of its own, and fixes what fails. Later runs replay the saved
Flow with no model calls. Recordings and the offline engine are on by default. A person can turn
either off in the panel, or in a FluxNode's `options`. See
[replay and offline building](replay-and-offline-building.md).

## 6. Record what a person does

A person can show FluxIQ how a task is done. While the client records, each act the person makes
is sent to Core. The finished recording can then be given to a FluxNode run as evidence: the model
reads it beside the goal when the run explores.

It takes four pieces:

1. `recording` in the definition maps each event your client reports to one of the environment's
   actions. A mapper answers the action and its parameters, or `null` for an event that is not an act.
2. `record` in the client's options reports the person's acts. It is called once when the client
   starts, with `emit`, and may answer a function that stops listening.
3. `client.startRecording(description)` and `client.stopRecording()` start and stop a recording.
4. The run names the recording in `context.evidence.recordingIds`.

First add `recording` to the definition from step 1, beside its `actions`:

```ts
  // The client reports "control.clicked" with the node the person clicked.
  recording: {
    "control.clicked": (event) => (event.payload?.node ? { action: "click", params: { target: event.payload.node } } : null)
  },
```

Then the client reports the person's clicks and records them. `environment` is that definition, the
`site` from step 3 gains a way to hear the person's clicks (`onPersonClick`, yours like the rest of
`site`), and `buyMugs` and `fluxiq` are the ones from step 4:

```ts
const recorder = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "shop-1",
  capture: async () => ({ settled: true, nodes: [] }), // as in step 3
  perform: async () => ({}), // as in step 3
  // Each click the person makes is reported while a recording is going.
  record: (emit) => site.onPersonClick((node) => { void emit({ eventType: "control.clicked", payload: { node } }); }),
  onRecording: (recording) => console.log(recording ? `Recording ${recording.recordingId}` : "Not recording")
});
await recorder.start();

const recording = await recorder.startRecording("How a coffee mug is bought.");
// ... the person buys a mug on the site ...
const finished = await recorder.stopRecording();

const run = await fluxiq.run(buyMugs, { count: 2, name: "Sam" }, {
  context: { evidence: { recordingIds: [finished.recordingId] } }
});
console.log(recording.recordingId === finished.recordingId, run.status);
```

Things to know:

- An act is recorded only while a recording is going. At any other time `emit` rejects with
  `environment_client.not_recording` and sends nothing. It also rejects an event the definition has
  no mapper for (`environment_client.recording_unmapped`).
- The description says what the recording shows, in 1 to 4000 characters. Core keeps it with the
  recording, and the model reads it beside the goal.
- `startRecording` answers once Core has started the recording, and `stopRecording` once Core has
  finished it, so its `recordingId` can be named at once. When Core refuses, the call rejects with
  `environment_client.recording_refused` and Core's own words. Starting while one is going, or
  stopping when none is, rejects too (`environment_client.recording_busy`,
  `environment_client.not_recording`).
- A recording can also be started and stopped in the panel. `onRecording` hears every start and
  stop, whoever asked: it is given the recording, or `undefined` once it stopped. `recording()` says
  which one is going now.
- A client records, starts and stops only on its own connection. Core refuses a stop for a
  recording another client made, in the same words whether or not that recording exists.
- If the connection drops while a start or stop waits for Core, the client asks again when it is
  back, and Core answers the same way without doing anything twice. Stopping the client rejects
  what still waits. The recording stays open in Core until it is stopped.
- Where the recording is kept: a local engine (`fluxiq dev`) keeps it in the FluxNodes project,
  where a run that names no `home` lives, so such a run can take it as evidence. On a server that
  people share, it goes into the project the person is working in, and a run that names it gives
  that project as `context.home`. Either way it must be finished and described, or the run is
  refused before anything is made.
- The model reads a recording's description and each of its steps, in order. A step says the act
  (the last word of its event type, `clicked` here), the node it was done on as the model sees nodes
  (all declared attributes except `showToModel: false` and node secrets, written as a view writes them), and whether it put a
  value in. It never says the value typed or chosen, a node's `ref`, an attribute the model is not
  shown, or a `state` attribute. A step on a node with a `secret` attribute is left out and only
  counted, and so is one whose node's words read like a password or a card. A recorded node carries
  no id: ids belong to one run's views, and the recording was made before the run.
- A recording is evidence. The model reads it, and it never allows an act. The run still explores,
  builds a Flow and saves it, and later runs replay that Flow with no model calls.
