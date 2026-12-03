# How a chat message becomes a FluxNode run

A FluxNode run is the only way to have FluxIQ do work. The chat is a wrapper over FluxNode runs:
when a person's message asks for work, Core turns it into a FluxNode run, started as that person,
and the chat shows and controls the run. Every client mounts the same chat from
`@fluxiq/ui-components`, whatever environment it works in (a phone, a desktop app, a kiosk, a website).

A client mounts it with `createChatWidget`. Beside its conversation transport the client supplies
a `fluxNodes` port, which follows and controls runs the way any FluxNode caller does.
`fluxNodeRunPortOverSdk(client)` builds that port from a connected `@fluxiq/sdk` client, so it
works against a local engine, a hosted panel, a self-hosted server or the cloud. The chat holds no
connection of its own. This page describes what Core does on the way, in
`runtime/conversations/` (the commands and `fluxnodes/`) and
`framework/automation-service/service/conversation-requests/`.

## Which messages become runs

Core's reading of a message picks a capability. Four of them are work, and each is one run:

| Capability | What runs |
| --- | --- |
| `flow.createHere` | The task the person describes, from where they are. |
| `flow.explore` | With a changed goal, the person's new words from where they are. Without one, the Flow's own task. |
| `flow.improve` | The person's words are first saved on the Flow as a required instruction tagged `runtime`. Then the Flow's own task runs, and the run repairs the saved Flow where it no longer does what it is told. |
| `run.execute` | The Flow's own task. |

"The Flow's own task" means one of two things:

- **A Flow a FluxNode run saved.** Its metadata names its FluxNode (`fluxNode.spec.name`), and the
  run starts by that name.
- **A Flow the chat made before chat work went through FluxNodes.** It runs from its saved goal,
  starting where its task first started. The `get-task-known-flow` read, asked by the Flow,
  answers both the goal and that start.

An improvement's instruction is not tagged as a generation goal. A Flow holding two goals would be
known by other words, and the run would no longer find the Flow it is improving.

The other capabilities (describing a Flow, answering a question, applying a change) are not work
and start no run.

## The run's spec

A task is the person's words from the place where they asked, and it is a FluxNode of its own:

