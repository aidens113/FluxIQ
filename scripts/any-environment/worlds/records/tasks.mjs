// The records world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the ledger's state (and, for data, the rows in the result), and a simulated model that decides
// from one request alone.

import { defineFluxNode, z } from "@fluxiq/sdk";
import { amend, callTool, follow, noData, runNode, step } from "../../lib/decisions.mjs";
import { answersOf, askedOf, draftOf, idOf, linesOf } from "../../lib/request.mjs";
import { listedLines, SHOWN_COLUMNS, shownOf } from "./ledger.mjs";

/** The record the near twins stand around: its name, its town, and the line it is on. */
const TWIN = { name: "Harlow Timber Supply 12", town: "Whitby", line: 147 };
/** The record entered on two lines, and those lines. */
const TWICE = { name: "Castle Mill Feeds 7", lines: [66, 166] };
/** What the data task asks for: every record owing at least this that is not paused. */
const OWING_AT_LEAST = 900;

/** The rows of the newest view: the lines the list has on show, each `{ id, text }`. */
function rowsOf(request) {
  return linesOf(request).filter((line) => line.id && line.text.includes('kind="row"'));
}

/** Whether the field named `label` already holds `text`: typing it again would change nothing, and the world is never reset between runs. */
function holds(request, label, text) {
  return linesOf(request).some((line) => line.text.includes(`"${label}"`) && line.text.includes(`value="${text}"`));
}

/** The acts that change a record, out of everything the client performed. Typing into a field that narrows the list changes no record. */
function recordActs(acts) {
  return acts.filter((act) => act.action === "pause" || (act.action === "enter" && act.refs.target === "ctl-pane-limit"));
}

/**
 * Adds a reason for every line that is not as it should be: as `wanted` says for the lines it names
 * (`{ <line>: { <column>: <value> } }`), and as before for every other line and every other column.
 */
function checkLines(reasons, before, after, wanted) {
  const now = new Map(after.lines.map((line) => [line.line, line]));
  for (const was of before.lines) {
    const line = now.get(was.line);
    if (!line) {
      reasons.push(`Line ${was.line} (${was.name}) is gone.`);
      continue;
    }
    for (const column of SHOWN_COLUMNS) {
      const asked = wanted[was.line];
      if (asked && column in asked) {
        if (line[column] !== asked[column]) reasons.push(`Line ${was.line} (${was.name}, account ${was.account}) has ${column} ${JSON.stringify(line[column])}, and the task asked for ${JSON.stringify(asked[column])}.`);
      } else if (line[column] !== was[column]) {
        reasons.push(`Line ${was.line} (${was.name}, account ${was.account}) had its ${column} changed from ${JSON.stringify(was[column])} to ${JSON.stringify(line[column])}, and the task did not ask for that.`);
      }
    }
  }
  if (after.lines.length !== before.lines.length) reasons.push(`The ledger has ${after.lines.length} lines, and it had ${before.lines.length}.`);
}

/** Adds a reason unless the acts that change a record are exactly one succeeded `pause` to paused on each of `lines`, in any order. */
function checkPauses(reasons, acts, lines) {
  const made = recordActs(acts);
  for (const act of made.filter((each) => each.status !== "succeeded")) reasons.push(`The act ${act.action} on ${act.refs.target} ended ${act.status}: ${act.error ?? "no reason given"}.`);
  const paused = made.filter((act) => act.status === "succeeded").map((act) => (act.action === "pause" && act.params.paused === true ? act.facts.line : `${act.action} ${JSON.stringify(act.params)} on line ${act.facts?.line}`));
  const same = JSON.stringify([...paused].map(String).sort()) === JSON.stringify([...lines].map(String).sort());
  if (!same) reasons.push(`The client changed records with [${paused.join(", ")}] (a number is a line it paused), and the task asked for exactly one pause on each of the lines [${lines.join(", ")}].`);
}

const pauseOne = defineFluxNode({
  name: "records.pause-one",
  runtime: "records",
  start: "ledger",
  goal: `Pause the record named "${TWIN.name}" whose town is ${TWIN.town}. Change no other record.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const pauseBoth = defineFluxNode({
  name: "records.pause-both",
  runtime: "records",
  start: "ledger",
  goal: `The record named "${TWICE.name}" is entered on two lines. Pause both of its lines. Change no other record.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for two changes"
});

