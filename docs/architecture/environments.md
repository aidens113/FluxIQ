# Environments

An environment is something FluxIQ can see and act on through a client: a device, an
application, a terminal, a website. A programmer describes it once with `defineEnvironment`.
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
- `secret`: the names of attributes that are secret on this node. The client sends the name and
  leaves the value out, so a secret value never leaves the client (see "Secrets" below).
- `actions`: the names of the declared actions that apply to this node. Always shown.
- `hidden`: `true` when this node, with everything inside it, is not in front of a person now (a
  closed menu, a collapsed section). Core gives it an id and keeps it, but the view the model reads
  leaves it out until a view of the client no longer marks it.
- `children`: environment nodes inside this one.

`context` holds facts about the whole view (a title, where it stands, what is loading), each a name
and a text. The model reads every one of them, so a client puts nothing there it must not see.

`settled` is the client's own report that the environment has stopped changing. Core never waits
on a timer to guess it: a view that is not settled is shown to the model with a line saying it
may be out of date, and the client sends a newer view when it settles.

The client checks its view before sending (`environmentClientViewIssues`), and Core checks it on
arrival (`checkEnvironmentView`): an action a node lists must be declared, a secret name must come
without a value, and refs must be different. An issue names a node by its place in the view, such
as `nodes[2].children[0]`, never by its ref, because an issue's message can reach the model.

### Secrets

A secret value never leaves the client, and Core never keeps one:

- `createEnvironmentClient` drops the value of every attribute a node marks secret, keeping its
  name, from every view it sends, from the `data` of every action result, and from every recorded
  act. The test client does the same with its screens.
- A view that still carries a value for a secret name fails the check with
  `environment.secret_value_sent`, so a client that checks its views before sending never sends one.
- Core drops secret values again wherever a client's message enters it, before anything reads,
  records or keeps the message: the client gateway's inbound door, the recording bridge, the
  input recorder, the environment's own recorded acts, and the store of views. So a value a client
  sends anyway is dropped, not kept.
- A secret attribute is never shown to the model, never part of an id, and never compared when
  Core looks for the same node.
- A node whose `secret` is present but is not a list fails the check with
  `environment.secret_not_a_list`. Where Core drops secret values, a `secret` that is one name
  drops that attribute, and a `secret` of any other shape drops every attribute value of the node.
- The client also keeps its own words from repeating such a value: before it sends an action's
  result, including a failure, it screens the result's `message` and `error` against the secret
  values of the views it captured, and against what the act was given to put into a control that
  marks something secret (`screenEnvironmentClientResult`). The span that repeats one is replaced by
  `[withheld]`, and the rest stands. Only the client can do this: Core's door has dropped a secret
  value before any word of the same message is read, so Core cannot know it there.
- A value is searched for only where a text repeating it can only be repeating it: four letters and
  digits with a digit among them, or eight letters. A shorter or plainer one (`on`, `12`, `Adult`)
  stands in text that has nothing to do with it and is never searched for.
- What a client captured is data, and is never searched. The `data` of an answer, its rows, columns and
  keys, loses the values of secret attributes and secret columns where they stand, and nothing else:
  no text, number, key or label is replaced, cut or renamed for what it repeats, in the client or in
  Core. An environment that must not let a value out of a column declares the column `secret`.

## Attributes

`attributes` declares each attribute by name. Each declaration has these optional fields:

| Field | Meaning |
| --- | --- |
| `weight` | How much the attribute counts toward "the same node". Absent or 0 means it is not used for matching. |
| `compare` | How two values are compared: `exact`, `loose`, `text`, `path`, `set`, `pairs` or `bounds`. When omitted it is inferred from the value: a string is `text`, a number or flag is `exact`, a list is `set`, a box is `bounds`, any other map is `pairs`. |
| `showToModel` | Whether the model sees the attribute. Defaults to `true`; set `false` so the model never sees it. |
| `modelFormat` | How a shown attribute is written: `named` (`name="value"`, the default), `value` (the value alone, quoted unless it is one plain word), `quoted` (`"value"`), `flag` (the bare name when true, nothing when false) or `node` (below). |
| `separators` | For a `path` comparison: the characters, besides whitespace, that split a path into segments. Absent means `/` and `.`. An environment whose paths use other punctuation lists it here, for example `"/.:"`. |

**An attribute that refers to another node.** With `modelFormat: "node"` the value is the `ref` of
another node of the same view, or a list of them, such as what covers a control:

```ts
const attributes = { "covered-by": { modelFormat: "node" } };
```

The model reads the attribute's name and that node's id (`covered-by [n4f2]`), never the ref. A ref
no node of the view has writes nothing. The definition is refused when such an attribute carries a
weight (`environment.invalid_weight`) or is named in `idFrom` (`environment.invalid_attribute`): it
says how nodes stand to one another, not what this one is.

