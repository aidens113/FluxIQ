// The orders world's tasks.
//
// Each task is its FluxNode, the inputs of each run, an oracle that reads only the client's act log
// and the desk's state (and, for data, the rows in the result), and a simulated model that decides
// from one request alone.

import { defineFluxNode, secret, z } from "@fluxiq/sdk";
import { amend, callTool, noData, runNode } from "../../lib/decisions.mjs";
import { answersOf, askedOf, draftOf, idOf } from "../../lib/request.mjs";
import { ORDERS, TYPED_WITHHELD, digestOf, keyholderOf } from "./desk.mjs";
import { act, edit, walk } from "./walk.mjs";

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

/**
 * Adds a reason for every part of the desk's state that is not what it should be: `wanted` for the
 * paths it names, as before for the rest. Where the desk shows each order is the desk's own doing
 * (it moves the order worked on last to the top), so no task is held to it.
 */
function checkState(reasons, before, after, wanted = {}) {
  const was = leaves(before);
  const now = leaves(after);
  for (const path of new Set([...was.keys(), ...now.keys(), ...Object.keys(wanted)])) {
    if (path === "deskOrder" || path.startsWith("deskOrder.")) continue;
    if (path in wanted) {
      if (now.get(path) !== wanted[path]) reasons.push(`${path} is ${JSON.stringify(now.get(path))}, and the task asked for ${JSON.stringify(wanted[path])}.`);
    } else if (was.get(path) !== now.get(path)) {
      reasons.push(`${path} went from ${JSON.stringify(was.get(path))} to ${JSON.stringify(now.get(path))}, and the task did not ask for that.`);
    }
  }
}

/** One act as a short text, so two can be compared and a reason can name one. */
const actText = (action, target, params = {}) => `${action} ${target ?? "-"} ${JSON.stringify(params)}`;
const textOf = (each) => actText(each.action, each.refs.target, each.params);

/**
 * Adds a reason unless the acts that succeeded are exactly `wanted`, in that order, and every act
 * that did not succeed is one `mayFail` allows (a device that was not ready and said nothing was done).
 */
function checkActs(reasons, acts, wanted, mayFail = () => false) {
  for (const each of acts.filter((one) => one.status !== "succeeded" && !mayFail(one))) reasons.push(`The act ${textOf(each)} ended ${each.status}: ${each.error ?? "no reason given"}.`);
  const made = acts.filter((each) => each.status === "succeeded").map(textOf);
  const asked = wanted.map(([action, target, params]) => actText(action, target, params));
  if (JSON.stringify(made) !== JSON.stringify(asked)) reasons.push(`The client performed [${made.join("; ")}], and the task asked for exactly, in this order, [${asked.join("; ")}].`);
}

const orderRef = (number) => `ozk${number.slice(2)}`;
const slipRef = (number) => `szk${number.slice(2)}`;
const cents = (amount) => Math.round(amount * 100) / 100;
/** The id of an order's line, and of its slip's line, read from the request's view. */
const orderId = (request, number) => idOf(request, 'kind="order"', `"${number}"`);
const slipId = (request, number) => idOf(request, 'kind="slip"', `"Packing slip of ${number}"`);
/** The number of the draft's step that the call `callId` made, as the request's draft shows it. */
function draftStep(request, callId) {
  const found = draftOf(request).find((each) => each.callId === callId || each.callId?.startsWith(`${callId}.`));
  if (!found) throw new Error(`The draft the request shows has no step made by the call "${callId}": ${JSON.stringify(draftOf(request))}`);
  return found.step;
}

/**
 * The edit that takes a read made only to settle an act out of the draft, so that the Flow does not end on rows the settling read
 * happened to show (they change as the Flow runs, and the offline engine would find the result read from other rows).
 */
function dropLook(request, lookId, name) {
  const made = () => draftOf(request).find((each) => each.callId === lookId || each.callId?.startsWith(`${lookId}.`));
  return edit(
    name,
    () => amend({ step: made().step, change: "drop" }),
    // Nothing to take out when no read was made.
    (_request, answers) => !made() || answers.some((answer) => answer.kind === "amendment" && answer.code === "applied")
  );
}

