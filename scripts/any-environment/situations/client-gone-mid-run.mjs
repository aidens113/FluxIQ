// The client goes away after an act and comes back, while a task replays and while another explores.
//
// What a developer expects: a client that loses its connection is not the end of a run. The run
// waits for it, the client comes back, and the run achieves, with every act made once (the task's
// oracle counts the acts of the run, so an act made twice fails it). Five runs, one after another:
//
//   1  exploring, nothing happening: the Flow is learned
//   2  replaying; the client goes away after the first act and comes back a little later
//   3  replaying; the client goes away as the run starts and comes back a little later
//   4  replaying, nothing happening: the run is still a replay with no model call
//   5  another task (the evening settings), exploring; the connection closes after the first act, before its answer leaves

import { setTimeout as delay } from "node:timers/promises";
import { beside, endedLine, plainRun, said, until } from "../lib/situations/parts.mjs";
import { loadTask } from "../lib/worlds.mjs";

/** How long the client stays away, so the run is plainly waiting for it. */
const AWAY_MS = 3_000;
const REPLAY_NEEDS_ITS_CLIENT = { task: "defect WF-12", why: "A replay whose client is away at a step fails that step as \"outcome uncertain\" and falls into model exploration with no client (environment.no_client), instead of waiting for the client to come back." };
const RECONNECT_BREAKS_THE_RECORDING = { task: "defect WF-11", why: "A client that reconnects mid-exploration leaves a recording whose operations went to two sessions, which the offline engine refuses (ambiguous_context), so the run ends failed though its acts were made." };

export default {
  about: "the client's connection goes away after an act and comes back, while a task explores and while it replays",
  world: "hub",
  task: "set-two",
  async play({ stage, run, row, say }) {
    await stage.start();
    const troubles = [];

    await run(1, { label: "1 explored, left alone" });

    // 2. While the Flow is replayed: the client goes away after the first act and comes back.
    const second = stage.client.acts().length;
    await run(2, {
      label: "2 replay, client away after an act",
      pendingOn: REPLAY_NEEDS_ITS_CLIENT,
      during: beside(troubles, say, async () => {
        await until("the first act of the replay", () => stage.client.acts().length > second);
        await stage.client.goAway();
        say("the client is away; coming back in a moment");
        await delay(AWAY_MS);
        await stage.client.comeBack();
      })
    });

    // 3. While the Flow is replayed: the client is already away when the run starts.
    await stage.client.goAway();
    await run(3, {
      label: "3 replay, client away from the start",
      pendingOn: REPLAY_NEEDS_ITS_CLIENT,
      during: beside(troubles, say, async () => {
        await delay(AWAY_MS);
        say("coming back after a moment away");
        await stage.client.comeBack();
      })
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