An attribute that is not declared is kept on the node and given to environment code that gets the
node's full non-secret attributes (see `EnvironmentActionCall.nodes`), but it is never shown and
never counts toward identity.

## Identity and ids

The model refers to an environment node by an id. Core makes the ids; the client never does.

**What an id is.** `n` followed by base32 characters (`a` to `z` and `2` to `7`) of a keyed digest
(HMAC-SHA256) of the node's key. The key is the environment id and then each `idFrom` attribute in
the order declared. An absent or secret attribute counts as empty. An id is four characters long
after the `n`; when that id was already given out in the run, the new one is lengthened one
character at a time, so two nodes never share an id. Nodes with the same key in one view are told
apart by their order.

**The id key.** The digest is keyed with a secret Core holds, so an id cannot be worked out from
the attribute values it was made from, even values with few possible spellings that are never
shown. The key is 32 random bytes made when `registerEnvironment` registers the environment. It is
held in memory, in a private field of the environment's run state (`EnvironmentRunViews`), and is
never logged, recorded, sent to a client or shown to a model. It is written in one place: the copy of
a run that Core's build state keeps (below).

Its scope is one registration in one running process:

- Every run that process starts uses the same key, so a node gets the same id from one run to the
  next while the process lives.
- Another registration, or a run a restarted host starts, makes a new key and so new ids for the
  same nodes.

**A host that restarts mid-run goes on with the run's ids.** A run inside a build keeps a copy in
Core's durable build state as it changes: its key, every id it gave out, the view its ids were last
given for, the view last shown, each node with its id, and the ranges of it asked for since, in
order. A node is kept as the client sent it, without its
`ref` or a secret value, and an attribute that refers to other nodes keeps their ids in place of
their refs. The first call of a restarted host reads the copy back, so an id the model holds names
its own node or is refused as gone; it never names another. A call answers once its copy is kept.
When one cannot be kept it is removed, the call's diagnostic says why for whoever reads the run, and
a restarted host then refuses the ids rather than guess. The copy goes when the run ends, and Core
removes a build's values when the build ends.

What relies on ids repeating, and what does not:

| Reader | What it needs | With this key |
| --- | --- | --- |
| Saved Flows, replay, recordings and the offline engine | Nothing: a step is saved as the node's identity record, and a later run finds the node again by what it is | Unaffected |
| A draft or repair seed that shows the model the calls of an earlier run | Ids that still name the same node in a later run | Kept within the process; after a restart an old id names nothing and the model names the node from the current view |
| Loop detection across the loops of one attempt | The same call written the same way in each loop | Kept within the process; an attempt carried on after a restart may count a repeat of an older call as new |
| Tests | Ids read from the rendered view, never written down | Unaffected |

Only a run still going reads an id after a restart to act on it, which is why a key is kept with that
run's copy and no longer.

**Runs.** A run is the outermost evidence loop in progress: a build, a repair, or one round of an
attempt. A loop started inside another (a trial during a build) joins the run it is in. What the
model was shown in a run (its ids, the rendered views and what they folded) is released when the
run ends, whether it returns or fails; two runs on one Flow at once share it until the last of them
ends. The next run starts with nothing shown, and an id from an earlier run names nothing until a
view in the new run shows it. Nothing is released on a timer or after a count. State made by a
call outside any run is kept for the client session the call was made with and released when
that session leaves; when the call names no single session, it is released when the call settles.
If the run ends with an error and releasing its state also fails, both errors are thrown together
as one `AggregateError` whose first entry is the run's own.

**Continuity.** Every view the client sends passes through the same assignment, so an environment
node that is still there keeps its id:

1. A key held by exactly one node in the previous view and one in the new view is the same node.
2. Nodes sharing a key are told apart by their other weighted attributes, then by order.
3. A node whose key changed (its label was edited, say) is scored against the previous view's
   nodes that found no partner. It keeps the old id only when the match is clear both ways and
   at least `identity.sameNodeAt`.

**When an id is kept.** Each of those three steps keeps an id only while nothing in the
environment's own data tells the two nodes apart. Two nodes are told apart when either of these
holds:

- A weighted attribute is held, not empty, on both sides, and one side reads it as `exact`
  (declared, or inferred from a number or a flag) and the two values differ as compared. An
  `exact` value against a list, a path, pairs or a box always differs.
- An `idFrom` attribute that carries no weight holds a different value on each side.

An attribute that is absent, blank or secret on one side tells nothing apart. A pair that is told
apart is neither a match nor a rival for another node, whether it was found by its key, by score or
by order, so the new node gets a new id and the old id is retired. The comparison counts values
the model is never shown. A weighted flag or counter that changes therefore gives its node a new
id, so an environment that wants continuity across such changes declares `compare` for it or gives
it no weight.

