# The any-environment harness

This harness proves that FluxNodes work on environments nobody built FluxIQ for. Each **world** is a
made-up environment with its own truth, held by a client in its own process. The harness drives
FluxIQ only the way an outside developer does:

| Process | What it is | Built from |
| --- | --- | --- |
| engine | the `fluxiq dev` command with `FLUXIQ_HOST_MODULE` set to `host.mjs` | `fluxiq` |
| client | a world's `client.mjs`, using `createEnvironmentClient` over the real gateway | `@fluxiq/client-gateway-websocket`, `@fluxiq/contracts` |
| program | `program.mjs`, using `FluxIQ.connect` and `fluxiq.run` | `@fluxiq/sdk` |

Every package is imported by name through its own `exports`, so everything runs on the packages'
built `dist`. Nothing imports a package's source. The engine listens on ports the system picks.

A package that is not built, or was built from other source than is in the checkout now, is refused
in plain words before anything starts (`lib/built-packages.mjs` asks the repository's build cache).
Any change to a tracked file under a package, a test included, makes that package's build stale
until it is built again.

## Run it

From the repository root:

```sh
node scripts/any-environment/run.mjs --list                                  # worlds, tasks, situations
node scripts/any-environment/run.mjs --world hub                             # every task of one world
node scripts/any-environment/run.mjs --world hub --task set-two              # one task
node scripts/any-environment/run.mjs --situation engine-restart-between-runs # one situation
node scripts/any-environment/run.mjs --all                                   # every world, then every situation
```

| Flag | Meaning | Default |
| --- | --- | --- |
| `--model simulated\|live` | who answers the model's requests | `simulated` |
| `--runs <n>` | how many times each task runs, one after another | `4` |
| `--out <folder>` | where the run folders go | `runs/<time>` here |
| `--watch` | print one line for each model call | on for a live run |
| `--i-am-watching` | a live run starts only with this | |
| `--llm-model <id>` | the live model | `claude-sonnet-5-5` |
| `--dry-run` | with `--model live`: start the engine and the client, make no run and no model call, then search for the key | |

The exit code is `0` when every row passed or is marked pending, `1` when a row failed, `2` when
the command was refused. `--all` is a heavy step: run it through the machine's heavy gate.

### What a run must do

A task runs `--runs` times on one engine and one client, each started fresh for the task. The world
is never reset between runs: each run starts on the world as the run before left it.

- Run 1 ends `achieved` and its path is `explored`.
- Every later run ends `achieved`, its path is `replayed`, and it makes **no model call at all**.
- The task's oracle says the world is right.

Each run prints how it ended, its path, its model calls by kind, its cost, its time, the acts the
client performed, and the oracle's verdict with its reasons. A table of every row ends the output.

### What is written

```
<out>/
  output.txt, rows.json          everything printed, and every row
  <world>.<task>/                one stage: an engine and a client
    engine-data/                 the engine's data folder
    client/                      the client's folder: truth.json, acts.jsonl, token.json, commands.json
    engine.log, client.log       what each printed
    run-<n>/
      row.json                   the row, the run's outcome, the state before and after, the acts
      events.jsonl               every event the program saw
      calls.jsonl                one line per model call: kind, tool, node, cost, time
      model/NNNN-<kind>/         simulated only: request.json and response.json (or error.json) of each call
      steps/                     the engine's own step log (FLUXIQ_LLM_STEP_LOG_DIR)
```

`runs/` and `node_modules/` here are git-ignored. `node_modules/` holds links to the workspace
packages, made when the harness first runs.

## Write a world

A world is a folder `worlds/<name>/` with three files. The name is lower-case words joined by
dashes. `worlds/hub/` is a whole example.

### `environment.mjs`

Default-exports one `defineEnvironment({...})` from `@fluxiq/contracts/environment-nodes`. Its `id`
and `runtime` are the world's name. This is exactly what a developer writes; see
`docs/fluxnodes/guides/defining-an-environment.md`.

### `client.mjs`

Its own process. It is one call:

```js
import { runWorldClient } from "../../lib/world-client.mjs";
import environment from "./environment.mjs";

await runWorldClient(environment, makeWorld);
```

`makeWorld({ saved, version, changed })` returns the world's truth and what can be done to it:

| Member | What it does |
| --- | --- |
| `capture()` | the view now: `{ settled, nodes, context? }`, as `createEnvironmentClient` takes it |
| `perform(action, refs, params)` | does one act on the truth. Answers the client library's outcome (`{ status?, view?, data?, message?, error? }`) and may add `facts`: any JSON the oracle should find in the act log. A throw is a failed act. |
| `state()` | the truth as JSON, for the oracle |
| `save()` | optional. The truth as JSON to start again from; `state()` when absent |
| `setVersion(version)` | optional. The world becomes another version of itself (a redesign) |

`saved` is what `save()` last answered and is absent on a first start. `version` starts at 1.
Call `changed()` when the truth changed by itself, so a new view is sent.

`runWorldClient` does the rest, so a world writes only its truth:

- It keeps the client's durable storage in the client's folder: the token an approval gave it, the
  client library's records of commands, and the world's truth. A client started again on the same
  folder is the same client, still approved, with the world as it was.
- It appends every act performed to `acts.jsonl`, one JSON object per line, before the act's answer
  leaves: `{ n, at, action, refs, params, status, error?, facts? }`. `refs` are the client's own refs
  of the nodes the act named. An act Core refused before sending is not in the log, because the
  client never performed it.
- It answers the harness's control messages: a snapshot of the state, go away, come back, close the
  connection after the next act, end the process after the next act, change version.

### `tasks.mjs`

Default-exports a list of tasks. It is imported in three processes (the harness for the oracle,
the engine for the simulated model, the program for the FluxNode), so importing it must do nothing.

```js
import { defineFluxNode, z } from "@fluxiq/sdk";
import { follow, noData, runNode, step } from "../../lib/decisions.mjs";
import { askedOf, idOf } from "../../lib/request.mjs";

const node = defineFluxNode({
  name: "hub.set-two", runtime: "hub", start: "home",
  goal: "Set the hall target temperature to {degrees} and the kitchen lamp brightness to {percent}. Change nothing else.",
  inputs: z.object({ degrees: z.number(), percent: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for two changes"
});

export default [{
  name: "set-two",
  node,
  inputs: [{ degrees: 21, percent: 40 }, { degrees: 18, percent: 65 }],
  simulate(request) { /* one decision, below */ },
  oracle({ before, after, acts, result, inputs }) { return { ok: true, reasons: [] }; }
}];
```

| Field | Meaning |
| --- | --- |
| `name` | lower-case words joined by dashes; `--task` names it |
| `node` | its FluxNode, made with `defineFluxNode` |
| `inputs` | the inputs of each run: a list with one entry per run (read round again when there are more runs than entries), or a function of the run's number from 1. Leave it out for a task with no inputs. Later runs may give other inputs, and a replay must then act on the new ones. |
| `simulate(request)` | the simulated model: one decision from what that request shows |
| `judge(request)` | only for a FluxNode with no `check`: answers `"yes"`, `"no"` or `"unknown"`, or `{ answersRequest, why }` |
| `oracle({ before, after, acts, result, inputs })` | answers `{ ok, reasons }`. `before` and `after` are the world's `state()` around the run, `acts` the act log entries of this run, `result` what `fluxiq.run` answered (`status`, `path`, `outputs`, `cost`, ...), `inputs` the run's inputs. |
| `context` | optional. The run's `context`, as `fluxiq.run` takes it (`{ confirmActs: "at_start" }` makes the run ask its permission question as it starts; a `defineEnvironment` world has no other way to make a run ask a person anything). Not given on a resume, which keeps the first run's. |
| `answerPerson({ event, inputs })` | optional. Answers a question for a person as the program: `"done"`, `"declined"`, or `{ outcome, note }`. Without it such a run ends `waiting_for_person`. A situation may leave it out of one run (`unanswered`, below). |
| `pendingOn: { task, why }` | optional. The task waits on other work: a task id, or `defect <LABEL>` for a confirmed Core defect in `reports/t1140-defects.md`. Its rows are reported as they ran and marked, and do not fail the exit code. A row that passes anyway says so. A situation marks one row or one run the same way (below). |
| `notLive` | optional. A reason, in words, why the task must not be run with a live model. A live run then leaves it out and says why. A live run also leaves out a pending task unless `--task` names it. |

Rules for a task:

- A person could do it in the world as built, and its goal names everything the oracle checks: every
  value, every order that matters, and "change nothing else" where the oracle checks that.
- The oracle reads only the act log and the world's state (and, for data, the rows in `result`). It
  never trusts what the model said it did, and it is never weakened to let a wrong run pass.
- No goal of a world may be readable as another task's goal: the simulated model finds a request's
  task by its goal.
- Give the FluxNode a `check`. A FluxNode with none is judged by the model on every run, replays
  included, and a judge's answer is a model call, so its later runs cannot make none.
- The words the simulated model writes never mirror a real product's scenario.

## The simulated model

`simulate(request)` is a pure function of one request. It keeps nothing between calls, so it
answers the same after the engine is started again and when two programs run at once. It reads ids
from the request, never from the world.

### What a request shows

`lib/request.mjs` reads it:

| Reader | Answers |
| --- | --- |
| `goalOf(request)` | the goal with this run's inputs written in |
| `askedOf(request, node)` | the inputs read back out of the goal, each as text: `{ degrees: "21" }`; `undefined` when the goal is not this FluxNode's |
| `viewOf(request)` | the newest view as text, one line per node |
| `linesOf(request)` | its lines as `{ id, text, indent }` |
| `idOf(request, ...texts)` | the id of the one node whose line shows every text; throws when none or several do |
| `answersOf(request)` | what Core answered the model's earlier decisions, oldest first: `{ at, callId, kind, toolId, node, code, changed, detail, value, done }` |
| `draftOf(request)` | the steps of the draft Core keeps of the Flow |
| `toolsOf(request)` | the ids of the tools on offer |

A view line looks like `[n3go2] kind="number" "Hall target temperature" value=19 unit="C" · set`:
the id in brackets, the attributes the environment shows, and after the dot the actions the node
offers. Ids are Core's, never the client's refs, and they change when the engine is started again,
so they are always read from the request. Give `idOf` enough of the line to name one node, quotes included where one name starts
another: `idOf(request, '"Kitchen lamp"')`.

### What a decision is

`lib/decisions.mjs` writes them:

| Builder | Decision |
| --- | --- |
| `runNode(callId, "<world>.<action>", parameters, consequences)` | run one of the environment's nodes |
| `noData(callId, why)` | say the task asks for no data. Core wants this before the first act of such a task. |
| `callTool(callId, toolId, input)` | call any other tool the request offers |
| `amend(...amendments)` | edit the draft, each `{ step, change, ... }` as the request's decision schema lists |
| `complete(summary)` | say the task is done |

`consequences` names what the act would lastingly do, in Core's classes: `modify_existing`,
`create_new`, `delete`, `send_or_publish`, `move_money`. Give `[]` for an act that leaves nothing
behind. These are not the environment's own `lasting` words.

`follow(request, steps, summary)` walks a plan with no memory. Each `step(id, decide)` has a plain
word for its id and decides with the call id it is handed. `follow` answers the decision of the
first step Core has not answered as done, read from `answersOf(request)`, and `complete(summary)`
once every step is done:

```js
simulate(request) {
  const asked = askedOf(request, node);
  return follow(request, [
    step("declare", (callId) => noData(callId, "The task changes two settings and asks for no data.")),
    step("target", (callId) => runNode(callId, "hub.set", { target: idOf(request, '"Hall target temperature"'), value: Number(asked.degrees) }, ["modify_existing"]))
  ], "The hall target temperature is as asked.");
}
```

When Core refuses a step because its node changed since it was shown, `follow` decides the step
again from the newest view, and answers "continue" when Core asks how to go on. A step Core refuses
with `attempt.act_look_first` (a second act on a control already acted on, with other inputs) takes a third
argument, `step(id, decide, look)`: a call that only reads (`look(callId)`; the call ids end `.look0`, `.look1`
because Core wants a node described before it runs it), after which the step is decided once more. A person's
"no" (`permission_required` with `declined: true`) ends the plan with a completion that says nothing was done.
Any other refusal,
and a completion Core turned down, throws `Stuck` with what Core answered. A `Stuck`, and the same
decision made three times on the same view, stop a simulated run and fail its row with the reason.
That is how a simulated model that cannot do a task from what it is shown becomes a finding
instead of a run that never ends.

A value that comes from somewhere is written as where it comes from, in the call that uses it,
whether the call runs now or is written: `{ $input: "<name>" }` for one of the run's inputs (the
request names them in its `core.inputs` entry), and `{ $step: <n>, output: "<output>", path: "<part>" }`
for what an earlier step answered (a part is a field by name, or a row of a list by its number from 0:
`"0.code"`; `n` is the step's number in the request's draft, `draftOf`). Core sends the call this run's
values and keeps the bindings on the step, so a replay uses its own input and its own lookup's
answer. A value read off the view is written as it is. Core never binds a value because it equals an
input or an earlier answer: a plan that types an input's value makes a Flow that types that value on
every run.

