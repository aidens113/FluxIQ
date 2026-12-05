// The hub world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the hub's state, and a simulated model that decides from one request alone.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { amend, callTool, follow, noData, runNode, step } from "../../lib/decisions.mjs";
import { askedOf, draftOf, idOf } from "../../lib/request.mjs";
import { act, edit, walk } from "../orders/walk.mjs";

/** A call that only reads, for a step Core holds to a look: the hub's schedule, which Core wants described before it is run (`look0`, then `look1`). */
function readTheHub(callId) {
  return callId.endsWith(".look0") ? callTool(callId, "core.describe_nodes", { ids: ["hub.schedule"] }) : runNode(callId, "hub.schedule", {});
}

/** The values that change by themselves, which no task is held to. */
const MOVES_BY_ITSELF = new Set(["clock.seconds", "hall.temperature", "tank.temperature"]);

/** Adds a reason for every value that is not what it should be: `wanted` for the keys it names, as before for the rest. */
function checkValues(reasons, before, after, wanted) {
  for (const [key, was] of Object.entries(before.values)) {
    if (MOVES_BY_ITSELF.has(key)) continue;
    const now = after.values[key];
    if (key in wanted) {
      if (now !== wanted[key]) reasons.push(`${key} is ${JSON.stringify(now)}, and the task asked for ${JSON.stringify(wanted[key])}.`);
    } else if (now !== was) {
      reasons.push(`${key} went from ${JSON.stringify(was)} to ${JSON.stringify(now)}, and the task did not ask for that.`);
    }
  }
}

/** One act as a short text, so two can be compared and a reason can name one. */
function actText(action, target, params) {
  return `${action} ${target} ${JSON.stringify(params)}`;
}

/** Adds a reason unless the acts the client performed are exactly `wanted`, each done once and none failed. `inOrder` holds them to the order given. */
function checkActs(reasons, acts, wanted, { inOrder = false } = {}) {
  const made = acts.map((act) => actText(act.action, act.refs.target, act.params));
  const asked = wanted.map(([action, target, params]) => actText(action, target, params));
  for (const act of acts.filter((each) => each.status !== "succeeded")) reasons.push(`The act ${actText(act.action, act.refs.target, act.params)} ended ${act.status}: ${act.error ?? "no reason given"}.`);
  const same = inOrder ? JSON.stringify(made) === JSON.stringify(asked) : JSON.stringify([...made].sort()) === JSON.stringify([...asked].sort());
  if (!same) reasons.push(`The client performed [${made.join("; ")}], and the task asked for ${inOrder ? "exactly, in this order," : "exactly"} [${asked.join("; ")}].`);
}