**Retirement.** An id whose node is gone from the newest view is retired, and a call that names it
is refused as gone (`environment.node.gone`). Retirement lasts only while the node is away. An id
is minted from the node's key, so when a node comes back that the environment's own data cannot
tell from the one that left (the same key, and nothing that tells the two apart as described under
"When an id is kept"), it gets the same id back and the id is current again. A screen that is left
and later revisited, as a single-page app does, therefore shows the model the ids it saw there
before (wave 9, t1180: `identity/ids/ids.ts`, `evidence/run-views/ids.ts`). A retired id is never
given to a node that is told apart from the one that held it, or that has another key: that node's
id is minted longer instead. An id is cut to the shortest length that no node of the current view
and no such blocked retired id already holds, so ids do not grow with every revisit. After the
host restarts, the ids given out before the restart whose nodes were not in the last view stay
blocked whole, because their nodes' attributes were not kept and cannot be compared.

**An id names only the node it was shown on.** When a call names an id, its node must still read as
it did when shown: every attribute the model was shown, as the model read it, must be unchanged, and
so must the nodes its line named (a new ref for the same node is no change).
Otherwise the call is refused with `environment.node.changed`, and the answer carries the view as
it now stands, so the model can name the node it means from it. Core never moves a call to another
node on its own. A change to an attribute the model was never shown does not refuse the call, with
one exception: the call is refused as gone (`environment.node.gone`) when the environment's own
data now tells the node from the one that was shown, as described under "When an id is kept",
hidden attributes included.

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

- The view's `context` comes first, one `name: value` line per fact, after a line saying the
  environment is still changing when it is.
- `[id]`, then each shown attribute in the order the attributes are declared, each written in
  its `modelFormat`. An attribute is shown unless `showToModel: false`, provided the node has
  it, and the node has not marked it secret.
- Then ` · ` and the node's actions, separated by commas, when it has any.
- Children are indented two spaces under their parent.
- A node with nothing to write (no shown attribute that writes something, and no action) is left
  out, and its children are shown in its place.
- A node marked `hidden` is left out with everything inside it.
- Each shown value and each context fact is screened on its own: a card number in it is replaced
  where it stands, and a value shaped like a credential is replaced whole, so one such value never
  withholds the view.

**Folding.** Consecutive siblings of one kind (the first shown `value` attribute, else the same
shown attribute names) offering the same actions form a run. Siblings that repeat together (a term
and its meaning, a title row and its details row) are one entry of it. A run is shown whole while
the view fits the token allowance, which is 20,000 estimated tokens by default. Past it, the runs
with the most text of their own are cut to one length, what is left of the allowance goes back, and
each cut run ends with one line:

```
[run-n7hd2] 3 of 40 similar entries shown. To see more, call core.show_more with run "run-n7hd2", startIndex 3 and endIndexExclusive up to 40.
```

Token counts are estimates (UTF-8 bytes divided by 3), never a provider's count.
`core.show_more` takes a run id and a half-open range. It shows those entries with their ids and
changes nothing. When a newer view has arrived since the folded one was shown, the entries are shown
as they were then, under a line that says so, and an id among them that no longer reads as shown is
refused as changed. What Core captured is never shortened: folding changes only what the model
reads.

A shown value never starts a new line, and text a client wrote never reads as the rest of one: line
breaks, including the Unicode line and paragraph separators, are escaped, and a `value` string or a
context entry is quoted unless it is one plain word.

**Nothing else reaches a model.** The model passes only ids; Core never writes it a ref, a secret, or
an attribute with `showToModel: false`, or an undeclared attribute. Everything written for a model is made from shown attributes: the
view, an answer, a preview, a call's words. What a saved step keeps of its target is an identity
record, which holds more, so the binding's `projectForModel` projects every request by the closed
shapes Core writes: a record (`{attributes}`), a row's node (`{rowNode: {attributes}}`) and a value
kept for the result only. A record keeps its shown attributes and no id. No text, key or number is
searched, and what Core or the person wrote is sent as it is.

A client's own words (a message, an error, a failure record) are the client's to choose, and reach a
model as it says them. Core screens them as they arrive (`screenEnvironmentClientAnswer`) for what a
person gave as a secret input of the act, and for any secret value the answer or a view still carries:
the span that repeats one, as whole words, is replaced by `[withheld]`, and the rest stands. Text is
compared after Unicode normalization and lower-casing, so a word is not found inside a longer one and
`4821` matches `4,821`. Nothing is kept between calls or sessions. A machine code that holds such a
value becomes the result's own code. No value is searched for because the environment does not show
it: what a model reads of data is decided by its column and by a node's attributes.

The opening view reaches the model before its first decision, and each result brings the newest
one, whole, which every decision carries. There is no tool whose only job is to look.

The binding declares `view` as the member that holds it (`observedStateKeys`). A hidden node is in no
view the model or a judge reads.

### What else Core asks of the views

Core answers these from the views and the attributes table, so a definition declares none of them
(`framework/environments/evidence/hooks/`):

- **Core's own look.** The before and after a judge is shown are read by Core, not the model: it calls
  `core.show_more` with no range as its own move and gets the newest view as text with no ids. It shows
  the model nothing, so an id the model holds still stands for what the model read.
