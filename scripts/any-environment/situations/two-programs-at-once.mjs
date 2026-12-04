// Two programs run at once against one engine and one client.
//
// What a developer expects: each run achieves its own task, each lasting act is made once for the
// run that asked for it, and neither run's acts or rows turn up in the other's result. Three
// pairs, one after another:
//
//   1  two different tasks, both exploring at once
//   2  the same two tasks, both replaying at once, with no model call
//   3  the same task twice at once, with other inputs each, replaying
//
// The simulated model keeps nothing between calls, so two explorations at once are answered
// as two would be one after another.

import { runTogether, said } from "../lib/situations/parts.mjs";
import { loadTask } from "../lib/worlds.mjs";

/** The acts of the run as `action target params`, sorted, so two lists can be compared whatever order they happened in. */
const textOf = (acts) => acts.map((act) => `${act.action} ${act.refs.target} ${JSON.stringify(act.params)}${act.status === "succeeded" ? "" : ` ${act.status}`}`).sort();

export default {
  about: "two programs run at once on one client: two different tasks, then the same two replaying, then one task twice",
  world: "hub",
  task: "set-two",
  async play({ stage, task: setTwo, row, say }) {
    await stage.start();
    const evening = await loadTask(stage.world, "evening");
    const [one, two, three, four] = setTwo.inputs;

    /** One pair of runs: how it ended, and the rows every pair must pass. */
    async function pair(label, name, jobs, wanted, { replayed }) {
      say(`${label}: running ${jobs.map((job) => `${job.task.name} ${JSON.stringify(job.inputs ?? {})}`).join(" and ")} at once`);
      const before = await stage.client.state();
      const together = await runTogether(stage, name, jobs);
      const after = await stage.client.state();
      for (const each of together.runs) say(`${label}: ${each.name} ended "${each.outcome.status}"${each.outcome.path ? `, ${each.outcome.path}` : ""}${said(each.outcome) ? `: ${said(each.outcome)}` : ""}`);
      row(`${label} both achieved${replayed ? " as replays" : ""}`, together.runs.every((each) => each.outcome.status === "achieved" && (!replayed || each.outcome.path === "replayed")), [
        `The runs ended ${together.runs.map((each) => `${each.name} "${each.outcome.status}"${each.outcome.path ? ` (${each.outcome.path})` : ""}`).join(" and ")}.`, ...together.alerts
      ]);
      row(`${label} no model call in a replay`, !replayed || together.calls.length === 0, [`The replays made ${together.calls.length} model call(s).`]);
      const made = textOf(together.acts);
      const asked = [...wanted].sort();
      row(`${label} each lasting act made once for the run that asked`, JSON.stringify(made) === JSON.stringify(asked), [`The client performed [${made.join("; ")}], and the runs asked for exactly [${asked.join("; ")}].`]);
      return { together, before, after };
    }
    const settings = (inputs) => [`set hall.target ${JSON.stringify({ value: inputs.degrees })}`, `set kitchen.brightness ${JSON.stringify({ value: inputs.percent })}`];
    const eveningActs = [`choose fan.speed ${JSON.stringify({ choice: "low" })}`, `switch porch.lamp ${JSON.stringify({ on: true })}`];

    // 1. Two different tasks, exploring at once.
    const explored = await pair("1", "different-explored", [
      { name: "set-two", task: setTwo, inputs: one },
      { name: "evening", task: evening, inputs: {} }
    ], [...settings(one), ...eveningActs], { replayed: false });
    const values = explored.after.values;
    row("1 the hub is as both asked", values["hall.target"] === one.degrees && values["kitchen.brightness"] === one.percent && values["fan.speed"] === "low" && values["porch.lamp"] === "on", [
      `The hub holds hall target ${values["hall.target"]}, kitchen brightness ${values["kitchen.brightness"]}, fan ${values["fan.speed"]} and porch lamp ${values["porch.lamp"]}.`
    ]);
    const resultText = Object.fromEntries(explored.together.runs.map((each) => [each.name, JSON.stringify(each.outcome.outputs ?? null)]));
    row("1 neither result holds the other's acts", !/fan|porch/iu.test(resultText["set-two"]) && !/hall|kitchen/iu.test(resultText.evening), [
      `The result of set-two is ${resultText["set-two"]} and the result of evening is ${resultText.evening}.`
    ]);

    // 2. The same two, replaying at once.
    await pair("2", "different-replayed", [
      { name: "set-two", task: setTwo, inputs: two },
      { name: "evening", task: evening, inputs: {} }
    ], [...settings(two), ...eveningActs], { replayed: true });

    // 3. The same task twice at once, with other inputs each.
    const twice = await pair("3", "same-twice", [
      { name: "first", task: setTwo, inputs: three },
      { name: "second", task: setTwo, inputs: four }
    ], [...settings(three), ...settings(four)], { replayed: true });
    // A result names its acts and not their values, so what it must not hold is the other run's acts: two, not four.
    const problems = twice.together.runs.flatMap((each) => {
      const named = each.outcome.outputs?.acts;
      return Array.isArray(named) && named.length === 2 ? [] : [`${each.name}'s result names ${Array.isArray(named) ? named.length : "no"} act(s): ${JSON.stringify(each.outcome.outputs ?? null)}. It was to name its own two.`];
    });
    row("3 each result holds its own run's two acts only", problems.length === 0, problems);
  }
};
