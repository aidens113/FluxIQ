// The field world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the instrument's state (and, for data, the rows in the result), and a simulated model that
// decides from one request alone.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { callTool, noData, runNode } from "../../lib/decisions.mjs";
import { answersOf, askedOf, idOf, linesOf } from "../../lib/request.mjs";
import { act, edit, walk } from "../orders/walk.mjs";
import { READINGS, placeOf, thousandth } from "./bench.mjs";

// ---------------------------------------------------------------------------------------------
// What the oracles share.

/** Every leaf of a JSON value by its dotted path. An empty list or object is a leaf too. */
function leaves(value, at = "", out = new Map()) {
  if (value === null || typeof value !== "object") return out.set(at, value);
  const entries = Object.entries(value);
  if (entries.length === 0) return out.set(at, Array.isArray(value) ? "[]" : "{}");
  for (const [key, each] of entries) leaves(each, at === "" ? key : `${at}.${key}`, out);
  return out;
}

/** Adds a reason for every part of the instrument's state that is not what it should be: `wanted` for the paths it names, as before for the rest. */
function checkState(reasons, before, after, wanted = {}) {
  const was = leaves(before);
  const now = leaves(after);
  for (const path of new Set([...was.keys(), ...now.keys(), ...Object.keys(wanted)])) {
    if (path in wanted) {
      if (now.get(path) !== wanted[path]) reasons.push(`${path} is ${JSON.stringify(now.get(path))}, and the task asked for ${JSON.stringify(wanted[path])}.`);
    } else if (was.get(path) !== now.get(path)) {
      reasons.push(`${path} went from ${JSON.stringify(was.get(path))} to ${JSON.stringify(now.get(path))}, and the task did not ask for that.`);
    }
  }
}

const textOf = (each) => `${each.action} ${each.refs.target ?? "-"} ${JSON.stringify(each.params)}`;

/**
 * Adds a reason for every act that did not succeed, and unless the acts that succeeded, leaving out
 * the ones `free` allows any number of, are exactly `wanted`, in that order.
 */
function checkActs(reasons, acts, wanted, free = () => false) {
  for (const each of acts.filter((one) => one.status !== "succeeded")) reasons.push(`The act ${textOf(each)} ended ${each.status}: ${each.error ?? "no reason given"}.`);
  const made = acts.filter((each) => each.status === "succeeded" && !free(each)).map(textOf);
  const asked = wanted.map(([action, target, params]) => `${action} ${target ?? "-"} ${JSON.stringify(params ?? {})}`);
  if (JSON.stringify(made) !== JSON.stringify(asked)) reasons.push(`The client performed [${made.join("; ")}], and the task asked for exactly, in this order, [${asked.join("; ")}].`);
}

/** What a run that dispenses once into `well` must leave: the well fuller by the volume, one more line of dispenses, the stage at the well. */
function dispensed(before, well, volume) {
  const line = before.dispenses.length;
  return {
    "stage.x": placeOf(well).x,
    "stage.y": placeOf(well).y,
    [`wells.${well}.holds`]: thousandth(before.wells[well].holds + volume),
    [`dispenses.${line}.well`]: well,
    [`dispenses.${line}.volume`]: volume,
    ...(line === 0 ? { dispenses: undefined } : {})
  };
}

// ---------------------------------------------------------------------------------------------
// What the simulated model reads off the instrument.

/** Where a well stands, read from its line of the view: `at="x 45 mm, y 27 mm"`. */
function placeShown(request, well) {
  const line = linesOf(request).find((each) => each.text.includes('kind="well"') && each.text.includes(`"${well}"`));
  const read = /at="x ([0-9.]+) mm, y ([0-9.]+) mm"/u.exec(line?.text ?? "");
  if (!read) throw new Error(`The view shows no place for well ${well}.`);
  return { x: Number(read[1]), y: Number(read[2]) };
}

const shows = (request, text) => linesOf(request).some((each) => each.text.includes(text));
const callDone = (answers, id) => answers.some((answer) => answer.done && (answer.callId === id || answer.callId?.startsWith(`${id}.`)));

/** A step that shows older readings until the view shows `text`, once for each press it takes, and is done for good once `then` has been made. */
function showOlderUntil(text, then) {
  return edit(
    "older",
    (_id, request) => runNode(`older.${answersOf(request).length}`, "field.more", { target: idOf(request, 'kind="control"', '"Show older readings"') }),
    (request, answers) => callDone(answers, then) || shows(request, text)
  );
}