- **What a judge is shown.** A state before or after the acts is the whole view. An act is what it
  answered, without its view; a read is its counts and columns, since the judge has every row beside it.
  A judge that does not continue the model's conversation is also shown the views the steps landed on,
  each once.
- **The words a call names.** The chat and the judge's trail name a target by its shown text (`quoted`
  attributes, else `value` ones), and an act is known again before it is sent by the parameters it would
  run with.
- **An ordered batch.** The next call of a batch runs only while every node it names reads the same
  in the view the model read and in the one the last call left, and still resolves; otherwise the model
  decides again.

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
| `returns` | `"view"` (the default: the reply carries the new view) or `"data"` (below). |
| `lasting` | One of `change`, `send`, `money`, `delete`: the act is lasting whatever it targets. |

A node parameter, at the top level or below it (`next.control`, `columns.0.node`), takes the id as the view
shows it, written as the bare id or as `{ "handle": "<id>" }`.
The model names a node only by an id; it cannot name one by attributes. Before anything reaches the
client, Core refuses the call when:

- a node parameter holds anything but an id, in a call or in a step the model writes into the Flow
  (`environment.target_unsaved`);
- the id was never given out in this run (`environment.node.unknown`);
- the node is retired (`environment.node.gone`);
- the id was not shown to the model (`environment.node.not_shown`);
- the node no longer reads as it was shown (`environment.node.changed`, answered with the view as
  it now stands);
- the node does not list this action in its `actions` (`environment.action_not_offered`);
- the parameters do not fit the action's `params` (`environment.invalid_params`);
- the call's lasting class is not one of Core's (`environment.invalid_lasting`, below).

A saved Flow run without a model goes through the same checks. Replay, and the dispatcher that
the Flow's own nodes use, work out the consequences of the call on the targets they found with
the live path's function, and refuse it when an act class is unknown
(`environment.invalid_lasting`) or when it would do more than the step was recorded or permitted
for (`environment.permission_not_recorded`). What that is, for a saved Flow's step, is the
consequences its node declares (`metadata.declaredConsequences`). A declaration that cannot be read,
or names a class Core does not know, refuses the step before anything is sent, as it does a live call
(`environment.consequences_unreadable`). Parameters a live call could not be made with, or a
declaration the action requires and the step does not make, refuse it the same way
(`environment.invalid_params`, `environment.consequences_undeclared`). A step that declares none (a recorded act) is judged by the target it was saved on,
and one whose target a row gives by the class its action always has. A target found again after a permission wait must be
the identity that was approved, in the same client session (`environment.client_changed`,
`environment.node.changed`). A parameter that still holds a binding the run has not supplied is
refused as `environment.parameter_unbound` and never sent as it stands.

**The act goes on the record at the point it is sent.** A call is on Core's record of what the task
did only once its targets are found and it is permitted, right before its first send, in the form the
step is saved in and with the classes it was gated on (`admitsActsAtSend`, `admitAct`). A repeat of an
act already done is refused there and nothing is sent; a call whose targets never resolve begins
nothing; an act that began and whose answer never came stays on the record. Core finds the targets
again after that, and nothing waits between and the send. A step run again goes the same way. A
command the gateway does not take (a session that is not ready) was not sent, so it did nothing and
is made again.

Core then sends the client the action with its own ref for each node parameter. A step the model
took is written into the Flow as the environment node's identity, not its id or its ref, so a later
run finds the node again by what it is. An identity record in a step stands only where Core wrote
it, never where the model did.

**Data.** An action with `returns: "data"` answers a data result (`EnvironmentDataResult` in
`@fluxiq/contracts/environment-nodes`): every column it read, whether asked for or not, every row its
conditions kept, how complete the read is, and, where it can say them, the list and place it read, the
names it read as other columns, and the items its conditions turned down. A bare list of rows, values
or nodes is read too.

- Core keeps every row and column whole, as the client answered it. Only what is secret is dropped,
  where it stands: an attribute its node marks so, and a column the client declares so.
- The model sees a preview of the rows within an estimated token allowance, with what was captured
  and shown counted, and reads more with `core.show_more`. It never sees a column the client marks
  `hidden`, a column the client did not declare, a column read from an attribute the environment does
  not show, or a ref.
- A column goes by an id made of its key alone, never of its place or of the columns beside it: the key
  itself where it is a plain name, else the key spelled plainly with a short digest of it. A step or a
  dataset saved on a column therefore gets that column's values in every later read, and nothing where
  the column did not come.
- Nobody declared the keys of a bare list, so the environment's opt-in decides: a key named as an
  attribute the environment shows is a shown column, a key whose values are all nodes is a node column,
  and every other key is captured and shown to nobody.
