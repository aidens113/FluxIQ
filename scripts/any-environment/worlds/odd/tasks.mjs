// The odd world's tasks: one for each unusual thing its definition does.
//
//   hidden-key  the identity attribute is named `key` and is hidden; no request may read as withheld.
//   set-dial    the lasting action is named `set_number`.
//   read-notes  data cells name a node's own ref and use words like withheld and secret.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { callTool, follow, noData, runNode, step, Stuck } from "../../lib/decisions.mjs";
import { askedOf, idOf } from "../../lib/request.mjs";

const START = { north: 12, south: 30, pantry: 7, dial: 0 };

/** The simulated model reads only its request. When any text of it reads as held back, that is the finding. */
function noWithheld(request) {
  const text = JSON.stringify(request);
  const found = /\[withheld\]|value_withheld/iu.exec(text);
  if (found) {
    const at = text.indexOf(found[0]);
    throw new Stuck(`Some text of the request reads as withheld, though nothing in this world is secret: "...${text.slice(Math.max(0, at - 120), at + 80)}..."`);
  }
}

function checkValues(reasons, before, after, wanted) {
  for (const [key, was] of Object.entries(before.values)) {
    const now = after.values[key];
    const want = key in wanted ? wanted[key] : was;
    if (now !== want) reasons.push(`${key} is ${now}, and the task asked for ${want}.`);
  }
}

function checkActs(reasons, acts, wanted) {
  const text = (action, params) => `${action} ${JSON.stringify(params)}`;
  const made = acts.map((act) => text(act.action, { ...act.params }));
  for (const act of acts.filter((each) => each.status !== "succeeded")) reasons.push(`The act ${act.action} ended ${act.status}: ${act.error ?? "no reason given"}.`);
  const asked = wanted.map(([action, params]) => text(action, params));
  if (JSON.stringify(made) !== JSON.stringify(asked)) reasons.push(`The client performed [${made.join("; ")}], and the task asked for exactly [${asked.join("; ")}].`);
}

const hiddenKey = defineFluxNode({
  name: "odd.hidden-key",
  runtime: "odd",
  start: "cabinet",
  goal: "Put {amount} items into the north drawer. Change nothing else.",
  inputs: z.object({ amount: z.number().int() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const setDial = defineFluxNode({
  name: "odd.set-dial",
  runtime: "odd",
  start: "cabinet",
  goal: "Turn the number dial to {value}. Change nothing else.",
  inputs: z.object({ value: z.number().int() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const note = z.object({ drawer: z.string(), says: z.string() });

const readNotes = defineFluxNode({
  name: "odd.read-notes",
  runtime: "odd",
  start: "cabinet",
  goal: "Read the cabinet's notes. Give every note in the cabinet's own order, each with its drawer and what it says, as the cabinet writes them. Change nothing.",
  scope: { acts: [] },
  outputs: z.object({ notes: z.array(note) }),
  check: ({ outputs }) => outputs.notes.length > 0 || "the cabinet has notes"
});

export default [
  {
    // D1: an attribute named `key`, hidden. Later runs give other amounts, and a replay types those.
    name: "hidden-key",
    node: hiddenKey,
    inputs: [{ amount: 5 }, { amount: 11 }, { amount: 2 }, { amount: 40 }],
    simulate(request) {
      noWithheld(request);
      const asked = askedOf(request, hiddenKey);
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes one drawer and asks for no data.")),
        step("fill", (callId) => runNode(callId, "odd.restock", { target: idOf(request, '"North drawer"'), amount: Number(asked.amount) }, ["modify_existing"]))
      ], "The north drawer holds the items put in.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["restock", { amount: inputs.amount }]]);
      checkValues(reasons, before, after, { north: before.values.north + inputs.amount });
      if (acts[0] && acts[0].refs?.target !== "north") reasons.push(`The act named ${acts[0].refs?.target}, and the task is about north.`);
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // D2: a lasting action named `set_number`.
    name: "set-dial",
    node: setDial,
    inputs: [{ value: 17 }, { value: 63 }, { value: 4 }, { value: 99 }],
    simulate(request) {
      const asked = askedOf(request, setDial);
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task turns a dial and asks for no data.")),
        step("turn", (callId) => runNode(callId, "odd.set_number", { target: idOf(request, '"Number dial"'), value: Number(asked.value) }, ["modify_existing"]))
      ], "The dial is at the number asked for.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      checkActs(reasons, acts, [["set_number", { value: inputs.value }]]);
      checkValues(reasons, before, after, { dial: inputs.value });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // D5: data cells that name a node's own ref and use held-back-sounding words.
    name: "read-notes",
    node: readNotes,
    pendingOn: {
      task: "t1134 round 3",
      why: "The client library blanks every data cell that holds the words of a node ref or of a hidden value (D5, environment_client.text_withheld): the drawer column and two of the notes read as withheld text, and the rows that then look alike are removed as repeats, so 2 of the 4 notes arrive."
    },
    simulate(request) {
      return follow(request, [
        step("read", (callId) => runNode(callId, "odd.notes", {})),
        step("shape", (callId) => callTool(callId, "core.set_result_processing", { process: {}, why: "Every note is wanted, in the cabinet's own order, with both columns." }))
      ], "The whole of the notes is read.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      checkActs(reasons, acts, [["notes", {}]]);
      const got = result.outputs?.notes;
      const wanted = before.notes;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no notes.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} notes, and the cabinet has ${wanted.length}.`);
        wanted.forEach((row, index) => {
          if (JSON.stringify(got[index]) !== JSON.stringify(row)) reasons.push(`Note ${index + 1} is ${JSON.stringify(got[index])}, and the cabinet has ${JSON.stringify(row)}.`);
        });
      }
      checkValues(reasons, before, after, {});
      return { ok: reasons.length === 0, reasons };
    }
  }
];
