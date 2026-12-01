# Environments

An environment is something FluxIQ can see and act on through a client: a device, an
application, a kiosk, a terminal. A programmer describes it once with `defineEnvironment`.
Core then runs FluxNodes on it with Core's own engine: it gives the model a short view of
what is there, runs the model's actions, remembers what worked as a Flow, and replays the
Flow later without a model.

Nothing in an environment definition is specific to one kind of client. The definition says
what the things in the environment are like (attributes), when two readings of the environment
mean the same thing (identity), what can be done (actions), and what the model should know
(guidance). The client does the real work and reports back.

This document describes what is built. A worked example is in
[an Android environment](../fluxnodes/examples/android-environment.md).

## The parts

| Part | Lives in | Does |
| --- | --- | --- |
| The definition | `defineEnvironment` in `@fluxiq/contracts/environment-nodes`, also exported by `fluxiq/automation` | Describes the environment. Shared by the host and the client. |
| The host registration | `registerEnvironment` in `fluxiq/automation` | Compiles a definition into Core's registrations on one FluxIQ instance. |
| The client | `createEnvironmentClient` in `@fluxiq/client-gateway-websocket` | Captures the environment, performs actions, reports a person's own acts. |
| The test client | `createTestEnvironmentClient` in `@fluxiq/client-gateway-websocket` | The same client with no device and no socket, for tests that call no provider. |

One environment serves one FluxNode runtime: the `runtime` field of the definition (for
example `"android"`). A FluxNode whose spec names that runtime runs on it.

## Defining an environment

```ts
import { defineEnvironment, environmentNodeId, z } from "fluxiq/automation";

export default defineEnvironment({
  id: "tasks",
  title: "Task list app",
  runtime: "android",
  attributes: { /* see "Attributes" */ },
  identity: { idFrom: ["role", "resourceId"] },
  actions: { /* see "Actions" */ },
  guidance: { instructions: "..." }
});
```

`defineEnvironment` checks the definition and returns it frozen with its defaults filled in. It
throws an `EnvironmentDefinitionError` whose message begins with a fixed code such as
`environment.invalid_id` or `environment.undeclared_id_attribute`; the full list is
`ENVIRONMENT_DEFINITION_ERROR_CODES` in the contracts package.

| Field | Meaning |
| --- | --- |
| `id` | The environment's id and its domain id. Lowercase letters, digits, `_` and `-`. |
| `title` | What a person reads. |
| `runtime` | The FluxNode runtime id this environment serves. One runtime per environment. |
| `attributes` | What each attribute of an environment node is for (below). |
| `identity` | Which attributes make an environment node's id, and how sure "the same node" must be (below). |
| `actions` | What the client can do (below). |
| `recording` | Optional. Turns a person's own act into an action call (below). |
| `result` | Optional. Reads a client's reply into an action result. The default reads `payload.view` and `payload.data` as they are. |
| `lastingAct` | Optional. Says per call whether an act is lasting (below). |
| `scope` | Optional. Where a FluxNode may run (below). |
| `guidance` | `instructions` the model reads, and optional `examples`. Required. |
| `words` | Optional. The nouns Core's own text uses. The default is `{ view: "view", node: "item" }`. |

## Environment nodes on the wire

A client reports its environment as a view: `{ nodes, settled, context? }`. `nodes` is a tree of
environment nodes. Each environment node has:

- `ref`: the client's own pointer to the thing. Core sends it back when it asks the client to
  act on that node. It is never shown to the model and never part of identity. Every `ref` in a
  view must be different.
- `attributes`: everything the client knows about the node, as a map of names to values. A value
  is a string, a number, a flag, a list of strings, a map of strings, or a box
  (`{ x, y, width, height }`).
- `secret`: the names of attributes that are secret on this node. Each must be an attribute the
  node has. Core drops a secret value before keeping a view; it is never shown, hashed or stored.
- `actions`: the names of the declared actions that apply to this node. Always shown.
- `children`: environment nodes inside this one.

`settled` is the client's own report that the environment has stopped changing. Core never waits
on a timer to guess it: a view that is not settled is shown to the model with a line saying it
may be out of date, and the client sends a newer view when it settles.

The client checks its view before sending (`environmentClientViewIssues`), and Core checks it on
arrival: an action a node lists must be declared, a secret name must be an attribute on the node,
and refs must be different.

## Attributes

`attributes` declares each attribute by name. Each declaration has four optional fields:

| Field | Meaning |
| --- | --- |
| `weight` | How much the attribute counts toward "the same node". Absent or 0 means it is not used for matching. |
| `compare` | How two values are compared: `exact`, `loose`, `text`, `path`, `set`, `pairs` or `bounds`. When omitted it is inferred from the value: a string is `text`, a number or flag is `exact`, a list is `set`, a box is `bounds`, any other map is `pairs`. |
| `showToModel` | The model sees the attribute. Absent or false means never. |
| `modelFormat` | How a shown attribute is written: `named` (`name="value"`, the default), `value` (the value alone) or `quoted` (`"value"`). |