### Request kinds

| Kind | What the engine asks | How simulated mode answers |
| --- | --- | --- |
| decision | `evidence_tool_decision` | the task's `simulate(request)` |
| judge | `loop_verification` from the answer-first judge | the task's `judge(request)`, from the trail and the acts the request shows. A task without one fails the call in plain words. |
| instruction | `evidence_tool_decision` with `metadata.source: "instructionAuthority"` | "no standing instruction applies": the harness's FluxNodes carry none |
| anything else | | the call fails and says which kind it was. Nothing is answered by guess. |

Each simulated call costs a made-up $0.001, so a run's cost counts its calls.

### Data tasks

An action with `returns: "data"` answers `{ data: { columns: [{ key }], rows: [...], coverage: { complete } } }`
from `perform`. The model is shown the answer whole, so it can read a value from it and pass it on as a
later act's parameter, and it declares the result's shape with
`callTool(callId, "core.set_result_processing", { process: {}, why })`. t1134 changed how a data action's rows are
kept for an environment made with `defineEnvironment`. A data task that still does not end `achieved` is marked
`pendingOn` with its traced cause in its world's `tasks.mjs`; this file does not repeat which.

## Situations

A situation is something that happens around runs: the engine is started again, the client goes
away, a person is asked, the budget is spent, a definition is wrong. Each says what an outside developer should get,
not what Core happens to do; the files are `situations/*.mjs` and `--list` names them with one sentence each. It is a file `situations/<name>.mjs`:

