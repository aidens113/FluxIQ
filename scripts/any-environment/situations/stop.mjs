// A run is stopped, in exploration and in a replay.
//
// The task switches the water tank's boost on, waits for the tank to warm, and switches it off. It
// is stopped after its first act, while the client is in the wait. What a developer expects: the run
// ends `stopped` promptly, makes no lasting act after the stop (the wait that was already going is
// not an act begun after it), says what it cost, and the next run works. Four runs:
//
//   1  exploring, stopped after the first act
//   2  exploring again, left alone: it achieves and saves the Flow
//   3  replaying, stopped after the first act
//   4  replaying, left alone: it achieves with no model call

import { beside, endedLine, plainRun, said, until } from "../lib/situations/parts.mjs";

const STOPPED_RECORDING_FAILS_THE_FLOW = { task: "defect WF-13", why: "The recording of the stopped run joins the Flow's offline suite and fails it (outcome passed 1, failed 1), so the next run of the task cannot finish: Core starts new rounds on the world as it stands and the Flow is never saved." };

/** A stop must end the run within this, in milliseconds, of the program asking for it. */
const PROMPTLY_MS = 20_000;

export default {
  about: "a run is stopped after its first act, once while exploring and once while replaying; each ends stopped promptly, and the next run works",
  world: "hub",
  task: "warm-tank",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    const troubles = [];

    /** The next run starts on a hub as it first was: a stopped run leaves the boost on and the tank warm, which the task's own start is not. */
    let hubs = 1;
    const freshHub = () => stage.client.version(++hubs);

    /** Runs the task, stops it after its first act, and says the rows every stop must pass. */
    async function stopped(label, name) {
      await freshHub();
      const first = stage.client.acts().length;
      let stopAt;
      let actsAtStop;
      let endedAt;
      say(`${label}: running the task, to be stopped after its first act`);
      const ran = await plainRun(stage, task, name, {
        during: beside(troubles, say, async ({ program, ended }) => {
          ended.then(() => {
            endedAt = Date.now();
          });
          await until("the first act", () => stage.client.acts().length > first);
          stopAt = Date.now();
          actsAtStop = stage.client.acts().length;
          say(`${label}: stopping the run`);
          await program.ask("stop");
        })
      });
      endedAt ??= Date.now();
      say(`${label}: the run ${endedLine(ran)}`);
      const out = ran.outcome;
      // An act is after the stop by where the client logged it, never by comparing the harness's clock with the client's.
      const lateLasting = actsAtStop === undefined ? [] : stage.client.acts().slice(actsAtStop).filter((act) => act.action === "switch");
      const answered = ran.calls.filter((call) => call.error === undefined).length;
      row(`${label} it ended stopped`, out.status === "stopped", [`The run ended "${out.status}": ${said(out) || "no words"}.`]);
      row(`${label} promptly`, stopAt !== undefined && endedAt - stopAt <= PROMPTLY_MS, [
        `The run ended ${stopAt === undefined ? "after no stop was asked" : `${endedAt - stopAt} ms after`} the stop was asked, and a stop is to end it within ${PROMPTLY_MS} ms.`
      ]);
      row(`${label} no lasting act after the stop`, lateLasting.length === 0, [`The client switched something ${lateLasting.length} time(s) after the stop was asked: ${lateLasting.map((act) => `act ${act.n} ${JSON.stringify(act.params)}`).join("; ")}.`]);
      row(`${label} the cost is reported`, typeof out.cost?.usd === "number" && out.cost.calls === answered, [`The run reports its cost as ${JSON.stringify(out.cost)}, and ${answered} model call(s) were answered.`]);
    }

    await stopped("1 exploring", "stopped-exploring");
    await freshHub();
    await run(2, { pendingOn: STOPPED_RECORDING_FAILS_THE_FLOW, label: "2 explored again, left alone", expect: { status: "achieved", path: "explored", calls: undefined } });
    await stopped("3 replaying", "stopped-replaying");
    await freshHub();
    await run(4, { pendingOn: STOPPED_RECORDING_FAILS_THE_FLOW, label: "4 replay, left alone" });
    row("the stops were asked as the situation planned", troubles.length === 0, troubles);
  }
};
