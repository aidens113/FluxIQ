// The commands world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the storeroom's state, and a simulated model that decides from one request alone. A code a
// command needs is read from what the request shows an earlier command answered, never from here.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { amend, callTool, follow, noData, runNode, step, Stuck } from "../../lib/decisions.mjs";
import { answersOf, askedOf, draftOf } from "../../lib/request.mjs";
import { act, edit, walk } from "../orders/walk.mjs";

/** One act as a short text, so two can be compared and a reason can name one. */
function actText(action, params) {
  return `${action} ${JSON.stringify(params)}`;
}

/** Adds a reason unless the commands the client performed are exactly `wanted`, in that order, each done once and none failed. */
function checkActs(reasons, acts, wanted) {
  const made = acts.map((act) => actText(act.action, act.params));
  const asked = wanted.map(([action, params]) => actText(action, params));
  for (const act of acts.filter((each) => each.status !== "succeeded")) reasons.push(`The command ${actText(act.action, act.params)} ended ${act.status}: ${act.error ?? "no reason given"}.`);
  if (JSON.stringify(made) !== JSON.stringify(asked)) reasons.push(`The client performed [${made.join("; ")}], and the task asked for exactly, in this order, [${asked.join("; ")}].`);
}

/** Adds a reason for every part whose count is not what it should be: down by `taken[code]` for the codes it names, as before for the rest; and for the slips. */
function checkStock(reasons, before, after, taken) {
  for (const was of before.parts) {
    const now = after.parts.find((part) => part.code === was.code);
    const wanted = was.onHand - (taken[was.code] ?? 0);
    if (now?.onHand !== wanted) reasons.push(`${was.code} (${was.name}) has ${now?.onHand} on hand; it had ${was.onHand}, and the task asked for ${wanted}.`);
  }
  const slips = after.slips.slice(before.slips.length);
  const wantedSlips = Object.entries(taken).map(([code, count]) => `${code} x${count}`);
  const gotSlips = slips.map((slip) => `${slip.code} x${slip.taken}`);
  if (JSON.stringify([...gotSlips].sort()) !== JSON.stringify([...wantedSlips].sort())) reasons.push(`The run left the slips [${gotSlips.join("; ")}], and the task asked for exactly [${wantedSlips.join("; ")}].`);
}

/** The code of the part the storeroom's own truth gives `name`. Only an oracle may ask: it reads the world's state. */
function codeOf(state, name) {
  return state.parts.find((part) => part.name === name)?.code;
}

/**
 * What the request shows the command of the step `stepId` answered: its rows. A model reads an
 * answer where Core put it in the request, so this reads only the request.
 */
export function rowsAnswered(request, stepId) {
  const answer = answersOf(request).filter((each) => each.callId === stepId || each.callId?.startsWith(`${stepId}.`)).at(-1);
  const data = answer?.value?.data ?? answer?.value?.value?.data ?? answer?.value;
  const rows = data?.rows;
  if (!Array.isArray(rows)) throw new Stuck(`The request does not show the rows the "${stepId}" command answered. It shows: ${JSON.stringify(answer?.value)}`);
  // The request shows a read as its columns and, for each row, a list of cells in that order.
  const columns = data.columns;
  return rows.map((row) => (Array.isArray(row) && Array.isArray(columns) ? Object.fromEntries(columns.map((column, index) => [typeof column === "string" ? column : column.name ?? column.key, row[index]])) : row));
}

/** The number of the draft's step that the call `callId` made, as the request's draft shows it. */
function draftStep(request, callId) {
  const found = draftOf(request).find((each) => each.callId === callId || each.callId?.startsWith(`${callId}.`));
  if (!found) throw new Stuck(`The draft the request shows has no step made by the call "${callId}": ${JSON.stringify(draftOf(request))}`);
  return found.step;
}

/**
 * The edit that makes a chain general: the steps after a lookup are done for each row the lookup answered (one), with the
 * part's code taken from that row, never typed as the first run's. `through` is the last of those steps' call ids.
 */
function chainOver(request, { lookup, first, through }) {
  const steps = [first, ...(through === first ? [] : [through])];
  return edit(
    "chain",
    () => amend(
      { step: draftStep(request, first), change: "repeat", over: draftStep(request, lookup), ...(through === first ? {} : { through: draftStep(request, through) }) },
      ...steps.map((callId) => ({ step: draftStep(request, callId), change: "bind", input: { code: { $row: "code" } } }))
    ),
    (_request, answers) => answers.some((answer) => answer.kind === "amendment" && answer.code === "applied")
  );
}