- What a client calls things (a column's key and label, a nested key, the names a call was read by) is
  its text, kept as it was answered. A model's preview withholds a credential or card number by its
  shape, in them as in a cell.
- A node in a row becomes the row's own node, an identity record Core wrote, which a step of a repeat
  may be bound to.
- The node has a `rows` output, which a repeat walks. Data a saved step cannot read whole fails it
  (`environment.data_malformed`, `environment.data_capture_unread`) rather than handing on a part.
- Rows a client streams are read back whole from the project's own captures, checked against their
  receipts, by one reader for a model's call, a step run again, a saved Flow's step and the offline
  engine. So a Flow made from a streamed read runs again with no model call.
- Rows a project's captures cannot take are shown to the model as read and are no result: the call
  says they were not kept (`environment.data_capture_unwritten`), and an act it made still counts as
  made.
- A saved read keeps where its rows go in a parameter Core adds, `recordOutput`, which the client never
  receives and no data action may declare (`environment.invalid_params`). The node's answer is `data`,
  every row whole, and `records`, the declared columns that are saved.

## Recording a person's acts

`recording` maps the acts a person does on the client, as the client reports them, to action
calls. Each key is an event type, and its mapper returns `{ action, params }` or `null`:

```ts
const recording = {
  // An event's `payload` is plain JSON. A parameter may be a JSON value or a whole environment node.
  "text.entered": (event) => (typeof event.payload?.text === "string" ? { action: "type", params: { text: event.payload.text } } : null)
};
```

The client reports an act through the `emit` function that `record` hands it
(`client.recording_event`). It rejects an event type the environment has no mapper for.

When a recorded act targets a node with a secret attribute, at the top level of its parameters or
below it, every other value of the act is recorded as withheld: a state binding with no fallback, named after the target's
one secret attribute when that is unambiguous and otherwise after the parameter. Text typed into
such a target is therefore never saved in the Flow, and on replay it is taken only from the run's
parameters.

**What a build model reads of a recording.** A run that names a recording as evidence shows the
model its description and its steps. Core's account of the steps
(`service/instruction-led/recording-steps.ts`) keeps what holds for any environment: the order,
the undoing, the bounds on a label and the screen for secret and payment words. It reads each
step through the domain's `recordedStepReader`, and fails closed without one. Every environment
that records gets one, made from its definition (`environments/recording/recorded/step-reader.ts`,
bound with the native node runtime in `environments/nodes/runtime.ts`):

- The environment's own mapper reads the entry (`environmentMappedAct`, shared with the recorded
  act). An entry it reads as no act is left out uncounted.
- The label is each node of the act written as its view line writes it
  (`writtenEnvironmentAttributes`, every value screened), without the `state` attributes. An act
  that puts a value in (a parameter outside its nodes holds text or a number) is labelled by the
  node's naming words alone (`quoted` and `value` formats), so the value never reaches the model.
- The role is the node's first shown attribute written as a bare value.
- A node marked `secret` withholds the whole step, which is only counted.
- No ref and no id: a ref is the client's, and an id holds for one run's views, which the
  recording precedes.

## Lasting acts and permission

An act is lasting when it changes something that stays changed. Two things make a call lasting:
the action's own `lasting` field, and the environment's `lastingAct`, which looks at one call and
returns a class or nothing (a tap is not lasting, a tap on "Delete all" is):

```ts
const lastingAct = (call) => (call.action === "tap" && call.nodes.target?.label === "Delete all" ? "delete" : undefined);
```

`call.nodes` holds the full non-secret attributes of each node parameter, by parameter name. The
model never sees them. What the model declares in the `consequences` of its own call is added to
what the environment says; neither is dropped for the other. A lasting call asks a plain
permission question. When the answer is no, nothing is sent to the client.

The question names everything the call is on, in the words the environment shows of it, and every
value the call is made with, whatever those values repeat, but a secret one: a value given to a target
that marks something secret, and one shaped like a credential. A target or value that exists only
when the Flow runs is said as that. No target is ever left out of it.

`null` or `undefined` from `lastingAct` (or from an action's `lasting`) means the act is not
lasting. Unknown classes are refused, never ignored. A class from an action's `lasting` or from
`lastingAct` must be one of `change`, `send`, `money` and `delete`; anything else that is not
null, or a `lastingAct` that throws, refuses the call with `environment.invalid_lasting` before any permission question
and before the client hears of it. On replay, a step whose saved consequences cannot be read is
refused with `environment.consequences_unreadable`, as a live call is, and is not run.

While a permission question waits, the client can change. When it is answered yes, Core reads the
client's newest view and checks each target again: the call is refused when the client session is
another one (`environment.client_changed`), when a target is gone or no longer offers the action,
or when any of a target's `idFrom` or weighted attributes changed (`environment.node.changed`;
a change to an exact attribute may instead retire the id, which answers
`environment.node.gone`). Both refuse without acting.
Consequences are then worked out again from the targets as found. If the call would now do more
than was permitted, it is refused as `environment.consequences_changed`, with the view as it
stands. Only an unchanged target is acted on, with its ref as it stands then.

