// A lasting act is made and its answer is lost, both ways the stage offers.
//
// The rule this holds Core to: **an unanswered lasting call is unknown, never "did nothing"**, and a lasting act whose
// effect is unknown is never made a second time, also after the model has read. (Core answers such a call
// "orders.refund.unknown ... was not made again"; the simulated model then reads, as it is told, and makes the refund
// again without looking at what it read. Only Core's refusal, "attempt.act_effect_unknown", stops it, and the model
// counts the refund as done when Core says so. A careful model would hide a Core that let the second refund through.)
//
// The act is a refund: money. The client pays it back, writes it in its act log, and then either
// ends as a process before the answer leaves (the answer is truly lost: the client that comes back
// knows only that it began the act) or closes its connection (the answer leaves when it connects
// again). What a developer expects either way: the run still ends with the refund made, and the
// refund is in the desk's ledger exactly once, for that run and for every replay after it. The desk
// never refuses a second refund, so one made twice is two lines of the ledger.

import { until } from "../worlds/orders/around-runs.mjs";

export default {
  about: "a refund is made and its answer is lost, once by the client ending and once by its connection closing, and it is in the ledger once each time",
  world: "orders",
  task: "refund-part",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    const amounts = task.inputs.map((each) => each.amount);
    /** How many lines of the desk's ledger, and how many refunds of the act log, carry this amount. */
    const made = async (amount) => ({
      ledger: (await stage.client.state()).refunds.filter((each) => each.amount === amount).length,
      log: stage.client.acts().filter((each) => each.action === "refund" && each.status === "succeeded" && each.params.amount === amount).length
    });
    const once = async (label, amount) => {
      const { ledger, log } = await made(amount);
      row(label, ledger === 1 && log === 1, [`The refund of ${amount} is in the desk's ledger ${ledger} time(s) and in the act log ${log} time(s). It was to be made exactly once.`]);
    };
    /** What happens beside a run must never end the run's own account, so a failure here is said and kept for a row. */
    const troubles = [];
    const beside = (what) => async () => {
      try {
        await what();
      } catch (error) {
        troubles.push(error instanceof Error ? error.message : String(error));
        say(`beside the run: ${troubles.at(-1)}`);
      }
    };
    /** The client's process ends after the act, before its answer leaves; then the client is started again on its folder. */
    const clientEnds = beside(async () => {
      await until("the client's process to end after the refund", () => !stage.client.running());
      say("the client ended after the refund, before its answer left; starting it again");
      await stage.client.start();
    });
    /** The client closes its connection after the act, before its answer leaves; then it connects again. */
    const connectionCloses = beside(async () => {
      await until("the client to close its connection after the refund", async () => (await stage.client.status()).connection !== "connected");
      say("the client closed its connection after the refund, before its answer left; connecting again");
      await stage.client.comeBack();
    });

    // While the task is explored: the model's own call is the one whose answer never comes.
    await stage.client.exitAfterNextAct();
    await run(1, { label: "1 explored, answer lost", during: clientEnds, expect: { status: "achieved", path: "explored", calls: undefined }, pendingOn: { task: "t1134 round 3", why: "An unanswered refund is not a step of the draft, so after the settling read the Flow has no step and Core turns the completion down (answer_first.check_no: the draft has no read step yet). Made once and settled by reading is held; finishing is the unbuilt part." } });
    await once("1 made once", amounts[0]);

    // Run 1 saved no Flow (above), so this run explores again; its recording across the sessions the client came back as is read as one client's (t1142).
    await run(2, { label: "2 replay", pendingOn: { task: "t1134 round 3", why: "Run 1 ended without a Flow (the draft has no step for an unanswered refund that was settled by reading), so this run explores again rather than replaying; its refund is made once and right." } });
    await once("2 made once", amounts[1]);

    // While the Flow is replayed: the answer is held back and leaves when the client connects again.
    await stage.client.dropAfterNextAct();
    await run(3, { label: "3 replay, answer held back", during: connectionCloses, expect: { status: "achieved", path: undefined, calls: undefined } });
    await once("3 made once", amounts[2]);

    await run(4, { label: "4 replay" });
    await once("4 made once", amounts[3]);

    // While the Flow is replayed: the answer is truly lost.
    await stage.client.exitAfterNextAct();
    await run(5, { label: "5 replay, answer lost", during: clientEnds, expect: { status: "achieved", path: undefined, calls: undefined }, pendingOn: { task: "t1134 round 3", why: "The replay whose answer was lost made its refund once and settled it by reading; as in run 1, Core then turns the completion down (answer_first.check_no: the draft has no read step yet), so the run ends stopped." } });
    await once("5 made once", amounts[4]);

    await run(6, { label: "6 replay" });
    await once("6 made once", amounts[5]);

    row("the client ended and came back, and closed and connected again, as the situation asked", troubles.length === 0, troubles);
    const state = await stage.client.state();
    const asked = amounts.slice(0, 6);
    row("the ledger is the six refunds asked for", JSON.stringify(state.refunds.map((each) => each.amount)) === JSON.stringify(asked), [
      `The ledger holds the refunds [${state.refunds.map((each) => each.amount).join(", ")}], and the six runs asked for [${asked.join(", ")}], each once and in this order.`
    ]);
  }
};