An attribute that is not declared is kept on the node and given to environment code that gets the
node's full non-secret attributes (see `EnvironmentActionCall.nodes`), but it is never shown and
never counts toward identity.

## Identity and ids

The model refers to an environment node by an id. Core makes the ids; the client never does.

**What an id is.** `n` followed by base32 characters (`a` to `z` and `2` to `7`) of a digest of
the node's key. The key is the environment id and then each `idFrom` attribute in the order
declared. An absent or secret attribute counts as empty. An id is four characters long after the
`n`; when that id was already given out in the run, the new one is lengthened one character at a
time, so two nodes never share an id. Nodes with the same key in one view are told apart by their
order. Ids live for one run and are never stored.

**Continuity.** Every view the client sends passes through the same assignment, so an environment
node that is still there keeps its id:

1. A key held by exactly one node in the previous view and one in the new view is the same node.
2. Nodes sharing a key are told apart by their other weighted attributes, then by order.
3. A node whose key changed (its label was edited, say) is scored against the previous view's
   nodes that found no partner. It keeps the old id only when the match is clear both ways and
   at least `identity.sameNodeAt`.

**Retirement.** An id whose node is gone from the newest view is retired for the rest of the run.
It is never given to another node, and a call that names it is refused as gone.

**The score.** A candidate is scored against the saved side, the node being looked for:

- Take each attribute the saved side has with a weight above 0. Their weights add up to the
  possible score.
- For each, if the candidate has a value of the same kind, the contribution is the weight times
  the comparison's similarity (which can be negative for a clear mismatch).
- If the candidate lacks the attribute, or it is secret, or it holds a value of another kind, the
  contribution is 0, but its weight still counts in the possible score.
- An attribute only the candidate has adds nothing.
- The normalized score is the total divided by the possible score, kept between -1 and 1.

So a candidate with fewer of the saved attributes scores lower than one with all of them, and a
candidate with extra attributes scores no higher for them.

| `identity` field | Meaning |
| --- | --- |
| `idFrom` | The attributes hashed into an id, in order. Required, non-empty, each declared in `attributes`. |
| `sameNodeAt` | The least normalized score for "the same node". Default 0.35. |
| `ambiguousWithin` | A runner-up this close to the best score means ambiguous: Core refuses and does not guess. Default 0.2. |

Both thresholds are numbers from 0 to 1.

## What the model sees

The model reads one line for each environment node that has something to show:

```
[n7hd2] "Buy milk" checked=false · tap, read
```

- `[id]`, then each shown attribute in the order the attributes are declared, each written in
  its `modelFormat`. An attribute is shown only when it has `showToModel: true`, the node has
  it, and the node has not marked it secret.
- Then ` · ` and the node's actions, separated by commas, when it has any.
- Children are indented two spaces under their parent.
- A node with no shown attribute and no action is left out, and its children are shown in its
  place.

**Folding.** Consecutive siblings with the same shape (the same shown attribute names, the same
actions, the same child shapes) form a run. A run is shown whole while the view fits the token
allowance, which is 20,000 estimated tokens by default. Past it, the longest runs fold first, to
their first members and one line:

```
[run-n7hd2] 3 of 40 similar entries shown. To see more, call core.show_more with run "run-n7hd2", startIndex 3 and endIndexExclusive up to 40.
```

Token counts are estimates (UTF-8 bytes divided by 3), never a provider's count.
`core.show_more` takes a run id and a half-open range. It shows those entries with their ids and
changes nothing. What Core captured is never shortened: folding changes only what the model reads.

The opening view reaches the model before its first decision, and each result brings the newest
one. There is no tool whose only job is to look.

## Actions

An action is something the client can do. Core registers each one as the node
`<environment id>.<action name>`, and the model runs it with Core's `core.run_node`:

```json
{ "node": "tasks.tap", "parameters": { "target": "nc6vm" } }
```

| Field | Meaning |
| --- | --- |
| `description` | What the model reads. |
| `params` | A zod object. A parameter that names an environment node uses `environmentNodeId()`; wrapping it in `.optional()` or `.describe()` keeps it one. |
| `returns` | `"view"` (the default: the reply carries the new view) or `"data"`. |
| `lasting` | One of `change`, `send`, `money`, `delete`: the act is lasting whatever it targets. |

A node parameter takes the id as the view shows it, written as the bare id or as `{ "handle": "<id>" }`.
Before anything reaches the client, Core refuses the call when:

- the id was never given out in this run (`environment.node.unknown`);
- the node is retired (`environment.node.gone`);
- the id was not shown to the model (`environment.node.not_shown`);
- the node does not list this action in its `actions` (`environment.action_not_offered`);
- the parameters do not fit the action's `params` (`environment.invalid_params`).

Core then sends the client the action with its own ref for each node parameter. A step the model took is written into the Flow as
the environment node's identity, not its id or its ref, so a later run finds the node again by
what it is.

## Recording a person's acts

`recording` maps the acts a person does on the client, as the client reports them, to action
calls. Each key is an event type, and its mapper returns `{ action, params }` or `null`:

```ts
recording: {
  // An event's `payload` is plain JSON. A parameter may be a JSON value or a whole environment node.
  "text.entered": (event) => (typeof event.payload?.text === "string" ? { action: "type", params: { text: event.payload.text } } : null)
}
```

The client reports an act through the `emit` function that `record` hands it
(`client.recording_event`). It rejects an event type the environment has no mapper for.

## Lasting acts and permission

An act is lasting when it changes something that stays changed. Two things make a call lasting:
the action's own `lasting` field, and the environment's `lastingAct`, which looks at one call and
returns a class or nothing (a tap is not lasting, a tap on "Delete all" is):

```ts
lastingAct: (call) => (call.action === "tap" && call.nodes.target?.label === "Delete all" ? "delete" : undefined)
```

`call.nodes` holds the full non-secret attributes of each node parameter, by parameter name. The
model never sees them. What the model declares in the `consequences` of its own call is added to
what the environment says; neither is dropped for the other. A lasting call asks a plain
permission question. When the answer is no, nothing is sent to the client.

## Scope

A FluxNode's scope can restrict where it runs. An environment's `scope` says how:

- `allows(view, scope)`: is this view inside the FluxNode's scope.
- `start(start)`: is this start valid for this environment, `true` or why not.

`environmentScopeAllows` (in Core's `framework/environments`, not in the public `fluxiq/automation` entry) fails closed. A scope that only
grants acts is allowed anywhere. A scope that restricts where the FluxNode may run is allowed only
by an environment that declares `allows`, and only where `allows` says yes. When `allows` is not
declared or throws, the answer is no.

Not yet wired: the FluxNode start does not yet call `scope.start` or `environmentScopeAllows`.
That call lands with task t1114. The definition accepts both functions today so an environment
does not change when it does.

## Guidance

`guidance.instructions` is the environment's own text for the model, and `examples` are optional
extra lines. Core adds one generic line to the front of it: the environment is acted on through
library nodes named `<id>.<action>`, run with `core.run_node`, and a node parameter takes its id
as the view shows it. Guidance describes the environment's kind in general terms; it never
describes one task.

## Putting it on a server

**On the host.** `registerEnvironment(fluxiq, environment)` registers the environment on one
FluxIQ instance. Its checks all run before anything is registered, so a refusal (an
`EnvironmentRegistrationError`, with a code such as `environment.register.domain_taken`) leaves
the instance as it was. Today an instance takes one environment.

The usual way is a host module. A module loaded through `FLUXIQ_HOST_MODULE` that default-exports
the result of `defineEnvironment` has it registered on the instance when the instance opens. A
module that also exports `registerFluxIQHost` runs that function first.

**On the client.** `createEnvironmentClient(environment, options)` returns a client with
`start()`, `stop()`, `refresh()` and `state()`:

```ts
const client = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  capture: () => device.view(),
  perform: async (action, refs, params) => ({ view: await device.do(action, refs, params) })
});
await client.start();
```

- `connection` is `{ url?, credential? }`. Without `url`, the client uses the local engine at
  `ws://127.0.0.1:4777/client`. These credential kinds work today: `paired-client` with a `token`
  (carried in the connection's hello), `panel-session` (carried by the socket's own session
  cookies where the platform sends them), and no credential at all, in which case the client asks
  to be paired and `onPairing` hears the reference code a person approves. The `api-key` kind is
  accepted by the type, but today `createEnvironmentClient` refuses it with
  `environment_client.credential_unsupported`, because the connection's hello has no field to
  carry a key.
- `capture()` returns the environment as it stands. The client checks the view before it sends it.
  A view that fails is never sent; `refresh()` rejects with `environment_client.view_refused`.
- `perform(action, refs, params)` does one declared action. `refs` holds the client's own ref for
  each node parameter, and `params` every other parameter, already checked against the action.
  It answers `{ status?, view?, data?, message?, error? }`. A throw is a failed result.
  Without a `view`, the client captures one after the act.
- If the act ran but the environment afterwards fails the check or cannot be captured, the result
  is `unknown`, never `failed`: Core cannot tell the act did not land.
- A repeated command id is answered with the first answer and `perform` is not called again.
- `record(emit)` is called once at start, to report a person's own acts.

**Settling is the client's `settled` flag**, set in the view it sends. It is never a wait in Core.

## Testing without a device

`createTestEnvironmentClient(environment, { screens, start?, on })` is an in-memory client. It
shows recorded views by name (`screens`) and follows rules (`on`): an action on a node moves it
to another screen or answers data. It checks each screen against the definition when it is made.
It refuses what a real client would refuse: an undeclared action, parameters that do not fit, a
node that is not showing, and an action the node does not offer.

A rule is `{ action, from?, target?, params?, to?, data?, error? }`. The first rule that fits
wins. `from` limits it to one screen, `target` matches the ref of any node parameter, and `params`
must match the other parameters exactly. `performed()` lists each action the client carried out,
and `screen()` names the one showing.

Nothing here calls a model provider. A test attaches the client to Core's own client gateway
(`attach({ send })`) the way a real client would connect, so the whole path from the model's
`core.run_node` call to the client's reply runs in process.
