# Retries and deadlines

Environments are slow, views change and networks drop. FluxIQ retries on its own, and you control
how much. The examples use a task-list app on a phone as the environment.

## Retries

Every step is retried automatically: the first attempt plus 3 retries, on every path
(exploring, trial runs and replay). A step waits for its target to be ready before each
attempt. You can raise the count and never lower it.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android", // the environment to run in, by the name its definition gives in defineEnvironment
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] },
  options: { retries: 6 } // 7 attempts per step
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, { overrides: { retries: 8 } }); // for one run
```

`retries` is between 3 and 100. See [options](../reference/options.md#retries).

**A stale target is found again.** Targets change. When a step's target came from an earlier
step (a row in a list, a search result), the second failed retry re-runs that earlier step,
finds the same item again by what it is rather than where it was, and spends the remaining
retries on the fresh target. An item that is truly gone is reported as gone. A lasting act
whose earlier attempt may have landed is never repeated.

## Waits between retries

`retryWaits` sets how long a step waits between attempts.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, {
  overrides: {
    retryWaits: {
      backoffMs: [500, 1500, 3000, 6000], // waits between attempts, in order
      perNodeMs: 120_000,                  // the most all waits at one step may add up to
      perRunMs: 600_000                    // the most all waits in one run may add up to
    }
  }
});
```

Core's defaults are `[250, 1000, 2000]` and 60 seconds a step. When you raise `retries` without
setting `perNodeMs`, that allowance scales with the extra attempts, so a run that asks for more
retries is not cut short by an allowance sized for three. A run has no waiting allowance of its
own unless you set `perRunMs`.

An allowance only shortens waits. A step still makes every attempt it has, and waits before each
one, so a service is never asked again at once:

- past Core's own allowance, or past `perRunMs`, the last wait repeats;
- a `perNodeMs` you set is shared over the retries the step has left, so its waits add up to no more
  than it. Set it to 0 for no waits at all.

A step can be tried at most 101 times, the first try included: 100 `retries`. A saved Flow that
declares more for a step is refused when it is saved.

## Deadlines

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, {
  overrides: {
    deadlines: {
      llmCallMs: 30_000,    // how long the model may be silent: 1 to 45 seconds, Core's default 20
      judgeMs: 120_000,     // the judge: 30 seconds to 30 minutes
      personWaitMs: 300_000 // wait for a person-needed answer: 1 second to 7 days, Core's default 10 minutes
    }
  }
});
```

- `llmCallMs` is how long the model service may say nothing while it answers one call. Every piece of
  the reply starts it again, a keep-alive included once it has begun, so a long reply is read to its end however long it
  takes, and is paid for once. A reply that stops coming is ended after this long. A model adapter that
  does not report its progress gives Core nothing to go by, so there it bounds the whole call. The
  engine refuses a value above 45 seconds.
- `judgeMs` is how long the judge may go on asking. A reply still coming in when it passes is read to
  its end, and nothing is asked after it. If you leave it out, Core derives it from the model-call deadline:
  the larger of 2 minutes and every call the judge may make at that deadline plus 30 seconds.
- `personWaitMs` is how long a `person_needed` event waits for your answer. After that the run ends
  `waiting_for_person` with a resume handle, whatever it was doing: exploring, or running its saved
  Flow. Nobody answering never fails a step or a run, and never counts as a yes: a permission question
  nobody answers allows nothing. A resume asks again. See [safety](safety.md).

## When the model service is silent

If the model service does not answer, or its call fails in a way that may pass (a timeout, a
network fault, a 429, a 5xx, or an error your own model throws), Core waits, and asks again. The
wait doubles each time, from a base to a cap, and starts over once the model answers. A service
that names a wait of its own (`Retry-After`) is waited for in full, up to the longest wait.
Replies in a row that cannot be used are asked for again at the same pace, the first one at once.
So are calls the model makes once the budget leaves room only for finishing, since none of them runs.
A Stop ends any wait, and an error your own model throws is named in each wait's notice.

The wait belongs to the run, not to one request. It is the same wait whichever request failed and
whichever comes next: a decision, the judge's check, the check of a replayed Flow, or a repair of
the Flow after the offline check. None of them starts the wait over, the last decisions before the
budget is spent included. Only an answer does.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, { overrides: { deadlines: { modelSilence: { baseMs: 2_000, capMs: 30_000 } } } });
```

Core's defaults are 1 second, doubling, capped at 60 seconds. This changes only the delay
between asks. Waiting costs nothing and how many times Core asks is never limited. A run ends
with its result or with its budget gone, not because a service was down.

What a request costs does not depend on whether it came back. A reply that starts and drops, or
never comes in time, may be billed by the provider, so the run's budget is charged what was sent
and what arrived, or what the call was held at when neither was measured. A request the provider
refuses, or one that was never sent, costs nothing.

What only a person can put right is asked once: a model key that is rejected or missing, a model
the provider does not know, a request it refuses. Three more are not waited out on a timer: a
service that says to come back later than the longest wait, a model that throws the same
error five times in a row with nothing to show it was sent, and a model adapter whose calls run out
of time five times in a row with no sign of a reply on its way. The run then ends
`waiting_for_person` with `waitingReason: "setup"`, the cause in `waitingFor` (with the time to
come back, where the service gave one), what it had done and spent, and a resume handle. Its
host and its place are free while it waits, and resuming asks again.

If the run already holds its result and only its Flow is being repaired, the result stands. The run
says why the Flow was not repaired and ends with the result, without asking again. A repair that
leaves the same Flow failing the same way is told to take another way once, and then ends.

## Pace

`pace.minStepGapMs` sets the least gap between two steps. Use it to be gentle with a service that
rate-limits.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, { overrides: { pace: { minStepGapMs: 400 } } });
```

A rate-limit notice is not an error to hide. A good Flow learns to wait, dismiss it and go back.
Slowing the pace helps a run avoid it.

## A timeout for the whole run

`options.timeoutMs` is a clock on the run, up to 7 days. When it runs out the run is stopped
and ends `stopped` with what it has.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const node = defineFluxNode({
  name: "tasks.read-open",
  runtime: "android",
  goal: "List the tasks that are not done.",
  start: "com.example.tasks",
  inputs: z.object({}),
  scope: { apps: ["com.example.tasks"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
await fluxiq.run(node, {}, { overrides: { timeoutMs: 900_000 } });
```

To stop a run yourself, pass an `AbortSignal`, or call `fluxiq.stop(runId)`.

## The budget is the other limit

A run ends with its result or with its budget gone. `budgetUsd` is the purse. See
[options](../reference/options.md#budgetusd).
