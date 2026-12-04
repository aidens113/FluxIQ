# HTTP API

The FluxNode API is plain JSON over HTTP, with server-sent events for a run's progress.
`fluxiq dev` serves it on your machine, and a hosted, self-hosted or cloud server serves the same
API. The SDK is a thin client of it, so anything the SDK does you can do with any HTTP client.
The spec examples here use an Android environment; any other works the same way. `runtime` is the name the environment's
definition gives in [`defineEnvironment`](../guides/defining-an-environment.md).
[Connecting to servers](../examples/connecting-to-servers.md) shows how the SDK reaches each kind
of server and what each credential sends.

Base path: `/api/fluxnode/v1`. The version is in the path. A breaking change would be a new
version beside this one.

## Calling a local engine

An engine in open mode (no key) accepts a call only when all of these hold. Each one keeps a
program in a browser or on another machine from driving the engine on your computer.

- The call comes from this computer.
- The `Host` header is `localhost`, `127.0.0.1` or `[::1]`, with or without a port.
- There is no `Origin` header, and no cross-site `Sec-Fetch-Site`.
- A `FluxIQ-Client` header names the calling program. The SDK sends `sdk`. With curl, send any
  name, such as `curl`.
- A `POST` sends `Content-Type: application/json`.

No `Access-Control-*` header is ever sent, so code running in a browser cannot call it.

A request body is at most 1 MB.

## Calling any other server

A hosted, self-hosted or cloud server is reached over `https://` and wants a credential on every
call. The SDK sends it for you; with another HTTP client, send it yourself.

- A key or a paired client's token: `Authorization: Bearer <value>`.
- The panel's sign-in cookie, from code the panel serves: it goes by itself, and the call is
  made with credentials included.
- Always `FluxIQ-Client: <program name>`, as the SDK sends `sdk`.

Keep a token out of the address. See [authenticating](../guides/authenticating.md) for what each
credential may reach, and [connecting to servers](../examples/connecting-to-servers.md) for the SDK.

## Endpoints

| Method and path | Does |
| --- | --- |
| `POST /specs` | Register a FluxNode spec, or a data pipeline. |
| `POST /runs` | Start a run. |
| `GET /runs` | List runs, newest first. |
| `GET /runs/{runId}` | A run's state, and its result once it has ended. |
| `GET /runs/{runId}/events` | The run's events as server-sent events. |
| `POST /runs/{runId}/answers` | Answer an event that waits for your program. |
| `POST /runs/{runId}/stop` | Stop a run. |
| `GET /runs/{runId}/evidence` | What a run did: its events and result, and its attempt's trail, steps, runtime session and datasets with their rows. |
| `POST /fluxnodes/{name}/export` | Export a FluxNode's learned Flow, and optionally pin it. |
| `POST /flows/import` | Import an exported Flow under a FluxNode name, so its next run replays it. |
| `POST /flows/export` | Export an existing Flow of a home project by its id, whether or not it is any FluxNode's yet. |

