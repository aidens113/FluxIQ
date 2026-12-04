# Replay and offline building

Replay and the offline build engine are the core of FluxIQ. Together they are why a task
costs model calls once and then costs nothing:

- The first run **explores** live with a model and saves what worked as a Flow.
- The build then **tests that Flow offline**, against every recording of how it was learned. It takes no live
  action and asks no model to act.
- Every later run **replays** the saved Flow with no model call at all.
- A run that breaks **repairs** the Flow and saves the repair.

This page walks through each stage, the settings that control them, how a client sees them, and
the measured model-call counts that show the cost falling to zero.

## 1. The first run explores live

The first run of a FluxNode has no Flow to follow, so a model works the task out on the real
environment, one step at a time. FluxIQ saves the steps that worked as a **Flow**, and it records what
the model was shown and what happened at each step. These recordings are the evidence the next stage uses.

A run keeps **one recording, even when it waits**. If no client is connected, a person is needed or the budget runs
out, and you carry the run on later, it goes on with the recording it began. That holds after Core restarts too. The
recording is whole once the run reaches its result. Until then it is a part, and a part is never counted as a whole
way to the result: the engine lists it as not covered, says why, and asks for no repair because of it. A run that is
never carried on leaves its part as it is. A recording also stays a part when something the run did is missing from it:

- recordings were off for some of the run;
- Core stopped without shutting down while the run was working;
- an act was sent and its answer never arrived before the wait, so nothing recorded what it did.

## 2. The build tests the Flow offline

Once the Flow is drafted, Core's state engine plays it back against **every recording** of that Flow's
exploration and repair runs. Each step is fed exactly the inputs the real run got. The engine takes no live
actions and makes no model calls of its own.

The engine reports, per recording, whether the Flow passed, failed, or did not cover the change. When
something fails, the model reads the report, fixes the Flow, and the engine runs again. The model can also
call the engine itself as a tool, `core.run_offline`, to try a change before it commits to it.

This repeats until one of these ends it:

- no recording fails;
- the run's budget is spent;
- a person, or your program, stops the run: it ends `stopped` with its cost and its confirmed result, and the
  `offline` note says the check did not finish;
- loop detection finds the build repeating itself.

A recording that the model marks as replaced by a newer one of the same place (a redesign, say) is deleted,
and the reason is noted on the Flow. A recording is evidence for the engine. It never authorizes a live act.

## 3. Later runs replay with zero model calls, and repair what breaks

A saved Flow replays without a model. A replay that passes your check costs $0 and makes no call. If the
environment changed and a step breaks, the run repairs the Flow, saves the repair, and goes on. The repair's own
recording joins the Flow's offline suite, so the next repair is tested against it too. If repair cannot fix the
Flow, FluxIQ explores again.

A replay skips the offline engine: there is nothing new to test. It runs only after an exploration or a repair.

This works the same for every environment. An environment you define with `defineEnvironment` and register with
`registerEnvironment` gets the offline engine with nothing extra to write: Core builds the engine's view of your
recordings from the nodes, actions and recording mapper you already declared, and your environment's acts are played
against the recording, never sent to a real client. Core already holds the latest screen your client sent, so when a
run begins acting on a client, the recording of that run takes in that screen as the one its first step started on.
Nothing is asked of your client for it and no command carries a screen; every later screen reaches the recording the way
it always did, from your client's own messages. A recording made before Core kept the starting screen holds none: the
engine says so plainly in that recording's result, marks it as not covered (it cannot vouch for the Flow, and it is
never a failure of the run), never guesses a screen, and runs the Flow's other recordings as usual. Core's own tests
prove it on a made-up environment: after an exploration, after a second exploration in another layout, and after
a redesign that replaces an old recording, the engine made 0 model calls every time, and the later replay made none at
all.

A client can lose its connection in the middle of a run and come back. The run waits for it, goes on where it
came back, and never makes a lasting act twice because an answer was lost. Its recording is one recording: the
engine reads both sides of the gap as one client when the recording itself proves it was the same paired client, with
the same environment, that had left before it came back. Otherwise the engine refuses that recording and says why; it
never picks one side. Where the recording does not hold what the client showed when it came back, the engine marks
that point as not covered and guesses nothing. Later runs replay with no model call, whether or not the client
leaves and comes back while they do.