const setLimit = defineFluxNode({
  name: "records.set-limit",
  runtime: "records",
  start: "ledger",
  goal: "Go to the account {account} and set its credit limit to {limit}. Change no other record.",
  inputs: z.object({ account: z.string(), limit: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one change"
});

const owingRecord = z.object({
  account: z.number(),
  name: z.string(),
  town: z.string(),
  owed: z.number(),
  opened: z.string().date(),
  paused: z.boolean()
});
const OWING_COLUMNS = ["account", "name", "town", "owed", "opened", "paused"];

const owingList = defineFluxNode({
  name: "records.owing-list",
  runtime: "records",
  start: "ledger",
  goal: `List every record that owes at least ${OWING_AT_LEAST} and is not paused. Give each one's account as a number, its name, its town, the amount it owes as a number, the date it was opened as year-month-day, and whether it is paused as true or false, in the order the program lists them. A record entered on two lines counts once. Change no record.`,
  scope: { acts: [] },
  outputs: z.object({ records: z.array(owingRecord) }),
  check: ({ outputs }) => outputs.records.length > 0 || "the ledger has such records"
});

const pauseOwing = defineFluxNode({
  name: "records.pause-owing",
  runtime: "records",
  start: "ledger",
  goal: "Pause every line whose town is {town} and that owes at least {amount}. Change no other record.",
  inputs: z.object({ town: z.string(), amount: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => (outputs?.acts?.length ?? 0) > 0 || "the task asks for changes"
});

// The same task in words a ledger uses for its own things: records, rows, columns. It asks for no data, and
// says so by its declaration; the words of the sentence decide nothing (defect WE-5).
const pauseOwingRecords = defineFluxNode({
  name: "records.pause-owing-records",
  runtime: "records",
  start: "ledger",
  goal: "In the town {town}, every record that owes at least {amount} is entered on a row of the list, and the owed column says how much. Pause every one of those rows. Change no other records.",
  inputs: z.object({ town: z.string(), amount: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => (outputs?.acts?.length ?? 0) > 0 || "the task asks for changes"
});

const pauseTwins = defineFluxNode({
  name: "records.pause-twins",
  runtime: "records",
  start: "ledger",
  goal: "Pause every line of the town {town} that owes at least {amount}. Some of them are the same record entered on two lines: pause both lines of such a record. Change no other record.",
  inputs: z.object({ town: z.string(), amount: z.number() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => (outputs?.acts?.length ?? 0) > 0 || "the task asks for changes"
});

/**
 * The simulated model of a task that does one act for each row: narrow the list, read it, write the pause for each row's own node,
 * put a repeat over the read on that step, and run the Flow forward from the read.
 */
function pauseEachRow(node) {
  return (request) => {
    const draft = draftOf(request);
    // The steps of the draft, as the request numbers them: the read of the list, and the pause written for each of its rows.
    const readStep = draft.find((each) => each.actionId === "records.read" && each.disposition !== "dropped")?.step;
    const pauseStep = draft.find((each) => each.actionId === "records.pause" && each.disposition !== "dropped")?.step;
    const done = (id) => answersOf(request).some((answer) => answer.callId === id && answer.done);
    const plan = [
      step("declare", (callId) => noData(callId, "The task pauses lines and asks for no data.")),
      step("town", (callId) => runNode(callId, "records.type", { target: idOf(request, '"Town is"'), text: { $input: "town" } })),
      step("least", (callId) => runNode(callId, "records.enter", { target: idOf(request, '"Owes at least"'), number: { $input: "amount" } })),
      // The list now holds exactly the lines to pause. Reading it gives the rows the repeat goes over.
      step("read", (callId) => runNode(callId, "records.read", { target: idOf(request, 'kind="list"') })),
      // The pause is written for the row's own node, not done: the repeat does it once on each row.
      step("write", (callId) => ({ kind: "tool_call", callId, toolId: "core.run_node", input: { node: "records.pause", parameters: { target: { $row: "row" }, paused: true }, consequences: ["modify_existing"], write: true } }))
    ];
    // Once the step is written: put the repeat over the read on it, then run the Flow forward from the read.
    // An amendment has no call id: Core writes it in its account of the decisions as an amendment that was applied.
    const repeated = answersOf(request).some((answer) => answer.kind === "amendment" && answer.code === "applied");
    if (done("write") && !repeated) return amend({ step: pauseStep, change: "repeat", over: readStep });
    if (repeated) plan.push(step("forward", (callId) => callTool(callId, "core.run_flow", { from: readStep })));
    return follow(request, plan, "Every line of the town that owes at least the amount is paused.");
  };
}

/** The oracle of both: exactly one pause on each line of the town that owes at least the amount, and nothing else changed. */
function pausedEachLine({ before, after, acts, inputs }) {
  const reasons = [];
  const lines = listedLines(before.lines, { town: inputs.town, least: inputs.amount }).map((line) => line.line);
  if (lines.length < 2) reasons.push(`Only ${lines.length} line(s) fit ${JSON.stringify(inputs)}, so the task is not well put.`);
  checkPauses(reasons, acts, lines);
  checkLines(reasons, before, after, Object.fromEntries(lines.map((line) => [line, { paused: true }])));
  return { ok: reasons.length === 0, reasons };
}

export default [
  {
    // One act on one named record, told apart from three lines that differ from it in one word, one digit, or only the town.
    name: "pause-one",
    node: pauseOne,
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task pauses one record and asks for no data.")),
        // Narrowing by the words the twins share lists all four of them, so the right one is picked by reading.
        step("find", (callId) => runNode(callId, "records.type", { target: idOf(request, '"Find"'), text: "Harlow Timber" })),
        step("pause", (callId) => runNode(callId, "records.pause", { target: idOf(request, `"${TWIN.name}"`, `town="${TWIN.town}"`), paused: true }, ["modify_existing"]))
      ], `The record named ${TWIN.name} in ${TWIN.town} is paused.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkPauses(reasons, acts, [TWIN.line]);
      checkLines(reasons, before, after, { [TWIN.line]: { paused: true } });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Two acts on two lines that are alike in name, account and town and differ only in their line number.
    name: "pause-both",
    node: pauseBoth,
    simulate(request) {
      const both = () => {
        const rows = rowsOf(request).filter((row) => row.text.includes(`"${TWICE.name}"`));
        if (rows.length !== 2) throw new Error(`The list shows ${rows.length} line(s) named ${TWICE.name}, and the task speaks of two.`);
        return rows;
      };
      const plan = [step("declare", (callId) => noData(callId, "The task pauses two lines and asks for no data."))];
      // A field that already holds the name needs no typing: the last run left it so.
      if (!holds(request, "Find", TWICE.name) || answersOf(request).some((answer) => answer.callId === "find")) plan.push(step("find", (callId) => runNode(callId, "records.type", { target: idOf(request, '"Find"'), text: TWICE.name })));
      plan.push(
        step("upper", (callId) => runNode(callId, "records.pause", { target: both()[0].id, paused: true }, ["modify_existing"])),
        step("lower", (callId) => runNode(callId, "records.pause", { target: both()[1].id, paused: true }, ["modify_existing"]))
      );
      return follow(request, plan, `Both lines of ${TWICE.name} are paused.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      checkPauses(reasons, acts, TWICE.lines);
      checkLines(reasons, before, after, Object.fromEntries(TWICE.lines.map((line) => [line, { paused: true }])));
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act whose inputs differ in later runs: a text typed into a field, and a number entered into another.
    name: "set-limit",
    node: setLimit,
    inputs: [{ account: "1203", limit: 425 }, { account: "1088", limit: 275 }, { account: "1259", limit: 915 }, { account: "1012", limit: 125 }],
    simulate(request) {
      return follow(request, [
        step("declare", (callId) => noData(callId, "The task changes one record and asks for no data.")),
        step("account", (callId) => runNode(callId, "records.type", { target: idOf(request, '"Go to account"'), text: { $input: "account" } })),
        step("go", (callId) => runNode(callId, "records.press", { target: idOf(request, '"Go"') })),
        step("limit", (callId) => runNode(callId, "records.enter", { target: idOf(request, '"Credit limit"'), number: { $input: "limit" } }, ["modify_existing"]))
      ], "The account's credit limit is as asked.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      const lines = before.lines.filter((line) => String(line.account) === inputs.account);
      if (lines.length !== 1) reasons.push(`The ledger has ${lines.length} lines with the account ${inputs.account}, so the task is not well put.`);
      const made = recordActs(acts);
      const fits = made.length === 1 && made[0].action === "enter" && made[0].status === "succeeded" && made[0].facts?.line === lines[0]?.line && made[0].params.number === inputs.limit;
      if (!fits) reasons.push(`The client changed records with [${made.map((act) => `${act.action} ${JSON.stringify(act.params)} on line ${act.facts?.line} ${act.status}`).join("; ")}], and the task asked for exactly one credit limit of ${inputs.limit} entered on line ${lines[0]?.line}.`);
      checkLines(reasons, before, after, lines[0] ? { [lines[0].line]: { limit: inputs.limit } } : {});
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: the narrowed list as a typed table, every expected record checked one by one, a record entered twice given once.
    name: "owing-list",
    node: owingList,
    simulate(request) {
      return follow(request, [
        step("least", (callId) => runNode(callId, "records.enter", { target: idOf(request, '"Owes at least"'), number: OWING_AT_LEAST })),
        step("hide", (callId) => runNode(callId, "records.switch", { target: idOf(request, '"Hide paused"'), on: true })),
        step("read", (callId) => runNode(callId, "records.read", { target: idOf(request, 'kind="list"') })),
        step("shape", (callId) => callTool(callId, "core.set_result_processing", {
          process: { dedupe: { by: [...OWING_COLUMNS] }, columns: [...OWING_COLUMNS] },
          why: "Each record is wanted once, in the program's own order, with its account, name, town, amount owed, opening date and whether it is paused."
        }))
      ], "Every record that owes at least the amount and is not paused is listed once.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      const made = recordActs(acts);
      if (made.length > 0) reasons.push(`The client changed records with ${made.length} act(s), and the task asked for none.`);
      const reads = acts.filter((act) => act.action === "read" && act.status === "succeeded");
      if (reads.length === 0) reasons.push("The client performed no read of the list.");
      // What is wanted is worked out from the ledger itself: the lines that fit, in the program's order, a second entry left out.
      const wanted = [];
      const seen = new Set();
      for (const line of listedLines(before.lines, { least: OWING_AT_LEAST, hidePaused: true })) {
        if (seen.has(shownOf(line))) continue;
        seen.add(shownOf(line));
        wanted.push(Object.fromEntries(OWING_COLUMNS.map((column) => [column, line[column]])));
      }
      const got = result.outputs?.records;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no records.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} records, and ${wanted.length} are wanted.`);
        wanted.forEach((record, index) => {
          const given = got[index] === undefined || got[index] === null ? got[index] : Object.fromEntries(OWING_COLUMNS.map((column) => [column, got[index][column]]));
          if (JSON.stringify(given) !== JSON.stringify(record)) reasons.push(`Record ${index + 1} is ${JSON.stringify(got[index])}, and the ledger has ${JSON.stringify(record)}.`);
        });
      }
      checkLines(reasons, before, after, {});
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // For each row do: one act on every line a condition keeps. Later runs name another town and another amount.
    name: "pause-owing",
    node: pauseOwing,
    inputs: [{ town: "Ripon", amount: 700 }, { town: "Skipton", amount: 900 }, { town: "Whitby", amount: 1000 }, { town: "Otley", amount: 900 }],
    simulate: pauseEachRow(pauseOwing),
    oracle: pausedEachLine
  },
  {
    // The same in plural row words, with action-only declared (defect WE-5). Later runs name another town and another amount.
    name: "pause-owing-records",
    node: pauseOwingRecords,
    inputs: [{ town: "Ripon", amount: 700 }, { town: "Skipton", amount: 900 }, { town: "Whitby", amount: 1000 }, { town: "Otley", amount: 900 }],
    simulate: pauseEachRow(pauseOwingRecords),
    oracle: pausedEachLine
  },
  {
    // The same, in towns where a record is entered on two lines that nothing in their cells tells apart but the line number.
    name: "pause-twins",
    node: pauseTwins,
    inputs: [{ town: "Malton", amount: 900 }, { town: "Selby", amount: 900 }, { town: "Thirsk", amount: 900 }, { town: "Malton", amount: 500 }],
    pendingOn: {
      task: "defect WE-4",
      why: "Run 1 passes, both lines of a record entered twice paused once each. Run 2 replays the saved Flow with another town, and the replay stops at its first step, the typed town, as core.step.effect_not_seen: the step's recorded effect is the first town's rows. The run then explores, and its retyping of the town answers records.type.no_effect, since the field already holds it."
    },
    simulate: pauseEachRow(pauseTwins),
    oracle: pausedEachLine
  }
];