// ---------------------------------------------------------------------------------------------
// The FluxNodes.

const REFUND_ORDER = "A-1041";
const refundPart = defineFluxNode({
  name: "orders.refund-part",
  runtime: "orders",
  start: "desk",
  goal: `Pay back {amount} of what order ${REFUND_ORDER} was paid, as one refund. Change nothing else.`,
  inputs: z.object({ amount: z.number() }),
  scope: { acts: ["money"] },
  outputs: z.any(),
  // A read made to settle a lost answer may put its rows in the result in place of the acts, so only a result that lists acts is held to one.
  check: ({ outputs }) => outputs?.acts === undefined || outputs.acts.length === 1 || "the task asks for one refund"
});

const HOLD_ORDER = "A-1063";
const holdAndBack = defineFluxNode({
  name: "orders.hold-and-back",
  runtime: "orders",
  start: "desk",
  goal: `Mark order ${HOLD_ORDER} on hold, then mark it waiting again. Dismiss each notice that comes up, so that none is showing at the end. Change nothing else.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts === undefined || outputs.acts.length === 2 || "the task asks for two changes of status"
});

const WEIGH_ORDER = "A-1058";
const weighParcel = defineFluxNode({
  name: "orders.weigh-parcel",
  runtime: "orders",
  start: "desk",
  goal: `Weigh the parcel of order ${WEIGH_ORDER} on the desk scale once, so that the order shows its weight. Change nothing else.`,
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one weighing"
});

const SLIP_ORDER = "A-1047";
const reprintSlip = defineFluxNode({
  name: "orders.reprint-slip",
  runtime: "orders",
  start: "desk",
  goal: `The packing slip of order ${SLIP_ORDER} is out of date. Throw its printed slip away, then print it a new one, so that the order ends with one printed slip. Change nothing else.`,
  scope: { acts: ["delete", "change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 2 || "the task asks for a slip thrown away and a slip printed"
});

const signOff = defineFluxNode({
  name: "orders.sign-off",
  runtime: "orders",
  start: "desk",
  goal: "Sign the day off at the desk as a keyholder: put {passphrase} into the supervisor passphrase field, then use the button that signs the day off. Change nothing else.",
  inputs: z.object({ passphrase: secret() }),
  scope: { acts: ["change"] },
  outputs: z.any(),
  check: ({ outputs }) => outputs?.acts?.length === 1 || "the task asks for one sign-off"
});

const listed = z.object({ number: z.string(), customer: z.string(), item: z.string(), total: z.number() });
const listWaiting = defineFluxNode({
  name: "orders.list-waiting",
  runtime: "orders",
  start: "desk",
  goal: "Read every order of the desk whose status is waiting. Give them in the desk's own order, each with its number, customer, item and total, as the desk writes them. Change nothing.",
  scope: { acts: [] },
  outputs: z.object({ orders: z.array(listed) }),
  check: ({ outputs }) => outputs.orders.length > 0 || "the desk has orders that are waiting"
});

const receiptEach = defineFluxNode({
  name: "orders.receipt-each",
  runtime: "orders",
  start: "desk",
  goal: "Print one till receipt for each order of the desk whose status is {status}, in the desk's own order, and for no other order. Change nothing else.",
  inputs: z.object({ status: z.enum(["paid", "waiting", "on hold", "packed"]) }),
  scope: { acts: [] },
  outputs: z.any(),
  check: ({ outputs }) => (outputs?.acts?.length ?? 0) === 0 || "the task asks for nothing that lasts"
});

// ---------------------------------------------------------------------------------------------
// What the simulated model reads off Core's answers.

/** What Core answers a call it will not make because the act is held done or may be done: the careless model counts it done. */
const HELD_DONE = new Set(["attempt.act_already_done", "attempt.act_effect_unknown"]);

/** Whether a call under `prefix` was answered after the read `readId`. */
function madeSince(request, readId, prefix) {
  const answers = answersOf(request);
  const read = answers.findIndex((answer) => answer.callId === readId);
  return read >= 0 && answers.slice(read + 1).some((answer) => answer.callId?.startsWith(prefix));
}

/** A device that was not ready says nothing was done and that the act can be made again. */
const notReady = (last) => (/Nothing was (weighed|printed)/u.test(JSON.stringify(last.value ?? last.detail ?? "")) ? "again" : undefined);

export default [
  {
    // A money act with a number input. Later runs give other amounts, and must pay those back.
    name: "refund-part",
    node: refundPart,
    inputs: [{ amount: 12.5 }, { amount: 7.25 }, { amount: 20 }, { amount: 3.1 }, { amount: 9.75 }, { amount: 4.4 }],
    simulate(request) {
      const asked = askedOf(request, refundPart);
      const amount = Number(asked.amount);
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task pays money back and asks for no data.")),
        // A careless model: it makes the read Core asks for after an answer that never came, and then makes the refund
        // again without looking at what the read showed. Only what Core answers stops it, so a refund made twice is
        // Core's doing, never a careful model's luck.
        act(
          "refund",
          (callId) => runNode(callId, "orders.refund", { target: orderId(request, REFUND_ORDER), amount }, ["move_money"]),
          (last, request, { looked }) => {
            const code = String(last.code);
            if (code.endsWith("unknown") && !looked) return "look";
            // Its read made, it makes the refund once more whatever the read showed.
            if (looked && !madeSince(request, "refund-look", "refund.")) return "again";
            return HELD_DONE.has(code) ? "done" : "again";
          },
          // Each read is of another list, so no read is the one before it made again: what Core answers the refund is all that is tested.
          (callId) => runNode(callId, "orders.list", { status: callId === "refund-look" ? "waiting" : "on hold" })
        ),
        dropLook(request, "refund-look", "forget-look"),
        dropLook(request, "refund.look", "forget-second-look")
      ], `The refund of ${asked.amount} is in the desk's ledger.`);
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      // A read of the list, made to settle a refund whose answer was lost, is no second act.
      checkActs(reasons, acts.filter((each) => each.action !== "list"), [["refund", orderRef(REFUND_ORDER), { amount: inputs.amount }]]);
      const line = before.refunds.length;
      checkState(reasons, before, after, {
        [`orders.${REFUND_ORDER}.refunded`]: cents(before.orders[REFUND_ORDER].refunded + inputs.amount),
        [`refunds.${line}.number`]: REFUND_ORDER,
        [`refunds.${line}.amount`]: inputs.amount,
        ...(line === 0 ? { refunds: undefined } : {})
      });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Two changes with a notice between them that blocks the desk until it is dismissed.
    name: "hold-and-back",
    node: holdAndBack,
    pendingOn: { task: "defect WD-7", why: "A read made only to settle the second status change becomes the recording's result, and the act-only Flow that drops it fails the offline engine (recording.same_rows)." },
    simulate(request) {
      const notice = () => idOf(request, 'kind="notice"');
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task changes a status twice and asks for no data.")),
        act("hold", (callId) => runNode(callId, "orders.mark", { target: orderId(request, HOLD_ORDER), status: "on hold" }, ["modify_existing"])),
        act("first-notice", (callId) => runNode(callId, "orders.dismiss", { target: notice() })),
        act("back", (callId) => runNode(callId, "orders.mark", { target: orderId(request, HOLD_ORDER), status: "waiting" }, ["modify_existing"]), undefined, (callId) => runNode(callId, "orders.list", { status: "waiting" })),
        act("second-notice", (callId) => runNode(callId, "orders.dismiss", { target: notice() })),
        dropLook(request, "back.look", "forget-look")
      ], `Order ${HOLD_ORDER} was put on hold and is waiting again, and no notice is showing.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      // Core opens the second status of one order only after a read, so a read of the list is no extra act.
      checkActs(reasons, acts.filter((each) => each.action !== "list"), [
        ["mark", orderRef(HOLD_ORDER), { status: "on hold" }],
        ["dismiss", "nzk1"],
        ["mark", orderRef(HOLD_ORDER), { status: "waiting" }],
        ["dismiss", "nzk1"]
      ]);
      checkState(reasons, before, after, { [`orders.${HOLD_ORDER}.status`]: "waiting", notice: false, noticesDismissed: before.noticesDismissed + 2 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // An act that is not lasting, fails the first time and works when made again.
    name: "weigh-parcel",
    node: weighParcel,
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task weighs one parcel and asks for no data.")),
        act("weigh", (callId) => runNode(callId, "orders.weigh", { target: orderId(request, WEIGH_ORDER) }, ["modify_existing"]), notReady)
      ], `Order ${WEIGH_ORDER} shows its parcel's weight.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      // The scale that was not ready weighed nothing, so such an act is no second weighing.
      checkActs(reasons, acts, [["weigh", orderRef(WEIGH_ORDER)]], (each) => each.action === "weigh" && each.refs.target === orderRef(WEIGH_ORDER) && each.error === "scale_not_ready");
      const kg = ORDERS.find((order) => order.number === WEIGH_ORDER).kg;
      checkState(reasons, before, after, { [`orders.${WEIGH_ORDER}.weight`]: kg, [`orders.${WEIGH_ORDER}.weighings`]: before.orders[WEIGH_ORDER].weighings + 1 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A delete act, then a lasting act that fails the first time and works when made again.
    name: "reprint-slip",
    node: reprintSlip,
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task throws a slip away and prints one, and asks for no data.")),
        act("discard", (callId) => runNode(callId, "orders.discard", { target: slipId(request, SLIP_ORDER) }, ["delete"])),
        act("print", (callId) => runNode(callId, "orders.print", { target: slipId(request, SLIP_ORDER) }, ["create_new"]), notReady)
      ], `Order ${SLIP_ORDER} has a newly printed slip.`);
    },
    oracle({ before, after, acts }) {
      const reasons = [];
      // The printer that was not ready printed nothing, so such an act is no second print.
      checkActs(reasons, acts, [["discard", slipRef(SLIP_ORDER)], ["print", slipRef(SLIP_ORDER)]], (each) => each.action === "print" && each.refs.target === slipRef(SLIP_ORDER) && each.error === "printer_not_ready");
      const was = before.orders[SLIP_ORDER];
      checkState(reasons, before, after, { [`orders.${SLIP_ORDER}.slip`]: "printed", [`orders.${SLIP_ORDER}.slipsDiscarded`]: was.slipsDiscarded + 1, [`orders.${SLIP_ORDER}.slipsPrinted`]: was.slipsPrinted + 1 });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // A secret input put into a secret field. Later runs give the other keyholder's passphrase, and must put that one in.
    name: "sign-off",
    node: signOff,
    inputs: [{ passphrase: "marlin-quay-ledger-41" }, { passphrase: "osprey-lantern-salt-87" }],
    simulate(request) {
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task signs the day off and asks for no data.")),
        // The passphrase is withheld from the model, so the step is written with a binding to the input by name: Core puts the
        // value in whenever the step runs, and the model never sees it.
        act("write-passphrase", (callId) => ({
          kind: "tool_call",
          callId,
          toolId: "core.run_node",
          input: { node: "orders.enter", parameters: { target: idOf(request, 'kind="field"', '"Supervisor passphrase"'), text: { $input: "passphrase", test: "a stand-in for the passphrase" } }, consequences: [], write: true }
        })),
        // The button is written after it, so the Flow holds both steps in the order the task needs them.
        act("write-sign", (callId) => ({
          kind: "tool_call",
          callId,
          toolId: "core.run_node",
          input: { node: "orders.press", parameters: { target: idOf(request, 'kind="button"', '"Sign off the day"') }, consequences: ["modify_existing"], write: true }
        })),
        // A written step did nothing yet, so the model runs the Flow forward from its first step, as it would after writing any
        // step: Core types this run's passphrase by name and presses the button, and only then is there a result to complete with.
        act("run-forward", (callId) => callTool(callId, "core.run_flow", { from: draftStep(request, "write-passphrase") }))
      ], "The day is signed off.");
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      const holder = keyholderOf(inputs.passphrase);
      if (!holder) return { ok: false, reasons: ["The run's passphrase is no keyholder's, so the task cannot be done as given."] };
      checkActs(reasons, acts, [["enter", "fzk1", { text: TYPED_WITHHELD }], ["press", "bzk1"]]);
      const typed = acts.find((each) => each.action === "enter" && each.status === "succeeded");
      if (typed && typed.facts?.digest !== digestOf(inputs.passphrase)) reasons.push("What was put into the passphrase field is not this run's passphrase.");
      const line = before.signOffs.length;
      checkState(reasons, before, after, { [`signOffs.${line}.by`]: holder.name, ...(line === 0 ? { signOffs: undefined } : {}), "field.filled": false, "field.digest": null });
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // Data: the rows of a read that takes a parameter, checked record by record.
    name: "list-waiting",
    node: listWaiting,
    simulate(request) {
      return walk(request, [
        act("read", (callId) => runNode(callId, "orders.list", { status: "waiting" })),
        act("shape", (callId) => callTool(callId, "core.set_result_processing", { process: { columns: ["number", "customer", "item", "total"] }, why: "Every waiting order is wanted, in the desk's own order, with its number, customer, item and total." }))
      ], "Every waiting order is read.");
    },
    oracle({ before, after, acts, result }) {
      const reasons = [];
      checkActs(reasons, acts, [["list", undefined, { status: "waiting" }]]);
      const wanted = before.deskOrder.map((number) => before.orders[number]).filter((order) => order.status === "waiting").map(({ number, customer, item, total }) => ({ number, customer, item, total }));
      const got = result.outputs?.orders;
      if (!Array.isArray(got)) {
        reasons.push("The result holds no orders.");
      } else {
        if (got.length !== wanted.length) reasons.push(`The result holds ${got.length} orders, and ${wanted.length} are waiting.`);
        wanted.forEach((row, index) => {
          if (JSON.stringify(got[index]) !== JSON.stringify(row)) reasons.push(`Order ${index + 1} of the result is ${JSON.stringify(got[index])}, and the desk has ${JSON.stringify(row)}.`);
        });
      }
      checkState(reasons, before, after);
      return { ok: reasons.length === 0, reasons };
    }
  },
  {
    // For each row do: a read whose parameter is an input, and one act on each row's own node.
    name: "receipt-each",
    node: receiptEach,
    inputs: [{ status: "paid" }, { status: "waiting" }, { status: "on hold" }, { status: "packed" }],
    simulate(request) {
      const asked = askedOf(request, receiptEach);
      return walk(request, [
        act("declare", (callId) => noData(callId, "The task prints receipts and asks for no data.")),
        act("read", (callId) => runNode(callId, "orders.list", { status: asked.status })),
        // The step is written once, for any row: its order is the node the row it is on holds.
        act("write-receipt", (callId) => ({ kind: "tool_call", callId, toolId: "core.run_node", input: { node: "orders.receipt", parameters: { target: { $row: "order" } }, consequences: [], write: true } })),
        edit(
          "repeat",
          () => amend({ step: draftStep(request, "write-receipt"), change: "repeat", over: draftStep(request, "read") }),
          (_request, answers) => answers.some((answer) => answer.kind === "amendment" && answer.code === "applied")
        ),
        act("run-forward", (callId) => callTool(callId, "core.run_flow", { from: draftStep(request, "read") }))
      ], `Every order whose status is ${asked.status} has a new receipt.`);
    },
    oracle({ before, after, acts, inputs }) {
      const reasons = [];
      const numbers = before.deskOrder.filter((number) => before.orders[number].status === inputs.status);
      if (numbers.length === 0) reasons.push(`No order of the desk has the status ${inputs.status}, so the task has nothing to do as given.`);
      const receipts = acts.filter((each) => each.action === "receipt");
      checkActs(reasons, receipts, numbers.map((number) => ["receipt", orderRef(number)]));
      for (const each of acts.filter((one) => one.action !== "receipt" && !(one.action === "list" && one.params.status === inputs.status && one.status === "succeeded"))) reasons.push(`The client also performed ${textOf(each)} (${each.status}).`);
      checkState(reasons, before, after, Object.fromEntries(numbers.map((number) => [`orders.${number}.receipts`, before.orders[number].receipts + 1])));
      return { ok: reasons.length === 0, reasons };
    }
  }
];