**A lasting act is not made twice.** Core's record of what a task did is told by the environment
which node an act was on (`actTargets` of its evidence runtime, `framework/environments/evidence/act-targets/`),
so an act that landed is known again when its node moved:

- A target is known by what the environment weighs of it, but not by where it stands: an attribute
  compared as `path` or `bounds` is left out, as are states. A node with nothing else is told by
  where it stands.
- Two targets are one when the environment's own weights cannot tell them apart: no `exact` or
  unweighted `idFrom` value on both sides differs, what differs weighs less than `ambiguousWithin`,
  and what they share reaches `sameNodeAt`. What only one of them holds says nothing.
- Twins (two "Add" controls no weighted attribute tells apart) are two acts while the run's ids name
  two nodes of the view, and their items of a list agree, or when the rows they are in are known to
  be two. Where nothing tells them apart, an act on the second is refused as already done: give such
  controls an attribute that says which they are, or bind the target to its row. A target that is a
  node a read's row holds (a step bound to `{"$row": ...}`, or the node an id named) is on that row:
  the node, not the words the call is described by, says which row an act is for. So two rows whose
  every column reads alike and whose nodes the weights tell apart (one record entered on two lines)
  are two acts, each made once.
- An act the environment says is lasting (above) is on the record before it is sent, whatever the
  model declared.

Every attempt passes its environment's `actTargets` to its record of acts.

**What a call did is read in one place** (`framework/environments/call-outcome/`), live, replayed,
dispatched and offline, from the answer and the consequences the call was gated on:

- Done, where the environment reads its client as saying so. Rows that cannot be read or kept after
  that are a failed read: the act stands as made, and is not made again for its data.
- Nothing, only where somebody who can know says so: Core's gateway, of a command it refused before
  sending or one its client never received; or the client, in a failure record stating `unacted`, of a
  command it refused before acting or an act it saw refused.
- Unknown, for everything else: a lost answer, whatever its client says beside it, and a failure with
  no record or one that does not state the effect. A lost answer is one that never came, or says the
  call was interrupted, is still running, or that nobody knows or kept what it came to, or one whose
  captures could not be kept.

**A lost answer is settled by looking, never by a guess**, whether its call can last or not. The view
that settles next after the act is read, live, replayed and in a saved Flow:

- it shows the act was done: the call is done, and is not made again;
- it shows the act did nothing, and the call cannot last: it is made again;
- it shows neither, or its client says the call is still running: it is not known, and is not made
  again. A lasting call then stays on the record as one that may have been made.

A step that only reads has nothing to look for, and is read again unless its client says it is still
running. Any call is made again where it was never sent. A run that keeps a command ledger keeps a
lost command as unknown there, and stops.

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
FluxIQ instance. It runs the definition check (`defineEnvironment`) again on whatever it is given,
so a hand-built or unchecked environment is refused with the definition error. Its checks all run
before anything is registered, so a refusal (an `EnvironmentRegistrationError`, with a code such as
`environment.register.domain_taken`) leaves the instance as it was. Today an instance takes one
environment.

The usual way is a host module. A module loaded through `FLUXIQ_HOST_MODULE` that default-exports
the result of `defineEnvironment` has it registered on the instance when the instance opens. A
module that also exports `registerFluxIQHost` runs that function first; the environment is
registered on the instance that function returns, and a function that returns a promise is
refused.

**On the client.** `createEnvironmentClient(environment, options)` returns a client with
`start()`, `stop()`, `refresh()` and `state()`:

```ts
const client = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "kiosk-1", // this device's own name, the same every time
  capture: () => device.view(),
  perform: async (action, refs, params) => ({ view: await device.do(action, refs, params) })
});
await client.start();
```

- `clientId` is required: a stable name for this installation, kept the same across restarts, 1 to 128 characters with no space at either end. The server ties a person's approval to it, so a client without one would be asked again on every reconnect. A missing or malformed one throws `environment_client.client_id_required` at once, and the error never shows the value.
- `connection` is `{ url?, credential? }`. Without `url`, the client uses the local engine at
  `ws://127.0.0.1:4777/client`. A `wss:` or `https:` address may name any machine (`https:` is
  opened as `wss:`). A `ws:` or `http:` address (`http:` is opened as `ws:`) may only name this
  machine: an address in 127.0.0.0/8, `[::1]`, or exactly `localhost`, judged after the address is
  read the standard way. A token travels on the socket whatever the credential: a paired client's
  token in its hello, and after pairing the token the server issues, which the client sends again
  on every reconnect. A plain address to another machine is refused with
  `environment_client.insecure_url`, any other scheme with `environment_client.unsupported_url`,
  and an address that cannot be read with `environment_client.invalid_url`.