- **`name`:** `chat.` followed by the 40 hex digits of the task's own key (see
  [Task key](#task-key)). The same words from the same start name the same FluxNode on every message.
- **`runtime`:** the runtime that the environment serving the person's project names. Core never
  picks a runtime itself. It reads the process's runtime-bundle registry for the project's domain,
  or for no domain when the project has none. Where nothing names a runtime, no run starts, and
  the chat says why.
- **`goal`:** the person's message exactly as written. Braces are doubled so that nothing in it
  reads as an input.
- **`start`:** where the person had open, as their client sent it. The on-screen reader
  (`conversation-requests/on-screen.ts`) passes the client's own string on, within the start's
  length and character limits; the environment judges the start when the run is admitted.
- **`scope`:** `{ acts }`, the lasting acts Core's reading of the message declared, as FluxNode act
  classes (`change`, `send`, `money`, `delete`). The scope names no `sites` or `apps`: Core
  treats the start as opaque and does not read a host or an app out of it.
- **No `outputs` and no check.** The judge decides whether the result answers the request.

The request is parsed by the FluxNode contract before it is sent, so the service receives exactly
what an HTTP caller's parsed body would be. A message the contract cannot carry is said in the
thread, and nothing starts.

## The run's context

| Field | Value |
| --- | --- |
| `home` | The person's own project. The Flow lives there, beside the project's other Flows. |
| `conversationId` | The thread the message came from, so the thread reads the attempt back. |
| `confirmActs` | `"at_start"`: the one permission question about the declared acts is asked when the run starts, never in the middle of it. |
| `taskIdentity` | `"words"`: the task is keyed by its words and origin, not by the spec. |
| `evidence` | A recording the person attached to the message, checked before the run starts. |
| `processing` | The data processing Core's reading of the message declared. |
| `interpretationSpend` | What reading the message cost, carried into the run's purse. |
| `humanness` | The turn's humanness. When absent, the service uses the person's stored level. |
| `clientSessionId` | The paired client the person is using, when they asked from one. |

The idempotency key is `chat.` plus the id of Core's answer to the turn, so one turn is one run.

## Who the run belongs to

The run is started as the person whose turn asked: `{ principal: "person", policy:
"FluxNodeRunner" }`. Its `via` is `paired_client` for a paired client's session and
`panel_session` otherwise. The person's own session is used, never one a request body named. Only
that person sees and controls the run, and their key pays for its model calls.

## Task key

A chat task's key is Core's existing task key: the words and the origin of the start. The words are
folded for the key only (case, spacing, and the punctuation a sentence ends with), so "List my
loans" and "list my loans." are one task. Because the run is keyed by its words, the first time a
name is met in a project the run takes the Flow those words already live under, and a Flow the chat
saved is replayed rather than explored again.

The first replay of a newly explored Flow asks the judge once: no judged whole run of that exact Flow
is behind it yet (`answer-first/completion/replay-stands.ts`, `flow_not_proven`). Every replay after
that, which runs as saved and reads rows of the same shape, stands on that record and makes no model
call at all.

## Starting by name, or by spec

A task done before starts by its FluxNode's name, with the FluxNode's registered spec. A name the
project does not hold yet (`unknown_fluxnode`) starts with the task's spec instead, which registers
it on the way.

## The known-task shortcut

Before Core's model reads a message, Core checks whether the message is, word for word, a task
that already has a saved Flow from the place the person has open. If it is, the message goes straight
to `flow.createHere` with no model call, and create-here starts the task's FluxNode by name. The
saved Flow then replays, with no model call once it is proven (see [Task key](#task-key)).

The shortcut is not taken, and the model reads the message, in any of these cases:

- there is no lookup;
- there are no words;
- the client does not offer `flow.createHere`;
- an ask is waiting in the thread, or the thread's asks could not be read;
- a recording is attached;
- the words are not a known task;
- the lookup failed;
- the command could not start without a question first.

## What the turn's answer and the thread say

For the four work capabilities, `append-turn` answers `started` as soon as the run is under way.
Its `response.run` and `response.execution.run` are `{ runId, name }`, so a client can follow the
run's events. If the command ends without starting a run, it still answers `started`, and the
thread says why.

When the run ends, the thread gets one plain line, written as a `panel-capability-result` turn. None
of the first four endings is a failure, and the fifth, `failed`, says why:

| Ending | Line |
| --- | --- |
| `achieved`, judged | "I got what you asked for, and it was checked once against what you asked." |
| `achieved`, a replay nothing checked | "I ran the saved Flow, and it went exactly as the run you accepted, so no check was needed." |
| `budget_out` | "The budget for this ran out before I could confirm it. What I found so far is kept." |
| `stopped` by the person | "Stopped, as you asked. What I found so far is kept." |
| `waiting_for_person`, setup | Core's own words for the setup step, such as adding a model key. |
| `waiting_for_person` | "This needs you before it can go on: ..." |
| `failed` | The run's `endingCause`, in plain words (for example, that the offline engine could not run the Flow on its recordings). |

The answer itself (its rows, acts and label) is the attempt's, and the thread reads it back by
route (`list-conversation-task-attempts`, `get-task-attempt`).

## Run again and Carry on

The two presses on a task's answer are FluxNode runs a client starts itself. There is no program endpoint
for either: `run-task-again` and `carry-on-task-attempt` are gone, and the structure audit's
"engine entry" rule fails the build if either name comes back in product code.

**Run again**: start the task's FluxNode by name (`POST /runs` with `name`), as any run of it starts.

**Carry on**: resume the run the attempt ended in with `{ resumeHandle, addBudgetUsd }` (`POST /runs`). Where that
run's result names its attempt, the FluxNode service launches the resumed run inside the carry-on decision itself
(`service/fluxnode/carry-on/`, which calls `automationStudioAnswerFirstCarryOn` in `answer-first/carry-on/`). A client
does nothing more than resume.

- The decision first claims the attempt, so two resumes at once cannot both carry it on.
- It refuses one that cannot go on, and nothing starts: an attempt that already reached its result, one a later
  attempt has replaced, one still going, one whose budget ran out with nothing added, or one whose record cannot be
  read. The refusal is `invalid_request` in the decision's own words, with an issue at `/resumeHandle` whose code
  names why (`resume.achieved`, `resume.later_attempt`, `resume.live`, `resume.no_budget_added`,
  `resume.acts_unreadable`, `resume.unreadable`, `resume.unknown_attempt`).
- An attempt waiting for a person (a restart cut it off, it got stuck with nobody to ask, or it waited on a check,
  a permission or model access) is carried on by the resume: the person resuming is the answer it waited for.
- The same attempt goes on, with its id, act record, steps and rows. It never runs the saved Flow from its start
  again, and it never presses again an act it already landed.
- The attempt's purse for this part is what it had left plus what the person added. Its recorded budget is its old
  budget plus what was added. The decision's hold sets that purse before the run's own raised budget is read
  (`answer-first/attempt/ceiling.ts`), so a resumed run never spends a fresh run's whole budget again.
- The resumed run's evidence names the same attempt, and its saved Flow's run from the first part is still there.

A run that never reached an attempt (it waited on setup, or stopped before its attempt began) names no attempt, so
its resume is the attempt's first start.

Both answer as soon as the run is under way, with `run`.

## What a host binds

The conversations collaborator (`service.conversations`) needs two bindings:

- `bindFluxNodes(port)`: the process's one FluxNode service. Without it, every piece of work is
  refused in words and nothing starts.
- `bindEnvironments(environments)`: what names a project's runtime.
  `automationStudioConversationEnvironmentsOf(registry, service.projects)` builds it from the
  runtime-bundle registry and the project store. Without it, no runtime is named and no chat task
  starts.