A success answers `200` with a JSON body. A wrong method answers `405` with an `Allow`
header. An unknown path answers `404` with code `invalid_request`. A failure answers with
the [error body](#errors).

### POST /specs

Register a spec without running it. Give exactly one of `spec` and `pipeline`.

```json
{ "spec": { "name": "shop.price", "runtime": "android", "goal": "Read the price of {sku}.",
            "start": "com.example.shop", "inputs": { "type": "object", "properties": { "sku": { "type": "string" } }, "required": ["sku"] },
            "scope": { "apps": ["com.example.shop"], "acts": [] } } }
```

Response:

```json
{ "name": "shop.price", "specHash": "9f2c...64 hex", "flowPath": "nodes/shop/price", "created": true }
```

`created` is false when this name and hash were already registered. `previousSpecHash` is
present when the name's latest hash was different, which means a new learned Flow starts.

### POST /runs

Start a run. Give exactly one of `spec`, `name`, `resumeHandle`, `pipeline` and `flow`.

| Field | Meaning |
| --- | --- |
| `spec` | The FluxNode itself. Registered on the way if it is new. |
| `name` | A registered FluxNode, at its latest spec, or at `specHash`. |
| `specHash` | Picks a version of a registered `name`. Needs `name`. 64 lowercase hex characters. |
| `resumeHandle` | Continues a `budget_out` or `waiting_for_person` run, or one a person stopped. 16 to 512 of `A-Z a-z 0-9 . _ ~ -`. |
| `addBudgetUsd` | Dollars added to the budget of the run `resumeHandle` continues. Only with `resumeHandle`. The budget cannot go above $100,000. |
| `secretInputs` | Secret inputs given again, as a JSON object, to carry on a run the engine read back after a restart. Only with `resumeHandle`. See [secret inputs after a restart](../guides/runs-and-people.md#secret-inputs-after-a-restart). |
| `context` | Where and for whom the run happens: home project, an existing Flow there to run as (`flowId`), task identity, the one question at start, chat thread, recordings, processing, humanness, the client session it acts in, the client's offline settings. Not allowed with `pipeline`. See [runs, people and home projects](../guides/runs-and-people.md#a-runs-context) and [binding a run to an existing Flow](#binding-a-run-to-an-existing-flow). |
| `pipeline` | A data pipeline. Registered on the way if it is new. |
| `flow` | `{ "flowId": "...", "start": "..." }`: an existing Flow of `context.home`, run as its FluxNode. Needs `context.home`; takes no `context.flowId`. See [running an existing Flow](#running-an-existing-flow). |
| `inputs` | The run's inputs, a JSON object. Checked against the spec. Not allowed with `resumeHandle`. |
| `options` | [Options](options.md) for this run. Not allowed with `resumeHandle`. |
| `overrides` | [Overrides](overrides.md) for this run. Not allowed with `resumeHandle`. |
| `correlationId` | Ties separate runs together. 1 to 128 of `A-Z a-z 0-9 . _ : -`. |
| `idempotencyKey` | Same key and same request returns the same run. Same characters. |

The answer comes back at once, usually with `state: "running"`. The run goes on after the call.

```json
{
  "runId": "fnr-5b0c...",
  "name": "shop.price",
  "specHash": "9f2c...",
  "state": "running",
  "startedAt": 1762800000000,
  "eventsPath": "/api/fluxnode/v1/runs/fnr-5b0c.../events",
  "cost": { "calls": 0, "tokens": 0, "usd": 0 }
}
```

A repeated `idempotencyKey` with the same request answers the run it started, which may have
ended. With a different request it answers `idempotency_conflict`. Each person's keys are their own.

A run outlives the call that started it. An engine with a data directory keeps every run's record
in the project its Flow lives in, so a restart keeps its state, events, idempotency key and resume
handle; one with no data directory keeps them in memory only. See
[runs, people and home projects](../guides/runs-and-people.md#runs-survive-a-restart).

A person sees only the runs they started; any other run answers `unknown_run`.

#### Running an existing Flow

`flow: { flowId }` with `context.home` runs that Flow as its FluxNode. The engine resolves which FluxNode it is, the
same way for every client (the panel's Run, a client's own list of automations, the chat):

- a Flow whose metadata says its FluxNode (`fluxNode.spec`) runs as that FluxNode, which must live in this Flow;
- a Flow that says none is registered from its generation goal and the start its task kept, else `flow.start`, under
  the name the chat gives those words (`chat.` and 40 hex characters), in the runtime the project's environment names,
  and bound to this Flow, whose metadata then says so;
- the task identity is `context.taskIdentity` when given, else `spec` where a run of the spec saved the Flow's learned
  steps, else `words`, so what the chat, the panel or a program saved replays.

Refused with `invalid_request`, issue `/flow/flowId` code `run_flow.not_runnable`, before anything is made, when no
Flow with that id is in the home project (a Flow of another project is not found there), it is a read-only legacy task
or routine, it is a pipeline's, its FluxNode lives in another Flow there, it has no goal, it keeps no start and none is
given, or the project's environment names no runtime. `flow` with no `context.home` answers
`run_request.flow_without_home`; with `context.flowId` too, `run_request.flow_named_twice`.

#### Binding a run to an existing Flow

`context.flowId` names an existing Flow in the project `context.home` names, and the run's FluxNode is filed under
that Flow instead of one of its own, so a Flow made in the panel runs as itself. The Flow's metadata then says which
FluxNode it is (`fluxNode`: name, spec hash, path and spec), and later runs by `name` replay it.
`context.flowId` needs `context.home` (`run_request.flow_without_home`). The run is refused with `invalid_request`,
issue `/context/flowId` code `run_context.flow_not_bound`, before anything is made, when:

- no Flow with that id is in the home project (a Flow of another project is not found there);
- the Flow is a read-only legacy task or routine;
- the Flow is another FluxNode's, or a pipeline's;
- the FluxNode's name already lives in another Flow of the home project, or a run by `name` names a Flow its FluxNode
  does not live in.

### GET /runs

Query parameters, all optional.

| Parameter | Meaning |
| --- | --- |
| `name` | Only this FluxNode. |
| `state` | `running`, `achieved`, `budget_out`, `stopped`, `waiting_for_person` or `failed`. |
| `correlationId` | Only runs with this id. |
| `limit` | 1 to 200. Default 50. |
| `cursor` | The `nextCursor` of the last page. |

```json
{ "runs": [ { "runId": "fnr-5b0c...", "name": "shop.price", "state": "achieved", "startedAt": 1762800000000,
              "endedAt": 1762800004200, "path": "replayed", "cost": { "calls": 0, "tokens": 0, "usd": 0 } } ],
  "nextCursor": "abc123" }
```

### GET /runs/{runId}

The run's state. Once it has ended, `result` is present, and `state` equals `result.status`.

| Field | Meaning |
| --- | --- |
| `runId`, `name`, `specHash` | The run and the FluxNode it ran. A pipeline has no spec hash. |
| `state` | `running`, or one of the five endings. |
| `startedAt` | Epoch milliseconds. |
| `eventsPath` | Where the events stream from. |
| `cost` | What it has spent so far. |
| `waitingEventIds` | The oldest events that wait for your answer, at most 64. |
| `waitingCount` | How many events wait in all; more than the ids listed when more than 64 do. |
| `correlationId` | Echoed. |
| `result` | Present exactly when the run has ended. |

### The result

| Field | Meaning |
| --- | --- |
| `runId`, `name`, `specHash` | As above. |
| `flowId`, `flowPath` | The Flow it used or began. |
| `status` | `achieved`, `budget_out`, `stopped`, `waiting_for_person` or `failed`. A person's Stop stays `stopped`, and a spent budget stays `budget_out`. |
| `outputs` | What it produced. Typed by your `outputs` when declared. |
| `outputsType` | The type Core inferred, when you declared none. |
| `verdict` | `{ label, by?, reason? }`. `label` is `confirmed`, `refuted` or `unverified`. `by` is `type`, `check` or `judge`, present exactly when the label is `confirmed` or `refuted`. A `refuted` verdict has a `reason`. An `achieved` run is never `refuted`. |
| `path` | `replayed`, `repaired` or `explored`. |
| `cost` | `{ calls, tokens, usd }`. A replay that passes its check makes no call. |
| `timings` | `{ startedAt, endedAt, durationMs }`. |
| `resumeHandle` | Present for `budget_out` and `waiting_for_person`, and for a `stopped` run a person stopped; never otherwise. |
| `waitingFor` | What a person must do. Present exactly when the run waits for a person. |
| `waitingReason` | With `waiting_for_person`: `setup` when something must be set up before the run can start (such as a model key), `client` when no client for its runtime is connected, `person` otherwise. |
| `secretInputsNeeded` | The inputs to give again as `secretInputs` to carry the run on, as a list of `{ name, takes }`. `takes` is `text` (the text as it is) or `json` (a JSON value). Present only with a `resumeHandle`, on a run the engine read back after a restart. See [secret inputs after a restart](../guides/runs-and-people.md#secret-inputs-after-a-restart). |
| `endingCode` | Present exactly when the run is `failed`, and says why: `offline_engine_failed` (the Flow has recordings and the offline engine could not run it on them), `pipeline_failed` (a pipeline step could not go on) or `run_failed` (Core could not carry the run out). |
| `endingCause` | Present exactly when the run is `failed`: the cause in plain words, for a person to read. A `failed` run has nothing to resume. |
| `projectId`, `attemptId` | The project the run's Flow lives in, and the attempt it ran as when it ran one. |
| `offline` | What the offline engine did: `ran`, `verdict`, `passed`, `failed`, `notCovered`, a `note` when it did not run, and `settings` (`recordings`, `offlineEngine`, each `{ value, setBy }`). See [the offline engine](../guides/runs-and-people.md#the-offline-engine). |
| `lineage` | Where output values came from. At most 1000 entries. |
| `datasets` | Datasets the run stored. At most 200, one per step of a pipeline. |
| `correlationId` | Echoed. |
| `overridesDigest` | The digest of the run's overrides. Present only when it had any. |
| `pinned` | Present when the FluxNode is pinned: `flowVersion` and `stepsDigest` of the version replayed, and `held` (`code`, `message`, `proposal`) when the run's change was held as a proposal. |

### GET /runs/{runId}/events

A stream of server-sent events. Each frame:

```
id: 3
event: step
data: {"type":"step","runId":"fnr-5b0c...","seq":3,"at":1762800001000,"flowId":"...","stepId":"...","label":"Open the product","state":"started"}

```

- `id` is the event's `seq`, which rises by one from 1.
- `event` is the event's `type`.
- A quiet stream sends a keep-alive comment line every 15 seconds.
- The stream closes after the `ended` event.
- To reconnect, send `Last-Event-ID: <seq>`, or add `?after=<seq>`. You get every event after it.

Every event has `runId`, `seq` and `at` (epoch milliseconds).

| Type | Extra fields | Waits for you? |
| --- | --- | --- |
| `step` | `flowId`, `stepId`, `label`, `state` (`started`, `succeeded`, `retrying`, `failed`, `skipped`), `attempt?` | No |
| `person_needed` | `eventId`, `need` (`sign_in`, `human_check`, `confirm`, `other`), `reason`, `waitUntil?` | Yes: `person_answer` |
| `check_needed` | `eventId`, `outputs`, `inputs` | Yes: `check_answer` |
| `transform_needed` | `eventId`, `stepId`, `callback`, `records` (at most 1000) | Yes: `transform_answer` |
| `cost` | `cost`, `budgetUsd` | No |
| `ended` | `result` | No. The last event of every run. |

A step that is `failed` is retried or worked around. A failed step does not end the run. A run ends `failed` only for the three reasons its `endingCode` names (see [the result](#the-result)).

If a `person_needed` event is not answered by `waitUntil`, the run ends `waiting_for_person`
with a resume handle. That holds while it explores and while it runs its saved Flow: nobody answering
fails no step, and a permission question nobody answers allows nothing. The default wait is 10 minutes. Set `deadlines.personWaitMs` to change it.

### POST /runs/{runId}/answers

Answer an event that waits. The body is one of:

```json
{ "type": "check_answer", "eventId": "fnr-5b0c....e1", "pass": true }
{ "type": "check_answer", "eventId": "fnr-5b0c....e1", "pass": false, "reason": "Two listings share a title." }
{ "type": "person_answer", "eventId": "fnr-5b0c....e2", "outcome": "done" }
{ "type": "transform_answer", "eventId": "fnr-5b0c....e3", "records": [ { "sku": "a-1" } ] }
```

- A failed check must give a `reason`. It goes back into the run as a "no" to fix. A passed check gives none.
- `person_answer` has `outcome` `done` or `declined`, and an optional `note`.
- `transform_answer` has exactly one of `records` and `error`.

Response: `{ "accepted": true }`. The answer must match the event's kind and id
(`answer_mismatch`, `unknown_event`). An event is answered once (`event_already_answered`).
An ended run takes no answers (`run_ended`). A stop or an end settles every open wait with no
answer, so a check nobody answers sends the run round again, or parks it.

The SDK answers `check_needed` and `transform_needed` for you, and `person_needed` when you
pass `onPersonNeeded`.

### POST /runs/{runId}/stop

Body: `{}` or `{ "reason": "..." }` (an empty body is `{}`). The run ends `stopped` with what it
has: its attempt, what that cost, and the verdict of a result already confirmed. The answer waits up to 30 seconds for the run to end, then returns its state. A run that
already ended answers `run_ended`. A run a person stopped carries a `resumeHandle`, so it can be
carried on; a program's Stop leaves none.

### GET /runs/{runId}/evidence

What a run did, read from what the engine already keeps for it; nothing is recorded for it. A person reads only their
own runs; any other run answers `unknown_run`.

| Field | Meaning |
| --- | --- |
| `runId`, `name`, `specHash`, `state`, `startedAt`, `cost` | The run, as `GET /runs/{runId}` reports it. |
| `projectId`, `flowId` | The project and Flow its attempt worked in. |
| `result` | The run's result. Present exactly when the run has ended. |
| `events` | Every event the run told, oldest first: steps with their state, activity, offline engine, questions, cost, and `ended`. |
| `attempts` | What each attempt did (below). Empty while the run is going, for a run stopped before its attempt began, and for a pipeline, whose map steps are runs of their own. |
| `gaps` | Each part the engine could not read: `part` (`attempt`, `session`, `actions`, `runtime_events`, `datasets`), `attemptId`, and `reason`. Never left out silently. |

Each attempt:

| Field | Meaning |
| --- | --- |
| `attemptId`, `flowId`, `ordinal` | The attempt, the Flow it worked in, and which attempt at the task it was. |
| `route`, `path` | How it went: `explore`, `run_flow`, `run_flow_then_repair` or `run_flow_then_explore`, and the same as a result's `path`. |
| `status`, `waitingFor` | `working`, `waiting_for_person`, `achieved`, `budget_out` or `stopped_by_person`, and what a waiting attempt waits for. |
| `startedFrom` | The saved steps a later attempt began from: `route` (`use` or `repair`), `attemptId`, `stepsDigest`. |
| `spend`, `budgetUsd` | Model calls, input and output tokens, billed dollars and milliseconds, and its purse. |
| `liveSteps`, `simulation`, `loopsCaught` | Steps taken on the real environment, the offline engine's verdict, and the repeats caught. |
| `sessionRunId` | The runtime session it ran under. |
| `candidateId`, `draftKept`, `replay` | The draft it saved, or why it has none, and how a replay of the saved Flow was checked. |
| `trail` | Every call its rounds sent and every step a saved Flow's run made, in order, each with what it did and its outcome, as the attempt keeps them for its judge. Empty where the environment keeps none. |
| `steps`, `tried`, `taskResult` | The steps it wrote, what it tried, and its result as the attempt keeps it (rows reference and lasting acts). |
| `runDetail`, `actions`, `runtimeEvents` | The session's run detail (summary, action attempts, recovery attempts, interventions, route decisions), every action record, and every runtime event. |
| `flowRuns` | The saved Flow's runs inside the attempt, oldest first; empty where it ran none. Each: `sessionRunId` (its own session: the run id of the attempt's segment that made it, with `.flow-run`), `segmentRunId` (that segment's run id), `runDetail`, `actions` and `runtimeEvents`. They are found whichever segment the attempt is on now: a carry-on opens a new segment, while the saved Flow runs in the segment that opened the attempt. The engine records each run as a run of the Flow, its trace included, so each action record names its node (`nodeId`), its action (`definitionId`), its outcome and route, and, where the engine traced them, the rung a retry or a held state took, its readiness, how its target was found and what recovery did; the run detail holds the recovery attempts and interventions. A press that failed is there exactly as one that succeeded, each retry included, and stays there when the attempt goes on to repair the Flow: the session of a run that stopped at it is `failed` although the attempt is achieved. The attempt's own `runDetail` holds no presses: what the model did by hand is in `steps`, `tried` and `trail`. |
| `datasets` | Every dataset the session stored: `datasetId`, `runId`, `recordCount`, `summary`, its stored `schema` (every field it declares, so a field no row holds can still be restored), and `rows`, all of them, read page by page in the reader's view (the answer's rows once the dataset is processed, else the collected rows). Evidence is a read, like `GET /runs/{runId}`: it writes no `exported` audit event. |

The records the engine keeps (`steps`, `tried`, `taskResult`, `trail`, `runDetail`, `actions`, `runtimeEvents`, each of
`flowRuns`' parts, a dataset's `summary`, `schema` and `rows`) are JSON objects as the engine stored them; the fields around them are typed.

### POST /fluxnodes/{name}/export

Body: `{ "specHash": "...", "pin": true, "proposal": "...", "home": { "projectId": "..." } }`, all optional. `home` is the
project the FluxNode lives in, as a run's `context.home` names it (absent, the owner project); a home that does not
exist answers `invalid_request`, and a name not registered there `unknown_fluxnode`. `pin` defaults to
false. `proposal` is valid only with `pin: true` and adopts that waiting proposal. With `pin: true`
and no `proposal`, the newest waiting proposal is adopted. With none waiting, the pinned version is
kept, or on a first pin the learned Flow is pinned.

The answer is the learned Flow as a reviewable document:

| Field | Meaning |
| --- | --- |
| `format` | Always `"fluxiq.fluxnode-flow"`. |
| `formatVersion` | Always `1`. |
| `name`, `specHash` | The FluxNode and spec it serves. |
| `flowId`, `flowPath`, `flowVersion` | The Flow's identity and version. Versions are numbered by the order they were first pinned; a version never pinned shows as the next number. |
| `stepsDigest` | The version's identity: the digest of the steps a replay runs. |
| `proposals` | Changes a pinned FluxNode's runs held, oldest first: `proposalId`, `flowId`, `stepsDigest`, `runId`, `path`, `proposedAt`. Absent when none wait. |
| `pinned` | Whether this version is now pinned. |
| `exportedAt` | Epoch milliseconds. |
| `flow` | The Flow document as it is stored (`flow.artifact`, whose `metadata.fluxNode.spec` is the spec), with `flow.saved` (the steps of this version), `flow.processing` (the data declaration they were written for, when the task has one) and `flow.proposals` (each waiting proposal's steps, by `proposalId`). |

`fluxiq pin <name>` calls this with `pin: true` and writes the answer to
`fluxiq/pinned/<name>.flow.json` (`--proposal <id>` adopts a named proposal). A pinned FluxNode
replays exactly the pinned version. A run's repair or exploration is held as a proposal
(`result.pinned.held`, code `fluxnode.pinned_change_held`) until you pin again. See
[pinning](../guides/pinning.md).

### POST /flows/export

Exports an existing Flow of a home project by its id, whether or not it is any FluxNode's yet: what a client cloning a
Flow into another project needs. Body: `{ "flowId": "...", "home": { "projectId": "..." }, "start": "..." }`; `start`
is optional, and used only for a Flow whose task keeps no start of its own. The answer is the same document
`POST /fluxnodes/{name}/export` gives, so `POST /flows/import` takes it unchanged.

- **Its FluxNode** is the one a run of `flow` would run (see [running an existing Flow](#running-an-existing-flow)):
  the Flow's own, or the one its goal and start name. It is resolved without registering anything; an export changes
  nothing. The spec is written into the exported copy's `flow.artifact.metadata.fluxNode`, never into the Flow itself.
- **Its steps:** where the Flow's FluxNode is registered and has learned a Flow, the export is exactly the export by its
  name. Otherwise they are the learned Flow of the task the Flow holds, the newest where several tasks live under it,
  with that task's data declaration in `flow.processing`. A Flow nothing has learned exports with no `flow.saved`, and
  an import refuses it.
- **Refusals:** `invalid_request`, issue `/flow/flowId` code `run_flow.not_runnable`, as for a run of `flow`: the Flow
  is not in the home project, is read-only, is a pipeline's, or its FluxNode lives in another Flow; it has no goal; it
  keeps no start and none is given; or the project's environment names no runtime. A home that does not exist answers
  `invalid_request`. There is no `pin` here: pin a FluxNode by its name.

### POST /flows/import

Takes an export from `POST /fluxnodes/{name}/export`, from this engine or another, into a project here under a
FluxNode name, so that FluxNode's next run replays the export's steps instead of exploring. Nothing runs and no model is
asked.

| Field | Meaning |
| --- | --- |
| `flow` | The export, as `POST /fluxnodes/{name}/export` answered it. |
| `name` | The FluxNode name to file it under. Absent, the export's own. |
| `home` | `{ "projectId": "..." }`, the project it goes into. Absent, the owner project "FluxNodes". The project must exist. |
| `replace` | `false` by default. A name already registered there with another spec is refused unless this is `true`, which registers the imported spec under the name in its place. |

Response:

```json
{ "name": "shop.price-copy", "specHash": "4c1d...64 hex", "projectId": "p_2", "flowId": "flow.7a...", "flowPath": "nodes/shop/price-copy",
  "stepsDigest": "71b5...64 hex", "created": true }
```

`stepsDigest` names the steps the next run replays: taken, as the engine takes it when it saves a Flow, over the steps
the Flow proposes (not the opening looks kept beside them), and equal to the export's `stepsDigest`, so the source, the
import, the replay and a later export name one version. `previousSpecHash` is present when
`replace` took the name from another spec. The spec is the one the export's Flow carries, renamed to `name`; its hash
must be the export's `specHash`. Refused with `invalid_request` and an issue when:

- the export carries no spec (`import_flow.no_spec`), or its spec does not hash to `specHash` (`import_flow.spec_hash_mismatch`);
- it is a pipeline's Flow (`import_flow.pipeline`); register the pipeline instead;
- it holds no learned steps (`import_flow.no_steps`), or its steps are not the version it names (`import_flow.steps_mismatch`);
- its data declaration cannot be read (`import_flow.processing`);
- the name is a pipeline's, is registered with another spec and `replace` is not `true`, or is pinned at the same spec (`import_flow.name_taken`).

The next run of that name replays the steps when they still fit together on the environment as it stands, and repairs
from them when they do not. Run it with `context.home` set to the same project.

## Starting a run with curl

```bash
curl -s http://127.0.0.1:3000/api/fluxnode/v1/runs \
  -H "Content-Type: application/json" \
  -H "FluxIQ-Client: curl" \
  -d '{ "name": "shop.price", "inputs": { "sku": "A1" }, "options": { "budgetUsd": 0.5 }, "overrides": { "judgeCriteria": ["The price includes the currency."] } }'
```

See [per-run overrides over HTTP](../examples/per-run-overrides-http.md) for a full walk through.

## Errors

Every failure answers with this body and the status below.

```json
{ "error": { "code": "invalid_request", "message": "The request body was not valid.",
             "issues": [ { "path": "/overrides/prompts/core.output_rules", "code": "overrides.section_locked", "message": "..." } ] } }
```

`issues` (at most 200) appears only when it applies. Each issue has a JSON
Pointer `path`, a `code` and a `message`.

| Code | Status |
| --- | --- |
| `invalid_request`, `invalid_spec`, `invalid_inputs` | 400 |
| `unauthenticated` | 401 |
| `forbidden` | 403 |
| `unknown_fluxnode`, `unknown_spec_hash`, `unknown_run`, `unknown_event` | 404 |
| `event_already_answered`, `answer_mismatch`, `run_ended`, `idempotency_conflict` | 409 |
| `internal` | 500 |

Each code is explained in [errors](errors.md).

A body whose `spec` fails validation answers `invalid_spec` with `issues`, each under `/spec`. Any
other body that fails validation answers `invalid_request` with `issues`. A body that parses but
whose inputs do not fit the FluxNode answers `invalid_inputs`.

## The paths in code

```ts
import { FLUXNODE_API_PATHS, fluxNodeApiPath } from "@fluxiq/contracts/fluxnode";

FLUXNODE_API_PATHS.runs; // "/api/fluxnode/v1/runs"
fluxNodeApiPath("run", { runId: "fnr-5b0c" }); // "/api/fluxnode/v1/runs/fnr-5b0c"
```