- `allowUnencryptedConnection: true` in the client's options lets a `ws:` or `http:` address name
  another machine. It is off by default and never allowed with an API key: such an address is then
  refused with `environment_client.insecure_url`, saying so. With it on, the token crosses the
  network in clear, so it is for a trusted local network only. Every other scheme is still
  refused. The SDK uses the same option name.
- These credential types work today: `paired-client` with a `token` (carried in the connection's
  hello), `panel-session` (carried by the socket's own session cookies where the platform sends
  them), and no credential at all, in which case the client asks to be paired and `onPairing`
  hears the reference code a person approves. The `api-key` type is accepted by the type, but
  today `createEnvironmentClient` refuses it with `environment_client.credential_unsupported`,
  because the connection's hello has no field to carry a key.
- `capture()` returns the environment as it stands. The client drops secret values from it, then
  checks it before it sends it. A view that fails is never sent; `refresh()` rejects with
  `environment_client.view_refused`.
- `perform(action, refs, params)` does one declared action. `refs` holds the client's own ref for
  each node parameter, and `params` every other parameter, already checked against the action.
  It answers `{ status?, view?, data?, message?, error?, acted? }`. A throw is a failed result that
  does not say whether the act was made. A `failed` with `acted: false` says the host made sure
  nothing was done (`environment_client.nothing_done`, retryable and `unacted`); without it, a failed
  act may have been made, and a lasting one is not made again on a guess.
  Without a `view`, the client captures one after the act.
