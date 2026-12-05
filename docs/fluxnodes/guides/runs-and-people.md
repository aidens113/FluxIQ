# Runs, people and home projects

A FluxNode run is the one way to have FluxIQ do a task. A program declares a FluxNode and runs
it; a person's request from a chat becomes a FluxNode run too, started as that person. This page
covers what Core's FluxNode service does for those runs: who a run belongs to, where its Flow
lives, what a run's `context` carries, how runs survive a restart, and how a person stops, carries
on and takes over a run.

## Who is calling

Every call to the FluxNode service names its caller.

| Caller | Sees and controls | Model calls paid by |
| --- | --- | --- |
| The local owner (open mode) | Every run | The engine's own caller |
| A person, through a panel session, a paired client or an API key | Only the runs they started | That person's own key, through their signed-in session |

A person who asks about a run someone else started gets `unknown_run`, the same answer as for a run
that does not exist. That holds for reading a run, its events, answering it, stopping it, taking it
over, resuming it and listing runs. Each person's `idempotencyKey` values are their own: two people
who pick the same key never meet each other's run.

## Where the Flow lives

Without a home, a FluxNode's Flow lives in the owner project "FluxNodes", one Flow per name and spec
hash, as before.

A run that names a home project (`context.home.projectId`) keeps its Flow in that project, beside
the Flows the person's chat made there:

- The project must exist. A run naming one that does not is refused before anything is made.
- There is one Flow per name. A new spec under a known name is the same Flow, saying the new spec.
- The goal is saved as the Flow's generation goal, the same instruction the chat writes, so the
  task's words are the same whichever way it was asked.
- A name met there for the first time, on a run keyed by its words, takes the Flow the task already
  lives under in that project (the Flow the chat saved for the same words and start), when that Flow
  is no other FluxNode's. What that task learned is then used, and a replay makes no model call.

## A run's `context`

