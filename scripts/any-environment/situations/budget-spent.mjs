// A run's budget is spent, and more is added.
//
// A task is given a budget of a quarter of a cent, so the simulated model's third call (a thousandth
// of a dollar each) goes past it. What a developer expects: the run ends `budget_out` in plain words
// with what it cost and a handle to carry it on; resuming that handle with more budget goes on with
// the same run and achieves, with each lasting act made once over the two; and the next run replays.

import { endedLine, plainRun, said, verdict } from "../lib/situations/parts.mjs";

/** What the simulated model charges for one call, in dollars (`lib/simulated-model.mjs`). */
const PER_CALL_USD = 0.001;
const SMALL_BUDGET_USD = 0.0025;
const ADDED_BUDGET_USD = 1;
const BAD_RECORDING = { task: "defect WF-5", why: "The budget-out run's recording holds no session view, so the resume fails offline_engine_failed (as WF-2)." };

export default {
  about: "a small budget ends the run budget_out with what it cost; a resume with more budget goes on, achieves and makes no act twice",
  world: "hub",
  task: "set-two",
  async play({ stage, task, run, row, say }) {
    await stage.start();
    const inputs = task.inputs[0];
    const before = await stage.client.state();

    say(`running the task with a budget of $${SMALL_BUDGET_USD}`);
    const spent = await plainRun(stage, task, "budget-spent", { inputs, overrides: { budgetUsd: SMALL_BUDGET_USD } });
    say(`the run ${endedLine(spent)}`);
    const out = spent.outcome;
    const answered = spent.calls.filter((call) => call.error === undefined).length;
    row("1 it ended budget_out", out.status === "budget_out", [`The run ended "${out.status}": ${said(out) || "no words"}.`]);
    row("1 it says what it cost", typeof out.cost?.usd === "number" && out.cost.usd > 0 && Math.abs(out.cost.usd - PER_CALL_USD * answered) < 1e-9, [
      `The run's cost is ${JSON.stringify(out.cost)}, and ${answered} model call(s) were answered at $${PER_CALL_USD} each.`
    ]);
    row("1 it never spent past the budget", typeof out.cost?.usd === "number" && out.cost.usd <= SMALL_BUDGET_USD, [`The run cost ${out.cost?.usd}, and its budget was ${SMALL_BUDGET_USD}.`]);
    row("1 it left a handle", typeof out.resumeHandle === "string", ["The run left no handle to carry it on with."]);

    if (typeof out.resumeHandle === "string") {
      say(`resuming with $${ADDED_BUDGET_USD} more`);
      const more = await plainRun(stage, task, "budget-added", { resume: { handle: out.resumeHandle, addBudgetUsd: ADDED_BUDGET_USD } });
      say(`the resumed run ${endedLine(more)}`);
      const after = await stage.client.state();
      const acts = [...spent.acts, ...more.acts];
      const oracle = verdict(task, { before, after, acts, result: more.outcome, inputs });
      row("2 the resume achieves", more.outcome.status === "achieved", [`The resumed run ended "${more.outcome.status}": ${said(more.outcome) || "no words"}.`], BAD_RECORDING);
      row("2 over the two runs each act was made once, as asked", oracle.ok, oracle.reasons);
      row("2 its cost goes on from the first run's", typeof more.outcome.cost?.usd === "number" && more.outcome.cost.usd >= (out.cost?.usd ?? 0), [`The first run cost ${out.cost?.usd}, and the resumed run reports ${more.outcome.cost?.usd}.`]);
    } else {
      row("2 the resume achieves", false, ["There was no handle to resume with."]);
    }
    await run(2, { label: "3 replay" });
  }
};