```js
export default {
  about: "one sentence saying what happens",
  world: "hub",      // the world and task it plays on, unless --world and --task say otherwise
  task: "set-two",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    await run(1);
    await stage.engine.restart();
    await run(2);
  }
};
```

The stage is handed over with nothing started, so a situation can start things in its own order.

| Given | What it is |
| --- | --- |
| `run(n, options)` | runs the task once as its run number `n` and keeps the row, held to the task's oracle. Options: `label` (a word for the row), `inputs`, `expect: { status, path, calls }` in place of what a run must do (a member set to `undefined` is not looked at), `overrides` (the run's options, such as `budgetUsd`), `resume: { handle, addBudgetUsd?, secretInputs? }`, `pendingOn: { task, why }` (the row waits on a task or a `defect <LABEL>`), and `during({ program, folder })`, which runs beside the run. `program.ask("stop")` stops the run as a person pressing Stop does. The row's `outcome` is what `fluxiq.run` answered, `resumeHandle` included. |
| `row(label, ok, reasons, pendingOn)` | keeps a row for a check of the situation's own; `pendingOn` is `{ task, why }` as above |
| `say(line)` | prints a line |
| `stage.start()` | starts the engine, then the client |
| `stage.engine` | `start()`, `stop()` (asks it to end), `kill()` (ends it at once), `restart({ hard })` (the same data folder and the same ports), `running()`, `addresses()`, `output()` |
| `stage.client` | `start({ away })`, `stop()`, `kill()`, `restart({ hard, away })` (the same folder), `goAway()`, `comeBack()`, `dropAfterNextAct()`, `exitAfterNextAct()`, `version(n)`, `state()`, `acts()`, `status()`, `ready()`, `running()`, `output()` |
| `stage.startProgram()` | a second program process, for two programs at once: `await program.next("program.started")`, then `program.ask("run", { world, task, inputs, folder }, Infinity)` |