`context` is part of `POST /runs` ([HTTP API](../reference/http-api.md#post-runs)). None of it is in
the spec hash. It is not allowed with a pipeline. A resumed run keeps the first run's context.

| Field | What Core does with it |
| --- | --- |
| `home` | The project the Flow lives in (above). |
| `taskIdentity` | `words` names the task by its words and the start's origin, as the chat does, instead of by name and spec hash. A saved chat Flow then replays with no model call. `spec` (or absent) is the usual FluxNode key. |
| `confirmActs` | `at_start` asks the one permission question when the run starts, as the chat does. The spec's act classes are the classes asked about, nothing lasting is allowed until the person answers, and the question arrives as a `person_needed` event with `need: "confirm"`. Answering `done` allows them. If nobody answers in time, nothing is allowed and nothing is done: the run ends `waiting_for_person`, and a resume asks again. The spec's `scope` still limits the run: its `sites` or `apps`, and which classes may be allowed at all. Without `confirmActs`, the spec's `scope` is the standing grant and nothing is asked. |
| `conversationId` | Notes the chat thread as holding the run's Flow, so the thread lists the attempt. A note that could not be written is told as a failed `step` event; the run goes on. |
| `evidence.recordingIds` | Recordings linked to the goal as supporting evidence: the model reads them beside the goal when the run explores. Each must be finished and described, and in the project the Flow lives in: the home project, or with no home the FluxNodes project, where a local engine keeps a client's own recording ([recording what a person does](defining-an-environment.md#6-record-what-a-person-does)). A person's recordings need a home. Otherwise the run is refused before anything is made. |
| `processing` | The client's data-processing description, passed to the attempt as the chat passes it. One Core cannot read is refused. |
| `interpretationSpend` | What reading the request already cost (`usd`, `calls`), passed to the attempt as the chat passes it. |
| `humanness` | The run's starting humanness, a whole number from 0 to 100. Absent, a person's run starts from that person's stored level. |
| `clientSessionId` | The connected client the run acts in: its steps go to that session only. It is the client gateway's session id, the part after `client-gateway:` in a paired client's signed-in session. A chat in a paired client sends its own; the SDK sends one only when its caller puts it in `context`. |
| `clientSettings` | The client's own values for `recordings` and `offlineEngine` (see [The offline engine](#the-offline-engine)). |

## Which client a run acts in

Every call to the service says which way the person came in (`via`): `panel_session`, `paired_client` or `api_key`. A key acts with the person's own role, as their sign-in does.

A run's steps go only to connected clients it may use:

- with `clientSessionId`, to that session and no other;
- for a person's run, only to sessions that person paired, never another person's, even when the other is
  newer, and never to a named session that is someone else's;
- with neither, as before: the newest ready client that can do the step.

A step with no session it may use is refused, never sent elsewhere. A run whose runtime has no client
connected at all waits for the person to connect one (below).

## The offline engine

Every FluxNode result has an `offline` block: whether the offline engine ran, how its last pass went
(`verdict`, `passed`, `failed`, `notCovered`), a `note` saying plainly why it did not run when it did not,
and the two settings, `recordings` and `offlineEngine`, each with its `value` and the level that set it
(`setBy`: `default`, `server`, `workspace`, `project`, `client`, `fluxnode` or `run`). The run brings three of
those levels: the client's `context.clientSettings`, the spec's `options`, and the run's own `options`.

## How runs end, and carrying on

The five endings are described in the [README](../README.md#how-a-run-ends). What is new:

- **Something needs setting up first.** When the attempt cannot start (for example no model key is
  configured), the run ends `waiting_for_person` with `waitingReason: "setup"` and `waitingFor`
  saying what to do, in the same words the chat shows. Once it is set up, resume it with its
  `resumeHandle`. Every other wait, but the next one, has `waitingReason: "person"`.
- **No client is connected.** A runtime that sees and acts through clients has nothing to see or act
  through while none of them is connected, so the run ends `waiting_for_person` with
  `waitingReason: "client"`, and `waitingFor` names what to connect in the environment's own words
  ("Connect a Kiosk client, then carry this on."). It waits before it does anything when none is
  connected at its start, and part way when its client goes: no model is asked while none is connected.
  What it did and found is kept, and an act the client took with it keeps its own record, so one that may
  have landed is never pressed again blind. Connect the client, then resume it with its `resumeHandle`:
  the same attempt goes on, and one that had not begun replays its saved Flow as it would have. Resumed
  while none is connected, it waits again and spends nothing. A client that drops and comes back before
  a step's retries are used up interrupts nothing. A saved Flow with no step that acts through the client
  never waits for one.
- **A person's Stop can be carried on.** A run a person stopped ends `stopped` with a
  `resumeHandle`. A program's Stop, a timeout and an engine shutting down leave none.
- **A stopped run keeps what it did.** Whenever the Stop comes, the result has the attempt, its steps
  and what its calls cost. A result that had already been confirmed stays confirmed on the `stopped`
  run, and carrying it on finishes what the Stop cut short.
- **More budget on resume.** `POST /runs` with `resumeHandle` and `addBudgetUsd` continues the run
  with its budget raised by that much. The budget cannot go above $100,000.
- **A resume carries the same attempt on.** Where the run ended with an attempt (its result names
  `attemptId`), resuming it goes on with that attempt: the same id, act record, steps and rows,
  with a purse of what it had left plus `addBudgetUsd`, never a fresh run's whole budget. A resumed
  run that stops or waits again before its attempt goes on still names that attempt, with what it
  spent and found so far, so the next resume carries the same one on. A run
  whose budget ran out needs some budget added. A resume that cannot carry the attempt on is
  refused `invalid_request` in plain words, with an issue at `/resumeHandle` saying why, and
  nothing starts. [Chat runs](chat-runs.md#run-again-and-carry-on) lists the reasons.
- **Where it happened.** A result names `projectId`, the project the run's Flow lives in, and
  `attemptId`, the attempt it ran as, when it ran one.

## Runs survive a restart

Every run's record is written to the project its Flow lives in as it starts, as it tells events
and as it ends. An engine with a data directory reads them back when it starts, so after a restart:

- `GET /runs/{runId}`, its events and `GET /runs` answer as before;
- a repeated `idempotencyKey` answers the run it started;
- a resume handle still continues its run.

A run the engine stopped under (it was working when the process ended) reads back as
`waiting_for_person`, saying Core restarted, with a resume handle: carrying it on continues its act
record, so an act that may have landed is never pressed again.

When the engine closes on purpose, it stops each task it is working on where it stands rather than
leaving it running behind it. A call already sent to your client is no longer waited for, so closing
finishes even when a client has gone away, and that call is recorded as one that may have landed,
since nothing can say whether it did. The task's row and act record are written before closing
finishes, and the task waits to be carried on, as above.

A record that cannot be read makes the service answer `internal` until it is repaired, rather than
leaving a run out. An engine with no data directory keeps run records in memory only.

### Secret inputs after a restart

A secret input's value is never written to the record. A run with secret inputs reads back and
lists as it was, and is carried on like any other once they are given again: resume it with
`POST /runs` `{ resumeHandle, secretInputs }`, or `fluxiq.resume(node, handle, { secretInputs })` in
the SDK. A run that waits for a person, one the engine stopped under included, says in `waitingFor`
that its secret inputs are needed again. Every run that can be carried on, one whose budget ran out or
that a person stopped included, lists them in its result:

```json
"secretInputsNeeded": [{ "name": "password", "takes": "text" }, { "name": "rows", "takes": "json" }]
```

`takes` is `text` where the input is text, given as it is, and `json` where it is any other value.

The chat and the panel ask for exactly those inputs, in masked fields, and carry the run on with them.
In the panel they are on the Flow's Run view, in the Flow editor, and on the Runs page. What a person
types goes into that one request and is kept nowhere: not in storage, a log, a message or the page. A
refused answer says what is wrong and leaves the fields empty.

- **Without them** the resume is refused in those same words (`invalid_request`, issue
  `resume.secret_inputs_needed` at `/secretInputs`), and the run keeps waiting.
- **What to give.** Every input the record withheld something in, and no other
  (`resume.secret_input_missing`, `resume.secret_input_unknown`): the secret inputs, any other input
  that held a secret's text, and the input a pipeline's secrets were read from, such as its rows.
  Each is given as it was when the run started (`resume.secret_input_changed`); only the secret
  values themselves may differ. They are then checked as a new run's inputs are.
- **What it does.** The resume goes on with the same task and act scope, and the same attempt where
  the run's result names one, so an act that may have landed is not pressed again blind. Its own
  record withholds the secrets again, so after another restart it waits for them too.
- **A repeat** with the same `idempotencyKey` is the run the first one started. The key never
  compares a secret's value.
- **A run the engine still holds** takes no `secretInputs` (`resume.secret_inputs_kept`).

## Taking over a run

Core's FluxNode service has `control(caller, runId, { action })`. `take_over` holds the run at its
next step so the person can use the screen; `hand_back` lets it go on after their own steps. It works
on the run's live session, as the panel's Take over and Hand back do. When the run is not at a step
that can be held (it is exploring, or waiting on a question), nothing is held and the answer says
so with `invalid_request`. A run that has ended answers `run_ended`.

No clock ends a held run. What a clock can end is the place it holds, where other runs may be waiting
for it:

- **On this computer, for one person** (the `local` profile, with no managed browsers), a held run
  keeps its place until it is handed back or stopped. The screen is the person's own, and nobody else
  waits for it.
- **On a server people share, or with managed browsers**, a held run keeps its place for 15 minutes,
  unless the host sets another time (`heldAllowanceMs` of the pool, `heldRunAllowanceMs` of the
  service). The run is then set aside: its browser and its place go to the next run waiting, and it
  ends `waiting_for_person` with `waitingReason: "person"`, plain words in `waitingFor` and a
  `resumeHandle`. Everything it did is kept, its recording and its act record included.

A run that waits for your answer holds a place too, so on such a server a question nobody answers
gives the place back in the same way, once the run has waited as long as a held run may. This holds
however long `deadlines.personWaitMs` is: that setting says how long one question stands, and the
host says how long the place is kept for it. The time of one unanswered question after another adds
up, and your answer starts it again. The run ends `waiting_for_person` with its `resumeHandle`, and
nothing it did is lost. On a local engine `personWaitMs` is the only time a question has. A question whose
own time is out first ends the run the same way, saying what it waits for.

Resuming a run that was set aside carries the same attempt on, from how things stand then: an act
that landed, or may have, is never pressed again blind. `hand_back` on such a run answers `run_ended`
and says to resume it. Stop and shutdown let a held run's place go at once.

## Checks at admission

- A spec handed to the service in process is checked as the contract checks one. One the contract refuses
  (a required field gone, such as `runtime`) is refused `invalid_spec` before it is registered or hashed.
- A fresh engine's first reads (`GET /runs`, `GET /runs/{runId}`) make nothing: the owner project "FluxNodes"
  is made when the first run or registration needs it.

## The runtime a run uses

A spec's `runtime` selects the environment the run works in from the engine's registry of
runtimes, on every call the run makes, a resume's included. A runtime nothing serves is refused
with `invalid_request` before anything is made. An engine with nothing registered for a runtime
runs it in its own bound environment, as before.

Where the host binds the environment's scope checks, the selected environment must also accept the FluxNode's
`start` (its `scope.start`) and allow its `scope` (`environmentScopeAllows`). Each check fails closed: an
environment that is not known, a start it refuses, a scope it does not allow, or a check that throws refuses the
run with `invalid_request` and a plain cause before anything is made.

The table from act class to the lasting acts it allows (`change`, `send`, `money`, `delete`) is exported from the
FluxNode runner as `FLUXNODE_ACT_CONSEQUENCES`.
