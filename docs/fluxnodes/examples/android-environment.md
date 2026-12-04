# An Android environment

> **This is an example.** No Android host ships with FluxIQ. The device driver below (`device`) stands for
> code you would write against your own tooling. Everything else uses the real exports:
> `defineEnvironment`, `registerEnvironment`, `createEnvironmentClient` and
> `createTestEnvironmentClient`. The definition and its test run today with no device. Read
> [environments](../../architecture/environments.md) first for what each part means.

The goal: a FluxNode that works a small task-list app on an Android device. You describe the
app once, run a client beside the device, and FluxIQ does the rest: the first run explores with
a model, and later runs replay the saved Flow with none.

## 1. Define the environment

Put the definition in a file both the server and the client import.

```ts
// tasks-environment.ts
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

export default defineEnvironment({
  id: "tasks",
  title: "Task list app",
  runtime: "android", // the name a FluxNode uses to say "run me here". You choose it.

  // What the device reports for each thing on the screen.
  attributes: {
    role: { weight: 10, showToModel: true },
    resourceId: { weight: 40, compare: "exact" },
    label: { weight: 60, showToModel: true, modelFormat: "quoted" },
    checked: { showToModel: true },
    bounds: { weight: 5 } // a box: { x, y, width, height }
  },

  // An id is made from role and resourceId. A node counts as the same one from 0.5 up.
  identity: { idFrom: ["role", "resourceId"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },

  actions: {
    tap: {
      description: "Tap a control.",
      params: z.object({ target: environmentNodeId() })
    },
    type: {
      description: "Type text into a field.",
      params: z.object({ target: environmentNodeId(), text: z.string().min(1) })
    },
    read: {
      description: "Read a control's full text.",
      params: z.object({ target: environmentNodeId() }),
      returns: "data"
    },
    clear_all: {
      description: "Delete every task.",
      params: z.object({}),
      lasting: "delete" // always lasting, whatever it targets
    }
  },

  // Per call: sending a task to the shared list is a send, even though it is only a tap.
  lastingAct: (call) => (call.action === "tap" && call.nodes.target?.label === "Share list" ? "send" : undefined),

  // Where a FluxNode may run. This environment is one app, so a scope that lists apps has to list this one.
  scope: { allows: (_view, scope) => scope.apps?.includes("com.example.tasks") ?? true },

  guidance: {
    instructions:
      "You are working an app on a phone. Each line is one thing on the screen. Tap controls, type into fields, and read a control to get its full text."
  }
});
```

Why these choices:

- `role`, `label` and `checked` have `showToModel: true`, so the model reads them. `resourceId`
  and `bounds` do not, so the model never sees them, but `resourceId` makes the id and both count
  toward matching the same node later. Core makes the id with a key only it holds, so the id says
  nothing about the `resourceId` it came from.
- `label` weighs most, since it is what a person would say. A node whose label was edited still
  keeps its id if enough of its other attributes agree.
- `clear_all` is `lasting: "delete"`, so a call to it asks a permission question first. The tap on
  "Share list" is lasting only because of `lastingAct`.

## 2. Register it on the server

The simplest way is a host module: a built ES module (`.mjs`, or `.js` under `"type": "module"`)
that default-exports the definition.

```js
// host.mjs
export { default } from "./dist/tasks-environment.js"; // the built output of tasks-environment.ts
```

Start the engine with `FLUXIQ_HOST_MODULE=./host.mjs`. When the instance opens, Core calls
`registerEnvironment` with it. You can also call it yourself on an instance you hold:

```ts
import type { FluxIQ } from "fluxiq";
import { defineEnvironment, registerEnvironment } from "fluxiq/automation";

declare const fluxiq: FluxIQ; // the instance you hold

const environment = defineEnvironment({
  id: "tasks",
  title: "Task list app",
  runtime: "android",
  attributes: { role: { weight: 10, showToModel: true }, label: { weight: 60, showToModel: true } },
  identity: { idFrom: ["role", "label"] },
  actions: {},
  guidance: { instructions: "You are working an app on a phone." }
});

registerEnvironment(fluxiq, environment); // your real definition is the one from step 1
```

An instance takes one environment today. A mistake such as a taken domain id is refused with an
`EnvironmentRegistrationError` before anything is registered.

## 3. Run the client beside the device

The client reports what the device shows and does what Core asks.