/** The plan of a task that dispenses a volume into one well: move the stage to where the view says the well stands, then dispense. */
function dispenseInto(request, well, volume) {
  return walk(request, [
    act("declare", (callId) => noData(callId, "The task dispenses buffer and asks for no data.")),
    act("move", (callId) => runNode(callId, "field.move", placeShown(request, well), ["modify_existing"])),
    act("dispense", (callId) => runNode(callId, "field.dispense", { volume }, ["modify_existing"]))
  ], `Well ${well} holds ${volume} µL more.`);
}

/** The oracle of such a task: one dispense of the run's volume, and the stage moved to that well and nowhere else. */
function dispensedOnce(well) {
  return ({ before, after, acts, inputs }) => {
    const reasons = [];
    const there = placeOf(well);
    checkActs(reasons, acts, [["move", undefined, { x: there.x, y: there.y }], ["dispense", undefined, { volume: inputs.volume }]]);
    checkState(reasons, before, after, dispensed(before, well, inputs.volume));
    return { ok: reasons.length === 0, reasons };
  };
}

// ---------------------------------------------------------------------------------------------
// The FluxNodes.

const parkStage = defineFluxNode({
  name: "field.park-stage",
  runtime: "field",
  start: "bench",
  goal: "Move the stage to x {x} mm and y {y} mm, in one move. Change nothing else.",
  inputs: z.object({ x: z.number(), y: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one move"
});

const dispenseGoal = (well) => `Dispense {volume} µL of buffer into well ${well}, once. The stage may be moved only to where that well stands. Change nothing else.`;
const oneDispense = ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for one move of the stage and one dispense";

const dispenseB3 = defineFluxNode({
  name: "field.dispense-b3",
  runtime: "field",
  start: "bench",
  goal: dispenseGoal("B3"),
  inputs: z.object({ volume: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneDispense
});

const dispenseC2 = defineFluxNode({
  name: "field.dispense-c2",
  runtime: "field",
  start: "bench",
  goal: dispenseGoal("C2"),
  inputs: z.object({ volume: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneDispense
});

const correctOldest = defineFluxNode({
  name: "field.correct-oldest",
  runtime: "field",
  start: "bench",
  goal: "Set the correction of reading 1, the oldest reading of the log, to {offset} AU. Change nothing else.",
  inputs: z.object({ offset: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one correction"
});

const flushWaste = defineFluxNode({
  name: "field.clear-waste",
  runtime: "field",
  start: "bench",
  goal: "Clear the waste line of the instrument by running buffer through it once. Change nothing else.",
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one run through the waste line"
});

const reading = z.object({ number: z.number().int(), well: z.string(), absorbance: z.number(), temperature: z.number() });
const readLog = defineFluxNode({
  name: "field.read-log",
  runtime: "field",
  start: "bench",
  goal: "Read every reading the log holds, the older ones that are not shown at first included. Give them newest first, each with its number, its well, its absorbance in AU as a number and its temperature in °C as a number. Change nothing.",
  scope: { acts: [] },
  outputs: z.object({ readings: z.array(reading) }),
  check: ({ outputs }) => outputs.readings.length > 0 || "the log holds readings"
});

export default [
  {
    // An act with a place in a unit. Later runs give other places, zero and a fraction among them.
    name: "park-stage",
    node: parkStage,
    inputs: [{ x: 12.5, y: 40 }, { x: 0, y: 72 }, { x: 107.5, y: 0.5 }, { x: 63, y: 9 }],
    simulate(request) {
      const asked = askedOf(request, parkStage);
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task moves the stage and asks for no data.")),
        act("move", (callId) => runNode(callId, "field.move", { x: Number(asked.x), y: Number(asked.y) }, ["modify_existing"]))
      ], "The stage stands where it was asked to.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["move", undefined, { x: inputs.x, y: inputs.y }]]);
      checkState(reasons, before, after, { "stage.x": inputs.x, "stage.y": inputs.y });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act with a quantity in a unit, on a thing the act does not name: the well is whichever stands
    // under the nozzle, so the stage must first be moved to the place the view gives for it.
    name: "dispense-b3",
    node: dispenseB3,
    inputs: [{ volume: 12.5 }, { volume: 20 }, { volume: 7.5 }, { volume: 33 }],
    simulate: (request) => dispenseInto(request, "B3", Number(askedOf(request, dispenseB3).volume)),
    oracle: dispensedOnce("B3")
  },
  {
    // The same on well C2, which stands at x 27 mm, y 45 mm, with a first volume of 45 µL: a number the
    // person gave that is, by chance, also the stage's y. Later runs give other volumes, and the stage
    // must still go to y 45 mm.
    name: "dispense-c2",
    node: dispenseC2,
    pendingOn: {
      task: "defect WD-3",
      why: "A number the model read from the view (the well's y, 45) equals the first run's volume, so Core binds it to the volume input and a later run moves the stage to the wrong place."
    },
    inputs: [{ volume: 45 }, { volume: 18.5 }, { volume: 6 }, { volume: 30 }],
    simulate: (request) => dispenseInto(request, "C2", Number(askedOf(request, dispenseC2).volume)),
    oracle: dispensedOnce("C2")
  },
  {
    // A thing that is not in the view at first: older readings are shown six at a time, and the oldest
    // comes last. Later runs give other corrections, a negative one among them.
    name: "correct-oldest",
    node: correctOldest,
    inputs: [{ offset: 0.015 }, { offset: -0.02 }, { offset: 0.004 }, { offset: -0.011 }],
    simulate(request) {
      const asked = askedOf(request, correctOldest);
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task sets one correction and asks for no data.")),
        showOlderUntil('"Reading 1"', "correct"),
        act("correct", (callId) => runNode(callId, "field.correct", { target: idOf(request, 'kind="reading"', '"Reading 1"'), offset: Number(asked.offset) }, ["modify_existing"]))
      ], "Reading 1 has the correction asked for.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      // Showing older readings changes only what the log shows, so any number of those is right.
      checkActs(reasons, acts, [["correct", "rqx1", { offset: inputs.offset }]], (each) => each.action === "more");
      checkState(reasons, before, after, { "readings.1.correction": inputs.offset });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act whose goal says "clear", a word no action of the instrument is named with.
    name: "clear-waste",
    pendingOn: {
      task: "defect WD-2",
      why: "The goal says \"clear\", and no action of this instrument has clear, empty or erase in its name, so the run ends waiting_for_person (\"The steps this needs are not available here\") before any model call."
    },
    node: flushWaste,
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task runs the waste line once and asks for no data.")),
        act("flush", (callId) => runNode(callId, "field.flush", {}, ["modify_existing"]))
      ], "The waste line was run through once.");
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkActs(reasons, acts, [["flush", undefined, {}]]);
      checkState(reasons, before, after, { flushes: before.flushes + 1 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: a typed table, read whole only after the part of it that is not shown has been shown.
    name: "read-log",
    node: readLog,
    simulate(request) {
      return walk(request, [
        showOlderUntil('"Reading 1"', "export"),
        act("export", (callId) => runNode(callId, "field.readings", {})),
        act("shape", (callId) => callTool(callId, "core.set_result_processing", { process: { columns: ["number", "well", "absorbance", "temperature"] }, why: "Every reading is wanted, newest first, with its number, well, absorbance and temperature." }))
      ], "Every reading of the log is read.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      checkActs(reasons, acts, [["readings", undefined, {}]], (each) => each.action === "more");
      const exported = acts.find((each) => each.action === "readings" && each.status === "succeeded");
      if (exported && exported.facts.rows !== exported.facts.of) reasons.push(`The export read ${exported.facts.rows} of the log's ${exported.facts.of} readings: the older ones were not shown when it was made.`);
      const wanted = [...READINGS].reverse().map(({ number, well, absorbance, temperature }) => ({ number, well, absorbance, temperature }));
      const got = result.outputs?.readings;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no readings.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} readings, and the log holds ${wanted.length}.`);
        wanted.forEach((row, index) => {
          if (JSON.stringify(got[index]) !== JSON.stringify(row)) reasons.push(`Reading ${index + 1} of the result is ${JSON.stringify(got[index])}, and the log has ${JSON.stringify(row)}.`);
        });
      }
      checkState(reasons, before, after);
      return { ok: reasons.length === 0, reasons };
    }
  }
];
