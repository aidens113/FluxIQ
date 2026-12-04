// The program runs before any client is connected.
//
// The engine is up and the world's client has never connected: nobody has approved it and the
// engine has never seen a view of the hub. What a developer expects: the run does not sit there,
// does not spend a model call on a world it cannot see, and tells the program in plain words that
// no client is connected. Then the client connects and is approved, and the task is done: the run
// that waited is carried on when it left a handle, else the program runs it again. The run after
// that replays with no model call.

import { setTimeout as delay } from "node:timers/promises";
import { beside, endedLine, plainRun, said } from "../lib/situations/parts.mjs";

/** Confirmed defects this situation shows (`reports/t1140-defects.md`). */
const NO_WORDS = { task: "defect WF-1", why: "A run with no client connected goes on into model calls on an empty view and tells the program nothing in words." };
const BAD_RECORDING = { task: "defect WF-2", why: "The stopped run's recording holds no session view, and the next good run fails offline_engine_failed because of it." };

/** How long the first run may take to tell the program there is no client, before the client is brought in under it. */
const TOLD_WITHIN_MS = 30_000;

export default {
  about: "the program runs before any client has connected, is told so, and the run achieves once the client is there",
  world: "hub",
  task: "set-two",
  async play({ stage, task, run, row, say }) {
    await stage.engine.start();
    // The world exists and its client's process is up, but it has not connected: the engine knows of no client.
    await stage.client.start({ away: true });
    const before = await stage.client.state();
    const inputs = task.inputs[0];
    const troubles = [];
    let waited = false;

    say("running the task with no client connected");
    const first = await plainRun(stage, task, "before-any-client", {
      inputs,
      during: beside(troubles, say, async ({ ended }) => {
        const inTime = await Promise.race([ended.then(() => true), delay(TOLD_WITHIN_MS).then(() => false)]);
        if (inTime) return;
        waited = true;
        say(`the run has not ended after ${TOLD_WITHIN_MS / 1000} s; connecting the client under it`);
        await stage.client.comeBack();
      })
    });
    say(`the run ${endedLine(first)}`);
    const words = said(first.outcome);
    const after = await stage.client.state();
    const untouched = JSON.stringify({ ...before.values, "clock.seconds": 0 }) === JSON.stringify({ ...after.values, "clock.seconds": 0 });

    row("1 told in time", !waited, [`The run said nothing for ${TOLD_WITHIN_MS / 1000} s with no client connected, so the client was connected under it.`]);
    row("1 told there is no client", first.outcome.status !== "achieved" && /client/iu.test(words), [
      `With no client connected the run ended "${first.outcome.status}" and said: ${words || "nothing"}. It was to say, in plain words, that no client is connected.`
    ], NO_WORDS);
    row("1 no model call without a client", waited || first.calls.length === 0, [`The run made ${first.calls.length} model call(s) with no client connected: ${first.calls.map((call) => `${call.kind} ${call.tool ?? call.does ?? ""}`.trim()).join("; ")}.`], NO_WORDS);
    row("1 nothing done", waited || (first.acts.length === 0 && untouched), [`With no client connected the client performed ${first.acts.length} act(s), and the hub's values ${untouched ? "stayed" : "changed"}.`]);

    if (!waited) {
      say("the client connects and is approved");
      await stage.client.comeBack();
    }
    const handle = first.outcome.resumeHandle;
    if (first.outcome.status === "achieved") {
      say("the first run achieved once the client was there");
    } else if (typeof handle === "string") {
      say("carrying on the run that waited, with its handle");
      await run(1, { label: "2 carried on with the client there", inputs, resume: { handle }, expect: { status: "achieved", path: "explored", calls: undefined } });
    } else {
      say("the first run left no handle; running the task again");
      await run(1, { label: "2 run again with the client there", inputs, pendingOn: BAD_RECORDING });
    }
    await run(2, { label: "3 replay" });
    row("beside the runs", troubles.length === 0, troubles);
  }
};