`dropAfterNextAct()` closes the connection after the act is done and before its answer leaves; the
client library then delivers the answer when it connects again. `exitAfterNextAct()` ends the
process there, so the answer is truly lost; `stage.client.start()` brings the client back.

### A run a situation means to end some other way

`run` holds a run to the task's oracle and to "explored once, then replayed". A run that is meant to end
`stopped`, `budget_out`, `waiting_for_person`, or with the engine ended under it has no such row to pass, so a
situation makes it with `lib/situations/parts.mjs` and writes rows of its own about it:

| Part | What it does |
| --- | --- |
| `plainRun(stage, task, name, { inputs, overrides, resume, unanswered, during })` | one run from a program process, in `<stage>/<name>`. Answers `{ outcome, acts, calls, events, alerts, folder }`; no row is made and no oracle is asked. `unanswered` makes the program answer no question for a person. `during({ program, folder, ended })` runs beside it. A simulated model that cannot decide is stopped as the harness's own runs are. |
| `runTogether(stage, name, jobs)` | `jobs` are `{ name, task, inputs }`, run at once from a program each, on one engine and one client. The engine keeps one account of model calls, so `calls` is shared and each job's `events` are its own. |
| `askProgram(stage, op, payload)` | one question to a new program process and its answer (`runs`: every run the engine keeps). |
| `callsIn`, `eventsIn`, `requestsIn` | what a run folder holds: model calls, events, the whole simulated requests |
| `said(outcome)`, `endedLine(run)` | what a run's answer tells the developer in words, and one line for `say` |
| `until(what, holds, withinMs)` | waits for something to be so, and says what it waited for when it never is |
| `beside(troubles, say, what)` | wraps what happens beside a run so a failure in it becomes a row, not the end of the run's own account |
| `verdict(task, seen)` | the task's oracle as a row needs it |

