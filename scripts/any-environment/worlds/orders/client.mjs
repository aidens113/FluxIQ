// The orders world's client: a pretend order desk held in memory, in its own process.
//
// The truth is a list of orders, each with a packing slip, and a few things beside them:
//
// - A passphrase field and the button that signs the day off. The desk knows its keyholders only by
//   a digest of each one's passphrase, as a real desk would, so the truth never holds a passphrase.
//   What is typed into the field lives in memory alone, is shown as a secret attribute (the client
//   library sends its name and never its value), and is cleared when the day is signed off.
// - A notice that comes up whenever an order is given a status. While it shows, the desk refuses
//   every act on an order until it is dismissed.
// - A printer and a scale that are not ready the first time: the first print, and the first weigh,
//   after a rest does nothing and says so, and the same act made again works.
// - The order worked on last moves to the top of the list, so rows that are alike change places.
// - A ledger of refunds. A refund is never refused for having been made before, so one made twice
//   is two lines of the ledger, and an oracle can see it.

import { runWorldClient } from "../../lib/world-client.mjs";
import { KEYHOLDERS, ORDERS, TYPED_WITHHELD, digestOf, keyholderOf } from "./desk.mjs";
import environment, { SIGN_OFF, STATUSES } from "./environment.mjs";

/** `ANY_ENVIRONMENT_ORDERS_STAY=1` keeps every order where it is, to tell a finding about moved rows from any other. */
const MOVES = process.env.ANY_ENVIRONMENT_ORDERS_STAY !== "1";
const NOTICE = "The customer has been told of the new status. Dismiss this notice to go on.";
const PASSPHRASE_FIELD = "Supervisor passphrase";

