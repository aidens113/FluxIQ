// The engine ends while a run is going, stopped as it is asked to and ended at once as a crash does.
//
// The task switches the water tank's boost on, waits until the tank is warm, and switches the boost
// off. The engine ends after the first act, so it is between the two acts, with the client in the
// middle of the wait. What a developer expects once the engine is back on the same data folder:
//
// - the run is found again from what the program has: the handle its answer carried, or the engine's
//   own list of runs (`fluxiq.listRuns`, `getRun`), and it is not lost;
// - resuming it reaches the result the task asked for;
// - no lasting act is made twice: the boost is switched on once and off once, however often the
//   program asked again.
//
// Both rows are replays of a Flow the first run learned, so no model call is in the way.

import { askProgram, beside, endedLine, plainRun, said, until } from "../lib/situations/parts.mjs";

/** The tank must be at least this warm; the task's own words say so. */
const WARM = 24;

/** What a stopped (not killed) engine does to the run it was running, until Core mends it. */
const STOP_LOSES_RUN = { task: "defect WF-10", why: "An engine told to stop while a run is going ends that run as stopped (\"You stopped the task\"), with no handle and nothing to resume, where a killed engine leaves a run that can be found and carried on." };

/** What a carried-on run's own account holds. */
const RESUME_FORGETS_ACTS = { task: "defect WF-14", why: "A run carried on after an interruption reports only the acts it made itself in `outputs.acts` (one of the two), so the task's check refuses it, though the acts made before the interruption stand and were not made again." };

export default {
  about: "the engine is stopped, and then killed, while a run waits on the tank; each run is found again, resumed and achieves with no act made twice",
  world: "hub",
  task: "warm-tank",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    await run(1);

    for (const [index, hard] of [[0, false], [1, true]]) {
      const how = hard ? "killed" : "stopped";
      const name = `${index + 2} engine ${how} mid-run`;
      const troubles = [];
      // Each episode starts on the hub as it began, whatever the one before left on.
      await stage.client.version(index + 2);
      const before = await stage.client.state();
      const first = stage.client.acts().length;
      const began = Date.now();
      say(`running the task, with the engine ${how} after its first act`);
      const interrupted = await plainRun(stage, task, `run-${name.replaceAll(" ", "-")}`, {
        during: beside(troubles, say, async ({ folder }) => {
          await until("the first act", () => stage.client.acts().length > first);
          await stage.engine.restart({ hard });
          // The engine's account of calls and steps goes to the folder it was told, and a new engine was told none.
          await stage.engine.ask("run.folder", { folder });
          say(`the engine is back, ${how}`);
        })
      });
      say(`the program's run ${endedLine(interrupted)}`);
      row(`${name}: the engine came back`, troubles.length === 0, troubles);

      // Found again: by the handle the program was given, else by the engine's own list.
      let handle = interrupted.outcome.resumeHandle;
      let how_found = "the handle in the program's answer";
      if (interrupted.outcome.status !== "achieved" && typeof handle !== "string") {
        const listed = await askProgram(stage, "runs");
        const mine = listed.find((each) => each.startedAt >= began && typeof each.result?.resumeHandle === "string" && each.result.status !== "achieved");
        handle = mine?.result?.resumeHandle;
        how_found = `the engine's own list of runs (${listed.length} run(s), newest first: ${listed.map((each) => each.state).join(", ")})`;
      }
      const reachedByItself = interrupted.outcome.status === "achieved";
      row(`${name}: the run is found again`, reachedByItself || typeof handle === "string", [
        `The program's run ended "${interrupted.outcome.status}" (${said(interrupted.outcome) || "with no words"}) and the engine's list shows no run with a handle to carry on.`
      ], hard ? undefined : STOP_LOSES_RUN);

      let finalOutcome = interrupted.outcome;
      if (!reachedByItself && typeof handle === "string") {
        say(`resuming the run with ${how_found}`);
        const resumed = await plainRun(stage, task, `run-${name.replaceAll(" ", "-")}-resumed`, { resume: { handle } });
        say(`the resumed run ${endedLine(resumed)}`);
        finalOutcome = resumed.outcome;
        row(`${name}: the resumed run achieves`, resumed.outcome.status === "achieved", [`The resumed run ended "${resumed.outcome.status}": ${said(resumed.outcome) || "no words"}.`], RESUME_FORGETS_ACTS);
      } else if (reachedByItself) {
        say("the program's own run went on through the restart and achieved");
      }

      // No lasting act twice: the boost is switched on once and off once, in this order, and the tank got warm.
      const acts = stage.client.acts().slice(first);
      const switches = acts.filter((act) => act.action === "switch" && act.status === "succeeded").map((act) => act.params.on);
      const waits = acts.filter((act) => act.action === "wait_until" && act.status === "succeeded");
      const after = await stage.client.state();
      const reasons = [];
      if (JSON.stringify(switches) !== JSON.stringify([true, false])) reasons.push(`The boost was switched [${switches.join(", ")}] (true is on), and the task asked for on once, then off once.`);
      if (!waits.some((act) => act.facts?.after >= WARM)) reasons.push(`No wait ended with the tank at ${WARM} or more. The waits ended at [${waits.map((act) => act.facts?.after).join(", ")}].`);
      if (after.values["tank.boost"] !== "off") reasons.push(`The boost is "${after.values["tank.boost"]}" at the end, and the task asked for it off.`);
      for (const [key, was] of Object.entries(before.values)) {
        if (["clock.seconds", "hall.temperature", "tank.temperature", "tank.boost"].includes(key)) continue;
        if (after.values[key] !== was) reasons.push(`${key} went from ${JSON.stringify(was)} to ${JSON.stringify(after.values[key])}, and the task did not ask for that.`);
      }
      row(`${name}: the lasting acts were made once`, reasons.length === 0, reasons, hard ? undefined : STOP_LOSES_RUN);
      row(`${name}: the answer says it achieved`, finalOutcome.status === "achieved" && finalOutcome.verdict !== "refuted", [`The last answer is "${finalOutcome.status}".`], hard ? RESUME_FORGETS_ACTS : STOP_LOSES_RUN);
    }
    // Whatever the restarts did, the Flow still replays with no model call.
    await run(4, { label: "4 replay after both" });
  }
};