## 4. The settings

Recordings and the offline engine are **on by default**. A person can turn either off in the panel, and a
FluxNode can set them in its own options:

```ts
import { defineFluxNode, z } from "@fluxiq/sdk";

export const readTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android", // the environment to run in, by the name its definition gives in defineEnvironment
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] },
  // Both default to true. Set one to false to turn that part off for this FluxNode.
  options: { recordings: true, offlineEngine: true }
});
```

A single run can override them through `RunOptions`, and a client can send its own values with
`FluxIQ.connect({ settings })`, which go with each run as `clientSettings`. The panel keeps one pair for the
workspace and one per project; see [authenticating](authenticating.md#the-panels-offline-settings). Each
result's `offline` block names the value used and the level that set it. See
[runs, people and home projects](runs-and-people.md#the-offline-engine).

What a run says depends on the state:

- **Turned off, or nothing to run on.** The run says so plainly and carries on. Turning either setting off is
  never a failure.
- **Recordings exist but the engine cannot run them.** The attempt fails, and the failure names the cause. A
  run that should have been able to use the engine and could not is a defect, not a quiet skip.

## 5. How a client sees it

A run's events tell a client what is happening. Live work arrives as `activity` events. Offline work has its
own event type, `offline`, so a client can show it apart from live work:

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const readTasks = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  outputs: z.object({ tasks: z.array(z.string()) }),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
for await (const event of fluxiq.stream(readTasks, {})) {
  if (event.type === "offline") {
    // phase is "started" or "ended"; scope is "after_draft" or "tool".
    // On an end, outcome has passed, failed, notCovered and a verdict in words.
    console.log(event.phase, event.scope, event.outcome?.verdict ?? "", event.note ?? "");
  }
}
```

An `offline` event with `phase: "started"` opens an engine pass. The matching `ended` carries its `outcome`
and a short `note` written for the person. `scope: "after_draft"` is the whole draft after it is written.
`scope: "tool"` is one `core.run_offline` call. A replay emits no `offline` event, because it runs no engine.

## 6. A worked example: model calls fall to zero

These counts come from provider-free tests, in which a scripted model stands in for the real one and every
call it is asked is counted. They are measured, not estimated.

**A small online shop, buying a mug** (the [quick start](../../../README.md#quick-start) itself; Core's
`packages/fluxiq/src/tests/readme-quick-start.test.ts` runs its files end to end):

| Stage | Model calls | Where they went |
| --- | --- | --- |
| Exploring run | 5 | 5 decisions; the FluxNode's own check needs no judge |
| Offline engine, between its start and end | 0 | None, and nothing happened in the shop |
| The next run, replayed | 0 | None; the result's cost is `{calls: 0, tokens: 0, usd: 0}` |

The engine passed its one recording (`passed 1, failed 0, notCovered 0`) without asking the model anything.

**A chat turn** (Core's `service/fluxnode/tests/phase-c/tests/chat-turn-runs.test.ts`):

| Stage | Model calls | Where they went |
| --- | --- | --- |
| Exploration | 3 | 2 decisions and 1 judge |
| First replay | 1 | The judge's one judged whole run of the saved Flow, since a chat turn has no check of its own |
| Later replays | 0 | None; the result's cost is `{calls: 0, tokens: 0, usd: 0}` and the engine is skipped |

The chat turn's single judge call is the price of checking a Flow once as it finally stands. A FluxNode that
declares its own `check` replays with no judge call at all: a replay under the program's own check makes 0 calls
and needs no model configured (Core's `service/fluxnode/tests/phase-c/tests/replay-without-model.test.ts`).

Across both examples the pattern is the same. The model is paid for while the Flow is learned. After that the
saved Flow, tested against its recordings, does the work.

## See also

- [The learned Flow](../README.md#the-learned-flow)
- [Defining an environment](defining-an-environment.md)
- [Options](../reference/options.md)
- [Chat runs](chat-runs.md)
- [Judging results](judging-results.md)
- [Retries and deadlines](retries-and-deadlines.md)