- **What lasts is Core's to say.** Each command carries `lasting`: whether the consequences Core gated
  the call on (the action's, `lastingAct`'s, or the caller's own declaration) are any. The client keeps
  it with the command and answers by it. A command without it is refused, never carried out
  (`environment_client.lasting_missing`). The client never works it out from the environment, which
  cannot know what a caller declared.
- If the act ran but the environment afterwards fails the check or cannot be captured, the result
  is `unknown`, never `failed`: Core cannot tell the act did not land.
- A command id is carried out at most once, on one connection or after any reconnect. One that
  comes again is answered from what the client kept and `perform` is not called again; when the
  client no longer holds that answer, it answers `environment_client.answer_not_kept`: `unknown`,
  its effect ambiguous, whether the act can last or not, and Core settles it by looking. When Core asks what became of a command
  (`server.reconcile_command`), the client answers from what it kept, never by acting.
- **Recorded before it acts.** Before carrying a command out, the client keeps the mark that it was
  received, then its in-flight record. An act that can make a lasting change is carried out only
  once both are kept; when either cannot be, `perform` is not called and the command is answered
  `failed`, retryable and `unacted` (`environment_client.record_not_kept`), and the host hears why
  through `onError`. An act that cannot last still runs. So a lasting act whose answer is later
  lost always reads as received, never as `not_seen`.
- A command left without an answer, because the client stopped while carrying it out or its answer
  could not be sent, is reported as `environment_client.interrupted` the next time the client
  connects, and never made again: `unknown`, its effect ambiguous, whether the act can last or not,
  and Core settles it by looking. Give `storage`, a storage area that outlives the process, for this to
  hold across a restart; without it the client keeps this in memory.
- **Retirement.** Core tells a client that a command is settled for good with
  `server.retire_commands` (`{ commandIds }`). It does so once it has closed the command (its
  result taken, its reconcile answer taken, or its outcome called uncertain or timed out), and
  only for a client that declared it answers reconcile questions. The client keeps what it holds
  for a command, its received mark and its kept answer, until Core retires exactly that id, with no
  count or timer that lets one go sooner. A retirement goes only to a live ready session; Core
  keeps nothing for a client that is away. A client built before the message ignores it.
- **Acknowledgement.** Once the client has applied a retirement or a declaration it sends
  `client.commands_forgotten`: `{ retired, reporting }` for a retirement, where `reporting` names
  the retired commands still running here, or `{ declarationSessionId, reporting }` for a
  declaration, where `reporting` names every command running here. Either list also names a
  command whose result is still in the client's offline queue. A record left in flight is
  reported as interrupted before the acknowledgement. The client sends the acknowledgement after
  everything it queued before it (the connection's ordered send, `sendAfterQueued`), so a queued
  result reaches Core first and never arrives after Core has let its command go. Core keeps what
  it needs to file a late result until the client acknowledges without naming the command, or,
  when named, until that result arrives.
- **Declaration.** When a client's session becomes ready, before any command on it, Core sends
  `server.outstanding_commands` (`{ sessionId, commands: [{ commandId, sessionId }] }`): every
  earlier command it may still ask about, from its ledger as it stands then, with the session
  each was sent on. The client forgets what it kept from before that session and the declaration
  does not name, and never anything received on a session still open or a command still running.
  A payload the client cannot read is ignored whole, and so is a declaration whose `sessionId` is
  not the session its message came on, or names a session not open in this client. Where a declaration and a retirement race,
  the id is kept. This covers a client that was away when a command was retired, and a Core
  that restarted and lost track of its retirements.
- **Questions that name the command.** `server.reconcile_command` carries the command id and may carry
  the `sessionId` the command was sent on, and nothing else. Core asks only about a command it
  still has open. A client answers `not_seen` only for a command sent on a session its own
  storage recorded: it records each session it holds in the same storage area as the ids it
  received, so no mark on a recorded session means the command never came. A store that is new
  or was emptied vouches for nothing, and a session on which a command could not be recorded is
  no longer vouched for. Session records stay bounded against a Core that never declares: one
  that no open session, kept mark, in-flight record or latest declaration needs is dropped at the
  second new session after it was stored, which only turns a later `not_seen` into `unknown`. For any other command it answers `unknown`. Core takes no guess from
  that answer: whatever the command was sent as, its outcome stays unknown, and is settled by looking.
- `record(emit)` is called once at start, to report a person's own acts.

**Settling is the client's `settled` flag**, set in the view it sends. It is never a wait in Core.

**A client that leaves and comes back is one client.** A client that loses its connection in the
middle of a run comes back under a new session, and the run goes on there:

- **Live.** A call made while the client is away is refused as not ready (`environment.no_client`,
  nothing done), so Core's retries wait for it as for anything not ready yet, on a saved Flow's step as on
  a model's call; then the run works on the session the client came back on, from the view it shows there.
  An act a person approved before it left is refused there (`environment.client_changed`, nothing done).
  A command whose answer was lost is asked about where the client came back; a lasting one is never made
  twice, and its answer shows the view the client came back showing, never the last one of the session it
  left. Only a call that comes back to no client connected ends the round and makes the run wait for a
  person; a call is never refused before it is made because the client is away at that moment.
  A lasting act whose answer never came is a step of the drafted Flow whose effect is not known, never one
  that did not work, so a task whose act was that one still has a Flow; made again after a read showed it
  had not landed, the second is a copy of the first and the Flow does it once. A FluxNode's outputs list it
  among the acts that stood, said as one that may have landed, so the run can end with it.
  A node whose reading moved since the model was shown it is refused with the view as it now stands, and
  the same call sent once more is accepted, since it now names the node as shown.
- **In the recording.** The sessions are one line only where the recording proves it: each session's
  claim record names the same paired client and the same environment, and each ended before the next
  opened. A client's own id proves nothing. Sessions that are not proven one line are refused in plain
  words, and Core never takes the first of several. A session that was asked nothing joins the line when it is
  proven the same way, and is left out otherwise.
- **Offline.** The state engine plays the joined line in recorded order: what came on every session, and
  a lost answer as the run was told it. What the client showed on one session is never what it showed
  on the next. A call sent where the client came back, before it had shown anything there, was made
  nowhere the recording can say: there the recording does not cover the Flow
  (`client_view_not_recorded`), which is never a failure of the Flow. An act whose wait ran out with nothing
  from the client on what became of it is held as unanswered: the gateway's record of that wait says only
  that nothing is known, so an attempt carried on after it keeps a `cut` recording until it sends the act again.
- **The engine itself restarting.** However an engine stops under a run (its instance closed, its
  FluxNode runs closed first as `fluxiq dev` stops, or the process killed), the run waits for a person with
  its resume handle and the attempt it was working on. Closing is never a Stop: the attempt stops where it
  stands and is kept, unended. Resumed, that same attempt goes on with the client as it stands, so its account
  of what was done holds the acts made before the restart. It keeps one recording: a closed engine kept what
  the attempt had recorded, and the resume goes on from it, whole once the attempt reaches its result. A
  killed engine kept nothing of that part, so the one recording lacks its start and is `cut`, which the
  offline engine counts as not covered, never as a failure. A carried-on attempt cut off while its saved Flow
  ran never ended, so nothing says how far that Flow got: what was done by hand from there stands in for the
  saved steps it did again, matched from the end of the Flow back. A program following the run's events is
  told each event only once the run's record holding it is written, so the engine that comes back after a kill
  numbers the run's ending after every event the program read, and the program hears it.

## Testing without a device

`createTestEnvironmentClient(environment, { screens, start?, on })` is an in-memory client. It
shows recorded views by name (`screens`) and follows rules (`on`): an action on a node moves it
to another screen or answers data. It checks each screen against the definition when it is made.
It refuses what a real client would refuse: an undeclared action, parameters that do not fit, a
node that is not showing, and an action the node does not offer. Its refusals name a parameter or
a node's place in the screen, never a ref. Like the real client, it never sends a secret value.

A rule is `{ action, from?, target?, params?, to?, data?, error? }`. The first rule that fits
wins. `from` limits it to one screen, `target` matches the ref of any node parameter, and `params`
must match the other parameters exactly. `performed()` lists each action the client carried out,
and `screen()` names the one showing.

Nothing here calls a model provider. A test attaches the client to Core's own client gateway
(`attach({ send })`) the way a real client would connect, so the whole path from the model's
`core.run_node` call to the client's reply runs in process.