/** The one code the lookup of the step `stepId` answered. */
function codeFound(request, stepId) {
  const rows = rowsAnswered(request, stepId);
  if (rows.length !== 1 || typeof rows[0]?.code !== "string") throw new Stuck(`The lookup answered ${rows.length} row(s), and the plan needs exactly one part with a code: ${JSON.stringify(rows)}`);
  return rows[0].code;
}

const oneTake = ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one take";

const takeTwo = defineFluxNode({
  name: "commands.take-two",
  runtime: "commands",
  start: "counter",
  goal: "Take 2 units of the part coded B-2040 from the storeroom, in one go. Do nothing else.",
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneTake
});

const takeAsked = defineFluxNode({
  name: "commands.take-asked",
  runtime: "commands",
  start: "counter",
  goal: "The keeper is asked for {count} units of the part whose code is {code}: take them from the storeroom in one go. Do nothing else.",
  inputs: z.object({ code: z.string(), count: z.number().int() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneTake
});

const findTakeCount = defineFluxNode({
  name: "commands.find-take-count",
  runtime: "commands",
  start: "counter",
  goal: "Find the part named brass hinge, then take 3 units of the part that was found, in one go, then count what is left of that part. Do nothing else.",
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneTake
});

const findTakeAsked = defineFluxNode({
  name: "commands.find-take-asked",
  runtime: "commands",
  start: "counter",
  // The input is not called "count": a Flow input named as an output of a step in the Flow is refused as shadowed (flow_draft.input_shadowed).
  goal: "Look up the part named {name}, then take {units} units of the part that was found, in one go. Do nothing else.",
  inputs: z.object({ name: z.string(), units: z.number().int() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneTake
});

const findTakeCopied = defineFluxNode({
  name: "commands.find-take-copied",
  runtime: "commands",
  start: "counter",
  goal: "Find which part goes by the name {name} and take {units} units of that part, in one go. Do nothing else.",
  inputs: z.object({ name: z.string(), units: z.number().int() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: oneTake
});

const part = z.object({ code: z.string(), name: z.string(), onHand: z.number() });

const listShelf = defineFluxNode({
  name: "commands.list-shelf",
  runtime: "commands",
  start: "counter",
  goal: "Read shelf C. Give every part on it in the storeroom's own order, each with its code, its name and how many units are on hand, as the storeroom writes them. Change nothing.",
  scope: { acts: [] },
  outputs: z.object({ parts: z.array(part) }),
  check: ({ outputs }) => outputs.parts.length > 0 || "the shelf has parts"
});

export default [
  {
    // An act: one command with two parameters, both written in the goal.
    name: "take-two",
    node: takeTwo,
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task takes parts out and asks for no data.")),
        step("take", (callId) => runNode(callId, "commands.take", { code: "B-2040", count: 2 }, ["modify_existing"]))
      ], "Two units of B-2040 are taken.");
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkActs(reasons, acts, [["take", { code: "B-2040", count: 2 }]]);
      checkStock(reasons, before, after, { "B-2040": 2 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act whose two parameters are given from outside, a text and a number. Later runs give others.
    name: "take-asked",
    node: takeAsked,
    inputs: [{ code: "W-1180", count: 5 }, { code: "G-6123", count: 12 }, { code: "B-20", count: 1 }, { code: "W-1180", count: 40 }],
    simulate(request) {
      // Both values are the run's inputs, so the call names them: the Flow takes each from its run.
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task takes parts out and asks for no data.")),
        step("take", (callId) => runNode(callId, "commands.take", { code: { $input: "code" }, count: { $input: "count" } }, ["modify_existing"]))
      ], "The units asked for are taken.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["take", { code: inputs.code, count: inputs.count }]]);
      checkStock(reasons, before, after, { [inputs.code]: inputs.count });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A chain of three: look a part up by name, act on the code that was answered, read what the act left.
    name: "find-take-count",
    node: findTakeCount,
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task takes parts out and asks for no data.")),
        act("find", (callId) => runNode(callId, "commands.find", { name: "brass hinge" })),
        act("take", (callId) => runNode(callId, "commands.take", { code: codeFound(request, "find"), count: 3 }, ["modify_existing"])),
        act("count", (callId) => runNode(callId, "commands.count", { code: codeFound(request, "find") })),
        chainOver(request, { lookup: "find", first: "take", through: "count" })
      ], "Three brass hinges are taken and what is left is counted.");
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      const code = codeOf(before, "brass hinge");
      checkActs(reasons, acts, [["find", { name: "brass hinge" }], ["take", { code, count: 3 }], ["count", { code }]]);
      const counted = acts.find((act) => act.action === "count" && act.status === "succeeded");
      const wanted = before.parts.find((each) => each.code === code).onHand - 3;
      if (counted && counted.facts?.onHand !== wanted) reasons.push(`The count read ${counted.facts?.onHand}, and after the take ${wanted} are left.`);
      checkStock(reasons, before, after, { [code]: 3 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // The same chain with the name given from outside. A later run names another part, so the code
    // its take needs is the one that run's own lookup answers.
    name: "find-take-asked",
    node: findTakeAsked,
    inputs: [{ name: "copper elbow", units: 4 }, { name: "pine shim", units: 7 }, { name: "brass hinge plate", units: 2 }, { name: "copper elbow", units: 9 }],
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task takes parts out and asks for no data.")),
        act("find", (callId) => runNode(callId, "commands.find", { name: { $input: "name" } })),
        act("take", (callId) => runNode(callId, "commands.take", { code: codeFound(request, "find"), count: { $input: "units" } }, ["modify_existing"])),
        chainOver(request, { lookup: "find", first: "take", through: "take" })
      ], "The units asked for are taken from the part that was found.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      const code = codeOf(before, inputs.name);
      checkActs(reasons, acts, [["find", { name: inputs.name }], ["take", { code, count: inputs.units }]]);
      checkStock(reasons, before, after, { [code]: inputs.units });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // WD-4's chain as its run made it: the take is one step after the lookup, with no repeat over the lookup's rows, and
    // its code is the one the lookup answered. The model carries that code from the answer into the take by reference,
    // the first row's code of what the lookup step answered, so a later run takes from the part its own lookup finds.
    // A plan that typed the code it read would make a Flow that takes the first run's part on every run.
    name: "find-take-copied",
    node: findTakeCopied,
    inputs: [{ name: "copper elbow", units: 4 }, { name: "pine shim", units: 7 }, { name: "brass hinge plate", units: 2 }, { name: "copper elbow", units: 9 }],
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task takes parts out and asks for no data.")),
        act("find", (callId) => runNode(callId, "commands.find", { name: { $input: "name" } })),
        act("take", (callId) => {
          // The lookup answered one part; its code is carried from that answer, never typed.
          codeFound(request, "find");
          return runNode(callId, "commands.take", { code: { $step: draftStep(request, "find"), output: "rows", path: "0.code" }, count: { $input: "units" } }, ["modify_existing"]);
        })
      ], "The units asked for are taken from the part that was found.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      const code = codeOf(before, inputs.name);
      checkActs(reasons, acts, [["find", { name: inputs.name }], ["take", { code, count: inputs.units }]]);
      checkStock(reasons, before, after, { [code]: inputs.units });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: every row of a read, checked record by record.
    name: "list-shelf",
    node: listShelf,
    simulate(request) {
      return follow(request, [
        step("read", (callId) => runNode(callId, "commands.shelf", { shelf: "C" })),
        step("shape", (callId) => callTool(callId, "core.set_result_processing", { process: {}, why: "Every part of the shelf is wanted, in the storeroom's own order, with all three of its columns." }))
      ], "The whole shelf is read.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      checkActs(reasons, acts, [["shelf", { shelf: "C" }]]);
      const got = result.outputs?.parts;
      const wanted = before.parts.filter((each) => each.shelf === "C").map(({ code, name, onHand }) => ({ code, name, onHand }));
      if (!Array.isArray(got)) {
        reasons.push("The result holds no parts.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} parts, and shelf C has ${wanted.length}.`);
        wanted.forEach((row, index) => {
          if (JSON.stringify(got[index]) !== JSON.stringify(row)) reasons.push(`Part ${index + 1} is ${JSON.stringify(got[index])}, and the shelf has ${JSON.stringify(row)}.`);
        });
      }
      checkStock(reasons, before, after, {});
      return { ok: reasons.length === 0, reasons };
    }
  }
];