```ts nocheck
// client.ts: it imports the file from step 1 and a device driver that you write
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import environment from "./tasks-environment.ts";
import { device } from "./my-android-driver.ts"; // yours: not part of FluxIQ

const client = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "phone-1", // this device's own id, the same every time, so it stays approved

  // The device's screen as a view. `ref` is your own pointer to each control.
  capture: async () => ({
    settled: await device.isIdle(),
    nodes: (await device.controls()).map((control) => ({
      ref: control.handle,
      attributes: { role: control.role, resourceId: control.resourceId, label: control.text, checked: control.checked, bounds: control.bounds },
      // A password field's text is secret: the client sends the name "label" and drops its value.
      ...(control.password ? { secret: ["label"] } : {}),
      actions: control.tappable ? ["tap"] : control.editable ? ["type", "read"] : ["read"]
    }))
  }),

  // Core names an action; `refs.target` is the ref you gave in `capture`.
  perform: async (action, refs, params) => {
    if (action === "tap") await device.tap(refs.target!);
    if (action === "type") await device.type(refs.target!, String(params.text));
    if (action === "read") return { data: await device.text(refs.target!) };
    if (action === "clear_all") await device.clearAll();
    return {}; // the client captures the screen after the act
  },

  onPairing: (code) => console.log(`Approve this device in the panel. Code: ${code ?? "(none)"}`)
});

await client.start();
```

With no `credential`, the client asks to be paired and a person approves it in the panel. Give the
connection a `{ kind: "paired-client", token }` credential once you have a token. Only that kind and
`panel-session` work today; `{ kind: "api-key" }` is refused.

A `ws://` or `http://` address works only for a server on the same machine as the client
(`localhost`, `127.x.x.x` or `[::1]`). For a server elsewhere, use `wss://` or `https://`; the
client refuses a plain address to another machine, because its token would cross the network in
clear, and refuses every other scheme. On a trusted local network you can set
`allowUnencryptedConnection: true` in the client's options to allow it. It is off by default and
never allowed with an API key.