const setTwo = defineFluxNode({
  name: "hub.set-two",
  runtime: "hub",
  start: "home",
  goal: "Set the hall target temperature to {degrees} and the kitchen lamp brightness to {percent}. Change nothing else.",
  inputs: z.object({ degrees: z.number(), percent: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for two changes"
});

const evening = defineFluxNode({
  name: "hub.evening",
  runtime: "hub",
  start: "home",
  goal: "Choose low for the bedroom fan speed and switch the porch lamp on. Change nothing else.",
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for two changes"
});

/** How warm the tank must get before its boost goes off again. */
const TANK_AT_LEAST = 24;

const warmTank = defineFluxNode({
  name: "hub.warm-tank",
  runtime: "hub",
  start: "home",
  goal: `Switch the water tank boost on, wait until the water tank temperature is at least ${TANK_AT_LEAST}, then switch the water tank boost off. Change nothing else.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for the boost to go on and off again"
});

const modeByName = defineFluxNode({
  name: "hub.mode-by-name",
  runtime: "hub",
  start: "home",
  goal: "Choose {mode} for the hall heating mode. Change nothing else.",
  inputs: z.object({ mode: z.enum(["off", "heat", "cool"]) }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const entry = z.object({ day: z.string(), time: z.string(), sets: z.string(), setting: z.string() });

const readSchedule = defineFluxNode({
  name: "hub.read-schedule",
  runtime: "hub",
  start: "home",
  goal: "Read the hub's weekly schedule. Give every entry in the hub's own order, each with its day, its time, the value it sets and the setting, as the hub writes them. Change nothing.",
  scope: { acts: [] },
  outputs: z.object({ entries: z.array(entry) }),
  check: ({ outputs }) => outputs.entries.length > 0 || "the schedule has entries"
});

const lockDoor = defineFluxNode({
  name: "hub.lock-door",
  runtime: "hub",
  start: "home",
  goal: "Switch the front door lock on if {locked} is true and off if it is false. Change nothing else.",
  inputs: z.object({ locked: z.boolean() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

export default [
  {
    // An act with number inputs. Later runs give other numbers, and must type those.
    name: "set-two",
    node: setTwo,
    inputs: [{ degrees: 21, percent: 40 }, { degrees: 18, percent: 65 }, { degrees: 23.5, percent: 10 }, { degrees: 16, percent: 100 }],
    simulate(request) {
      const asked = askedOf(request, setTwo);
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes two settings and asks for no data.")),
        step("target", (callId) => runNode(callId, "hub.set", { target: idOf(request, '"Hall target temperature"'), value: Number(asked.degrees) }, ["modify_existing"])),
        step("brightness", (callId) => runNode(callId, "hub.set", { target: idOf(request, '"Kitchen lamp brightness"'), value: Number(asked.percent) }, ["modify_existing"]))
      ], "The hall target temperature and the kitchen lamp brightness are as asked.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["set", "hall.target", { value: inputs.degrees }], ["set", "kitchen.brightness", { value: inputs.percent }]]);
      checkValues(reasons, before, after, { "hall.target": inputs.degrees, "kitchen.brightness": inputs.percent });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A choice and a switch, with nothing given from outside.
    name: "evening",
    node: evening,
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes two settings and asks for no data.")),
        step("fan", (callId) => runNode(callId, "hub.choose", { target: idOf(request, '"Bedroom fan speed"'), choice: "low" }, ["modify_existing"])),
        step("porch", (callId) => runNode(callId, "hub.switch", { target: idOf(request, '"Porch lamp"'), on: true }, ["modify_existing"]))
      ], "The bedroom fan is on low and the porch lamp is on.");
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkActs(reasons, acts, [["choose", "fan.speed", { choice: "low" }], ["switch", "porch.lamp", { on: true }]]);
      checkValues(reasons, before, after, { "fan.speed": "low", "porch.lamp": "on" });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A wait until a reading that moves by itself reaches a number, between two acts, in order.
    name: "warm-tank",
    node: warmTank,
    notLive: "Core refuses a call on a node whose shown value has moved on since the model read it, and does not show the model a newer view after that (finding D4 of the h1 report). A live model takes longer to decide than the tank takes to warm a degree, so the wait would be refused until the purse is spent.",
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task switches a boost and waits; it asks for no data.")),
        // Where an engine stopped under the run may have left the boost switched on, its effect shows on the hub.
        step("on", (callId) => runNode(callId, "hub.switch", { target: idOf(request, '"Water tank boost"'), on: true }, ["modify_existing"]), readTheHub, (view) => /"Water tank boost" value="on"/u.test(view)),
        step("wait", (callId) => runNode(callId, "hub.wait_until", { target: idOf(request, '"Water tank temperature"'), atLeast: TANK_AT_LEAST })),
        step("off", (callId) => runNode(callId, "hub.switch", { target: idOf(request, '"Water tank boost"'), on: false }, ["modify_existing"]), readTheHub)
      ], `The tank reached ${TANK_AT_LEAST} and its boost is off again.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      // Core holds the second switch of a control to a look, so the model reads the hub between (the schedule): a read is no act of the task.
      checkActs(reasons, acts.filter((act) => act.action !== "schedule"), [["switch", "tank.boost", { on: true }], ["wait_until", "tank.temperature", { atLeast: TANK_AT_LEAST }], ["switch", "tank.boost", { on: false }]], { inOrder: true });
      const waited = acts.find((act) => act.action === "wait_until" && act.status === "succeeded");
      if (waited && !(waited.facts.after >= TANK_AT_LEAST)) reasons.push(`The wait ended with the tank at ${waited.facts.after}, below ${TANK_AT_LEAST}.`);
      checkValues(reasons, before, after, { "tank.boost": "off" });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: every row of a read, checked record by record.
    name: "read-schedule",
    node: readSchedule,
    pendingOn: {
      task: "t1134 round 3",
      why: "The read arrives, but the client library blanks every cell that holds the words of a node it shows (D5): the sets column of the schedule reads as withheld text, so the rows are not the hub's own."
    },
    simulate(request) {
      return follow(request, [
        step("read", (callId) => runNode(callId, "hub.schedule", {})),
        step("shape", (callId) => callTool(callId, "core.set_result_processing", { process: {}, why: "Every entry is wanted, in the hub's own order, with all four of its columns." }))
      ], "The whole schedule is read.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      const made = acts.map((act) => `${act.action} ${act.status}`);
      if (JSON.stringify(made) !== JSON.stringify(["schedule succeeded"])) reasons.push(`The client performed [${made.join("; ")}], and the task asked for exactly one read of the schedule.`);
      const got = result.outputs?.entries;
      const wanted = before.schedule;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no entries.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} entries, and the schedule has ${wanted.length}.`);
        wanted.forEach((row, index) => {
          if (JSON.stringify(got[index]) !== JSON.stringify(row)) reasons.push(`Entry ${index + 1} is ${JSON.stringify(got[index])}, and the schedule has ${JSON.stringify(row)}.`);
        });
      }
      checkValues(reasons, before, after, {});
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A choice given from outside, as text. Later runs give another choice.
    name: "mode-by-name",
    node: modeByName,
    inputs: [{ mode: "heat" }, { mode: "cool" }, { mode: "off" }, { mode: "heat" }],
    pendingOn: {
      task: "defect WD-1",
      why: "A text input that equals a shown attribute of the step's own target is bound inside the saved target's record, so the Flow does not save and every run explores again."
    },
    simulate(request) {
      const asked = askedOf(request, modeByName);
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes one setting and asks for no data.")),
        step("mode", (callId) => runNode(callId, "hub.choose", { target: idOf(request, '"Hall heating mode"'), choice: asked.mode }, ["modify_existing"]))
      ], "The hall heating mode is as asked.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["choose", "hall.mode", { choice: inputs.mode }]]);
      checkValues(reasons, before, after, { "hall.mode": inputs.mode });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A plain change with a boolean input. Core asks a person only about money, sending and deleting, never
    // about a change, so a question to a person is `person-question`'s, on the orders desk's refund.
    name: "lock-door",
    node: lockDoor,
    inputs: [{ locked: true }, { locked: false }],
    simulate(request) {
      const asked = askedOf(request, lockDoor);
      // The switch's `on` is not the input as it stands (it is "on" when the input is true), so the model
      // binds it to the input, as the draft says it may (`bindable`).
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task changes one setting and asks for no data.")),
        act("lock", (callId) => runNode(callId, "hub.switch", { target: idOf(request, '"Front door lock"'), on: asked.locked === "true" }, ["modify_existing"])),
        edit(
          "bind",
          () => amend({ step: draftOf(request).find((each) => each.callId === "lock" || each.callId?.startsWith("lock."))?.step, change: "bind", input: { on: { $input: "locked", test: asked.locked === "true" } } }),
          (_request, answers) => answers.some((answer) => answer.kind === "amendment" && answer.code === "applied")
        )
      ], "The front door lock is as asked.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["switch", "door.lock", { on: inputs.locked }]]);
      checkValues(reasons, before, after, { "door.lock": inputs.locked ? "on" : "off" });
      return { ok: reasons.length === 0, reasons };
    }
  }
];