function makeDesk({ saved }) {
  const truth = saved ?? {
    orders: ORDERS.map((order) => ({ ...order, refunded: 0, weight: null, receipts: 0, slip: "printed", slipsPrinted: 0, slipsDiscarded: 0, weighings: 0 })),
    refunds: [],
    signOffs: [],
    notice: false,
    noticesDismissed: 0,
    printerReady: false,
    scaleReady: false
  };
  /** What is typed into the passphrase field. Memory only: it is never saved and never part of the state. */
  let typed = "";

  const orderOf = (ref) => truth.orders.find((order) => ref === `ozk${order.number.slice(2)}` || ref === `szk${order.number.slice(2)}`);
  const refOf = (order) => `ozk${order.number.slice(2)}`;
  const slipRefOf = (order) => `szk${order.number.slice(2)}`;

  function capture() {
    return {
      settled: true,
      nodes: [
        ...(truth.notice ? [{ ref: "nzk1", attributes: { kind: "notice", name: NOTICE }, actions: ["dismiss"] }] : []),
        {
          ref: "fzk1",
          attributes: { kind: "field", name: PASSPHRASE_FIELD, filled: typed !== "", ...(typed === "" ? {} : { value: typed }) },
          ...(typed === "" ? {} : { secret: ["value"] }),
          actions: ["enter"]
        },
        { ref: "bzk1", attributes: { kind: "button", name: SIGN_OFF }, actions: ["press"] },
        { ref: "gzk1", attributes: { kind: "reading", name: "Sign-offs so far", value: truth.signOffs.length } },
        { ref: "gzk2", attributes: { kind: "reading", name: "Last signed off by", value: truth.signOffs.at(-1)?.by ?? "nobody yet" } },
        { ref: "gzk3", attributes: { kind: "reading", name: "Last refund", value: truth.refunds.length === 0 ? "none yet" : `${truth.refunds.at(-1).amount} from ${truth.refunds.at(-1).number}, refund ${truth.refunds.length} of the ledger` } },
        {
          ref: "lzk1",
          attributes: { kind: "list", name: "Orders" },
          children: truth.orders.map((order) => ({
            ref: refOf(order),
            attributes: {
              kind: "order", name: order.number, customer: order.customer, item: order.item, total: order.total, status: order.status, refunded: order.refunded,
              ...(order.weight === null ? {} : { weight: `${order.weight} kg` }),
              receipts: order.receipts
            },
            actions: ["mark", "refund", "weigh", "receipt"],
            children: [{ ref: slipRefOf(order), attributes: { kind: "slip", name: `Packing slip of ${order.number}`, state: order.slip }, actions: order.slip === "printed" ? ["discard"] : ["print"] }]
          }))
        }
      ]
    };
  }

  /** The acts on an order or its slip. While a notice shows the desk does none of them. */
  const onOrder = {
    mark(order, { status }) {
      if (!STATUSES.includes(status)) throw new Error(`An order can be marked ${STATUSES.join(", ")}.`);
      if (order.status === "paid") throw new Error(`Order ${order.number} is paid, and a paid order keeps its status.`);
      const before = order.status;
      order.status = status;
      truth.notice = true;
      return { number: order.number, before, after: status };
    },
    refund(order, { amount }) {
      if (order.status !== "paid") throw new Error(`Order ${order.number} is not paid, so there is nothing to pay back.`);
      if (order.refunded + amount > order.total) throw new Error(`Order ${order.number} has ${order.total - order.refunded} left to pay back.`);
      order.refunded = Math.round((order.refunded + amount) * 100) / 100;
      truth.refunds.push({ number: order.number, amount });
      return { number: order.number, amount, ledgerLine: truth.refunds.length };
    },
    weigh(order) {
      if (!truth.scaleReady) {
        truth.scaleReady = true;
        // The scale knows nothing was weighed, and says so as a failed act that did nothing (`acted: false`), not as a throw.
        return { failed: "scale_not_ready", message: "The scale was still settling. Nothing was weighed. Weigh again.", number: order.number };
      }
      truth.scaleReady = false;
      order.weight = order.kg;
      order.weighings += 1;
      return { number: order.number, kg: order.kg };
    },
    receipt(order) {
      order.receipts += 1;
      return { number: order.number, receipts: order.receipts };
    },
    discard(order) {
      if (order.slip !== "printed") throw new Error(`Order ${order.number} has no printed slip to throw away.`);
      order.slip = "none";
      order.slipsDiscarded += 1;
      return { number: order.number };
    },
    print(order) {
      if (order.slip === "printed") throw new Error(`Order ${order.number} already has a printed slip. Throw it away first.`);
      if (!truth.printerReady) {
        truth.printerReady = true;
        // The desk knows nothing was printed, and says so as a failed act, not as a throw.
        return { failed: "printer_not_ready", message: "The printer was not ready. Nothing was printed. Print again.", number: order.number };
      }
      truth.printerReady = false;
      order.slip = "printed";
      order.slipsPrinted += 1;
      return { number: order.number };
    }
  };

  return {
    capture,
    // The state an oracle reads. It holds no passphrase: the field's content is said only as a digest.
    // Orders are given by number, and the order the desk shows them in beside them, since the desk moves them.
    state: () => ({
      ...structuredClone(truth),
      orders: Object.fromEntries(truth.orders.map((order) => [order.number, structuredClone(order)])),
      deskOrder: truth.orders.map((order) => order.number),
      field: { filled: typed !== "", digest: typed === "" ? null : digestOf(typed) },
      keyholders: KEYHOLDERS
    }),
    save: () => structuredClone(truth),
    async perform(action, refs, params) {
      // The act log is a file, and the harness writes into it the params it handed over. Text typed at
      // the desk may be a passphrase, so it is taken out of them here, before anything can fail: the
      // log is told that text was typed, and its digest, never the text.
      const text = params.text;
      if (action === "enter") params.text = TYPED_WITHHELD;
      if (action === "list") {
        const rows = truth.orders.filter((order) => order.status === params.status).map((order) => ({
          number: order.number, customer: order.customer, item: order.item, total: order.total, status: order.status,
          order: { attributes: { kind: "order", name: order.number, customer: order.customer, item: order.item } }
        }));
        return {
          data: {
            columns: [
              { key: "number", label: "Number", attribute: "name", identifies: true },
              { key: "customer", label: "Customer", attribute: "customer" },
              { key: "item", label: "Item", attribute: "item" },
              { key: "total", label: "Total", valueType: "number", attribute: "total" },
              { key: "status", label: "Status", attribute: "status" },
              { key: "order", node: true }
            ],
            rows,
            coverage: { complete: true },
            list: { key: "desk-orders", place: `status=${params.status.replaceAll(" ", "-")}` }
          },
          facts: { status: params.status, numbers: rows.map((row) => row.number) }
        };
      }
      if (action === "enter") {
        if (refs.target !== "fzk1") throw new Error("Only a field takes text.");
        typed = text;
        return { facts: { field: PASSPHRASE_FIELD, digest: digestOf(text) } };
      }
      if (action === "press") {
        if (refs.target !== "bzk1") throw new Error("That is not a button.");
        const holder = keyholderOf(typed);
        if (!holder) throw new Error(typed === "" ? "The passphrase field is empty." : "The passphrase is not a keyholder's.");
        typed = "";
        truth.signOffs.push({ by: holder.name });
        return { facts: { by: holder.name, signOffs: truth.signOffs.length } };
      }
      if (action === "dismiss") {
        if (refs.target !== "nzk1" || !truth.notice) throw new Error("No notice is showing.");
        truth.notice = false;
        truth.noticesDismissed += 1;
        return { facts: { dismissed: truth.noticesDismissed } };
      }
      const order = orderOf(refs.target);
      if (!order || !onOrder[action]) throw new Error("The desk has no such order.");
      if (truth.notice) throw new Error("A notice is showing. Dismiss it first; nothing was done to the order.");
      const { failed, message, ...facts } = onOrder[action](order, params);
      // A device that was not ready did nothing, and says so: Core may then make the act again by itself.
      if (failed) return { status: "failed", acted: false, error: failed, message, facts };
      // The desk shows the order worked on last at the top, so the orders move as the desk is worked.
      if (MOVES) truth.orders = [order, ...truth.orders.filter((each) => each !== order)];
      return { facts };
    }
  };
}

await runWorldClient(environment, makeDesk);