The program (`program.mjs`) answers `run`, `stop` and `runs`. A situation that must find a run again after the engine
was ended under it asks `runs` (each as `fluxiq.getRun` answers it, newest first) and carries the one it wants on with
its `resumeHandle`.

A second world on one engine is not built: a stage has one world, because `fluxiq dev` takes one
host module.

## Live runs

`--model live` uses Core's own Anthropic provider (`lib/live-model.mjs`). The key is read from
`CLAUDE_API_KEY` in the engine process's environment at the moment a call is sent. It is never an
argument, never written and never printed, and only the engine process is given it.

- Without `--i-am-watching` the run is refused. Without the key it is refused.
- One line is printed for each model call (kind, tool, node, cost so far), and an alert when the
  same answer has come three times on the same view or three calls in a row failed. On a live run
  an alert stops nothing: the person watching decides.
- A task marked `notLive`, and a pending task not named with `--task`, is not run live.
- After a live run, and in `--dry-run`, everything written, everything printed and every command
  line started is searched for the key's value. Finding it anywhere fails the run and names the
  place, never the value.

`fluxiq dev` has no way to approve a client's pairing code or to store a model key without the
panel. The host module therefore approves the code the client shows, over the channel the engine
was started with, and binds the provider itself. Both are things a person does in the panel.

## What the hub shows about Core today

A world author will meet these on `dev`. Each is reported as a finding; none is worked around by
weakening a task.

- **A hidden attribute named `key`.** Core then withholds parts of its own tool descriptions from
  the model ("This text was withheld..."). The hub names its hidden attribute `address`.
- **A lasting action whose name is not one or two plain words.** `set_number`, lasting, fails every
  call with `verb_invalid`. The hub's lasting actions are `set`, `choose` and `switch`.
- **A text input equal to something the target shows.** The Flow is not saved and every run
  explores again (`mode-by-name`, pending).
- **A node whose shown value moves by itself.** A call on it is refused once the value has moved on
  (`environment.node.changed`), the same call again is refused as a repeat, and the model is not
  shown a newer view. `warm-tank` passes because the tank warms one degree a second. Set
  `ANY_ENVIRONMENT_HUB_TANK_WARMS=15` to see the refusals.
- **Data that names a node in its words.** The client library replaces a data cell whose text holds
  the words of a ref or of a hidden attribute value, before the data leaves the client
  (`read-schedule`, pending).

## The test

`packages/fluxiq/src/tests/any-environment.test.ts` runs one small simulated task through
`run.mjs`, and the two live refusals. It fails, with the harness's own words, when a package is not
built from the source in the checkout; it never skips.
