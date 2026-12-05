// The client goes away after an act and comes back, while a task replays and while another explores.
//
// What a developer expects: a client that loses its connection is not the end of a run. The run
// waits for it with no model call: it goes on by itself when the client is back in time, or it ends
// waiting for its client with a handle (as a run started with no client does), and the program
// carries it on once the client is back. Either way the replay goes on as a replay, with no model
// call, and every act is made once (the task's oracle counts the acts of both parts, so an act made
// twice fails it). Five runs, one after another:
//
//   1  exploring, nothing happening: the Flow is learned
//   2  replaying; the client goes away after the first act and comes back a little later
//   3  replaying; the client goes away as the run starts and comes back a little later
//   4  replaying, nothing happening: the run is still a replay with no model call
//   5  another task (the evening settings), exploring; the connection closes after the first act, before its answer leaves

import { setTimeout as delay } from "node:timers/promises";
import { beside, endedLine, plainRun, said, until, verdict } from "../lib/situations/parts.mjs";
import { inputsOf, loadTask } from "../lib/worlds.mjs";

/** How long the client stays away, so the run is plainly waiting for it. */
const AWAY_MS = 3_000;
const RESUME_FORGETS_ACTS = { task: "defect WF-14", why: "A run carried on after an interruption reports only the acts it made itself in `outputs.acts`, so the task's check refuses it, though the acts made before the interruption stand and were not made again." };
const RECONNECT_BREAKS_THE_RECORDING = { task: "defect WF-11", why: "A client that reconnects mid-exploration leaves a recording whose operations went to two sessions, which the offline engine refuses (ambiguous_context), so the run ends failed though its acts were made." };

export default {
  about: "the client's connection goes away after an act and comes back, while a task explores and while it replays",
  world: "hub",
  task: "set-two",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    const troubles = [];

    await run(1, { label: "1 explored, left alone" });

    // 2. While the Flow is replayed: the client goes away after the first act and comes back.
    const second = stage.client.acts().length;
    await awayAndBack({ stage, task, row, say, troubles }, 2, "2 replay, client away after an act", async () => {
      await until("the first act of the replay", () => stage.client.acts().length > second);
      await stage.client.goAway();
      say("the client is away; coming back in a moment");
      await delay(AWAY_MS);
      await stage.client.comeBack();
    });

    // 3. While the Flow is replayed: the client is already away when the run starts.
    await stage.client.goAway();
    await awayAndBack({ stage, task, row, say, troubles }, 3, "3 replay, client away from the start", async () => {
      await delay(AWAY_MS);
      say("coming back after a moment away");
      await stage.client.comeBack();
    });

    await run(4, { label: "4 replay" });

    // 5. While another task is explored: the answer of the act is held back until the client is connected again.
    const evening = await loadTask(stage.world, "evening");
    await stage.client.dropAfterNextAct();
    const fifth = stage.client.acts().length;
    const dropped = await plainRun(stage, evening, "explored-and-dropped", {
      during: beside(troubles, say, async () => {
        await until("the connection to close after the first act", async () => stage.client.acts().length > fifth && (await stage.client.status()).connection !== "connected");
        say("the connection closed after the first act; coming back in a moment");
        await delay(AWAY_MS);
        await stage.client.comeBack();
      })
    });
    say(`the run ${endedLine(dropped)}`);
    const after = await stage.client.state();
    const made = dropped.acts.filter((act) => act.status === "succeeded").map((act) => `${act.action} ${JSON.stringify(act.params)}`);
    row("5 explored with the connection closed after an act: each act was made once", made.length === 2 && after.values["fan.speed"] === "low" && after.values["porch.lamp"] === "on", [
      `The client made [${made.join("; ")}], and the fan reads ${JSON.stringify(after.values["fan.speed"])} and the porch lamp ${JSON.stringify(after.values["porch.lamp"])}; the task asked for the fan low and the lamp on, once each.`
    ]);
    row("5 explored with the connection closed after an act: it achieves", dropped.outcome.status === "achieved", [`The run ended "${dropped.outcome.status}": ${said(dropped.outcome) || "no words"}.`], RECONNECT_BREAKS_THE_RECORDING);
    row("the client went away and came back as the situation asked", troubles.length === 0, troubles);
  }
};

/**
 * One replay with the client away for a moment. The run either goes on by itself once the client is
 * back, or ends waiting for its client, with a handle and no model call, and is carried on with it.
 * The rows hold the replay to what the harness asks of every later run: achieved, replayed, no model
 * call, and the oracle satisfied by the acts of both parts.
 */
async function awayAndBack({ stage, task, row, say, troubles }, number, label, away) {
  const inputs = inputsOf(task, number);
  const before = await stage.client.state();
  const actsBefore = stage.client.acts().length;
  const first = await plainRun(stage, task, `run-${number}`, { inputs, during: beside(troubles, say, away) });
  say(`the replay ${endedLine(first)}`);
  let last = first;
  let calls = first.calls.length;
  if (first.outcome.status !== "achieved") {
    const handle = first.outcome.resumeHandle;
    row(`${label}: it waits for its client with a handle and no model call`, first.outcome.status === "waiting_for_person" && first.outcome.waitingReason === "client" && typeof handle === "string" && first.calls.length === 0 && /client/iu.test(said(first.outcome)), [
      `The replay ended "${first.outcome.status}" (${first.outcome.waitingReason ?? "no reason"}), ${typeof handle === "string" ? "with" : "with no"} handle, after ${first.calls.length} model call(s), and said: ${said(first.outcome) || "nothing"}.`
    ]);
    if (typeof handle !== "string") return;
    await until("the client to be connected again", async () => (await stage.client.status()).connection === "connected");
    say("carrying the replay on with its handle");
    last = await plainRun(stage, task, `run-${number}-carried-on`, { inputs, resume: { handle } });
    say(`the carried-on replay ${endedLine(last)}`);
    calls += last.calls.length;
  }
  const actsMadeBefore = first.acts.length > 0 && last !== first;
  row(`${label}: it achieves`, last.outcome.status === "achieved", [`The replay ended "${last.outcome.status}": ${said(last.outcome) || "no words"}.`], actsMadeBefore ? RESUME_FORGETS_ACTS : undefined);
  row(`${label}: it stays a replay with no model call`, last.outcome.path === "replayed" && calls === 0, [`The replay was "${last.outcome.path ?? "none"}" and made ${calls} model call(s) in all.`]);
  const after = await stage.client.state();
  const acts = stage.client.acts().slice(actsBefore);
  const oracle = verdict(task, { before, after, acts, result: last.outcome, inputs });
  row(`${label}: each act was made once`, oracle.ok, oracle.reasons);
}