Secret values never leave the client. The value of an attribute a control lists in `secret` (the
password field's `label` above) is dropped from every screen, action result and recorded act
before it is sent; only the name goes, so Core knows a value was there. Core drops any that arrive
anyway. The client also screens each action result before sending it: a message, error or data
string that repeats a secret value, or the value of an attribute the model is not shown, is
replaced whole by a fixed sentence.

If an act ran but the screen afterwards cannot be captured, the client answers `unknown`, so Core
does not assume the act failed. Each action Core sends is carried out at most once, also across a
reconnect. Give the client a `storage` that outlives the process, and an action it was in the
middle of when it stopped is reported when it starts again, rather than left unanswered or done
twice: as `unknown` when Core sent it as one that can make a lasting change, and as a failed,
retryable result that did nothing when Core sent it as one that cannot. When `perform` knows an
action did nothing, it can say so with `{ status: "failed", acted: false }`, and Core may try it
again; a failure without it may have been made. The client keeps what it holds for a command until Core tells it
(`server.retire_commands`) that the command is settled. If your storage is cleared when the app
closes, leave `durable` unset on it, so the client says `unknown` rather than guessing about a
command from an earlier run.

## 4. Write the FluxNode

A FluxNode names the runtime from step 1. Its scope lists the apps it may use and the lasting acts it is
granted. Nothing is granted here, so it can only read.

```ts
// read-tasks.ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

export const readTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android", // the `runtime` the definition in step 1 gives
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(readTasks, {});
if (run.status === "achieved") console.log(run.outputs.tasks);
```

You wrote no code for learning. The first run explores with a model and saves a Flow. The offline
engine then tests that Flow against the run's recordings with no live actions and no model calls of
its own, because `registerEnvironment` gives every environment its half of that engine. Later runs
replay the Flow with no model calls. See [replay and offline building](../guides/replay-and-offline-building.md).

Before a run starts, Core asks the environment's own `scope` functions: `scope.start` may refuse the FluxNode's
`start`, and `scope.allows` decides a scope that restricts where the run may go. An environment with no
`scope.allows` refuses every scope that names `apps`.

> **Today** an environment made with `defineEnvironment` cannot hand the data its actions return back as the run's
> `outputs`, so this FluxNode explores but cannot end `achieved` yet. See
> [what a run can return today](../guides/defining-an-environment.md#what-a-run-can-return-today).

## 5. What the model sees

The model reads the screen as lines, each with an id Core made. Only the attributes marked
`showToModel` appear, in the order they are declared, then the node's actions after a middle dot:

```
[nxq4b] role="list"
  [n7hd2] role="row" "Buy milk" checked=false · tap, read
  [nfw3k] role="row" "Call Sam" checked=true · tap, read
[nc6vm] role="button" "Add task" · tap
[n3p5e] role="field" "New task" · type, read
```

The ids here are made up. Core makes the real ones with a key it holds while the server runs, so a
control keeps its id from one run to the next until the server restarts. To add a task, the model
calls two nodes of the library with `core.run_node`:

```json
{ "node": "tasks.type", "parameters": { "target": "n3p5e", "text": "Water plants" } }
{ "node": "tasks.tap", "parameters": { "target": "nc6vm" } }
```

Core checks each call before the client hears of it: the target must be an id, not a description
of a control; the id must have been shown and be in the current view; the control must still read
as it did when shown (a row whose label changed since is refused, and the model is shown the screen
as it now stands); the node must list `type` or `tap`; and `text` must satisfy the zod parameters.
Then it sends the client `tasks.type` with the client's own ref for `target`. When the list gets
long, rows fold into one line with a count, and the model asks for a range with `core.show_more`.

The model never sees a ref, a `resourceId`, a `bounds` box or a secret, here or anywhere else Core
writes text for it. If the client's answer to an action mentions one, Core replaces the whole text
with one fixed sentence and the result's code before the model reads the answer. What the model
was shown in one run is let go when the run ends.

## 6. Test it with no device and no model

`createTestEnvironmentClient` stands in for the client. You give it recorded screens and rules
for how actions move between them.

The test below repeats a short form of the step 1 definition so it stands alone. In your project,
import the real one.

```ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId } from "fluxiq/automation";
import { z } from "zod";

const environment = defineEnvironment({
  id: "tasks",
  title: "Task list app",
  runtime: "android",
  attributes: {
    role: { weight: 10, showToModel: true },
    resourceId: { weight: 40, compare: "exact" },
    label: { weight: 60, showToModel: true, modelFormat: "quoted" },
    checked: { showToModel: true }
  },
  identity: { idFrom: ["role", "resourceId"] },
  actions: {
    tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) },
    type: { description: "Type text into a field.", params: z.object({ target: environmentNodeId(), text: z.string().min(1) }) },
    read: { description: "Read a control's full text.", params: z.object({ target: environmentNodeId() }), returns: "data" }
  },
  guidance: { instructions: "You are working an app on a phone. Tap controls and type into fields." }
});

const field = { ref: "f1", attributes: { role: "field", resourceId: "new_task", label: "New task" }, actions: ["type", "read"] };
const add = { ref: "b1", attributes: { role: "button", resourceId: "add", label: "Add task" }, actions: ["tap"] };
const row = { ref: "r1", attributes: { role: "row", resourceId: "task_row", label: "Water plants", checked: false }, actions: ["tap", "read"] };

it("adds a task", async () => {
  const client = createTestEnvironmentClient(environment, {
    screens: {
      empty: { settled: true, nodes: [field, add] },
      added: { settled: true, nodes: [field, add, row] }
    },
    on: [
      { action: "type", target: "f1" }, // stays on the same screen
      { action: "tap", target: "b1", from: "empty", to: "added" }
    ]
  });

  const sent: { type: string; payload: unknown }[] = [];
  await client.attach({ send: async (type, payload) => { sent.push({ type, payload }); } });

  await client.receive({ type: "server.execute_action", payload: { commandId: "c1", actionType: "tasks.type", lasting: false, parameters: { target: "f1", text: "Water plants" } } });
  await client.receive({ type: "server.execute_action", payload: { commandId: "c2", actionType: "tasks.tap", lasting: false, parameters: { target: "b1" } } });

  assert.equal(client.screen(), "added");
  assert.deepEqual(client.performed().map((done) => done.action), ["type", "tap"]);
});
```

The test client refuses what a real one would: an action the environment does not declare,
parameters that do not fit, a node that is not on the current screen, and an action the node does
not list. Each refusal is a `failed` reply with a code such as `environment.action_not_offered`,
and its message names the parameter or the node's place on the screen, never a ref.

To test through Core itself, attach the same client to Core's client gateway: connect a session
with a socket whose `send` calls the client's `receive`, and give `attach` a `send` that hands each
message to the gateway. Approve the pairing, and the client answers `server.session_ready` with its
screen. An action the gateway then executes comes back with the next screen. No provider is called.
