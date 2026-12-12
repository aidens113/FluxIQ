// The orders world's environment: an order desk. A list of orders, each with its packing slip
// under it, some of them alike in everything but their number; a passphrase field and a button
// that signs the day off; a notice that comes up when an order's status changes and blocks the
// desk until it is dismissed; a printer and a scale that are not ready the first time.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

/** The statuses an order can be given at the desk. */
export const STATUSES = ["waiting", "packed", "on hold"];
/** Every status an order can have: a paid order is one the desk no longer sets. */
export const EVERY_STATUS = [...STATUSES, "paid"];
/** The button that signs the day off. Pressing it is the one press that lasts. */
export const SIGN_OFF = "Sign off the day";

export default defineEnvironment({
  id: "orders",
  runtime: "orders",
  title: "Order desk",

  attributes: {
    // What sort of thing this is: an order, a slip, a field, a button, a notice, a reading, a list.
    type: { weight: 10 },
    // An order's number, a slip's or a control's own name, a notice's words. Two orders never share one.
    name: { weight: 50, compare: "exact", modelFormat: "quoted" },
    customer: { weight: 15 },
    item: { weight: 15 },
    // These change as the desk is worked, so they carry no weight.
    total: {},
    status: {},
    refunded: {},
    weight: {},
    receipts: {},
    // A slip's state ("printed" or "none"), a reading's value, a field's content (secret where it is a passphrase).
    state: {},
    value: {},
    filled: {}
  },

  identity: { idFrom: ["type", "name"] },

  actions: {
    enter: {
      description: "Type text into a field. It replaces what the field held.",
      params: z.object({ target: environmentNodeId(), text: z.string().min(1) })
    },
    press: {
      description: "Press a button.",
      params: z.object({ target: environmentNodeId() })
    },
    dismiss: {
      description: "Dismiss a notice, so the desk can be worked again.",
      params: z.object({ target: environmentNodeId() })
    },
    mark: {
      description: "Give an order a status: waiting, packed or on hold. The customer is told, and a notice comes up that must be dismissed before anything else is done to an order.",
      params: z.object({ target: environmentNodeId(), status: z.enum(STATUSES) }),
      lasting: "change"
    },
    refund: {
      description: "Pay back part of what an order was paid, as an amount of money.",
      params: z.object({ target: environmentNodeId(), amount: z.number().positive() }),
      lasting: "money"
    },
    weigh: {
      description: "Weigh an order's parcel on the desk scale and show the weight on the order.",
      params: z.object({ target: environmentNodeId() }),
      lasting: "change"
    },
    receipt: {
      description: "Print a till receipt for an order.",
      params: z.object({ target: environmentNodeId() })
    },
    discard: {
      description: "Throw away an order's printed packing slip. It cannot be brought back.",
      params: z.object({ target: environmentNodeId() }),
      lasting: "delete"
    },
    print: {
      description: "Print a packing slip for an order that has none.",
      params: z.object({ target: environmentNodeId() }),
      lasting: "change"
    },
    list: {
      description: "Read the desk's orders that have one status: every one of them, in the desk's own order, each with its number, customer, item, total and status.",
      params: z.object({ status: z.enum(EVERY_STATUS) }),
      returns: "data"
    }
  },

  // A press lasts only on the button that signs the day off.
  lastingAct: (call) => (call.action === "press" && call.nodes.target?.name === SIGN_OFF ? "change" : undefined),

  recording: {
    "order.receipt": (event) => (event.payload?.node ? { action: "receipt", params: { target: event.payload.node } } : null),
    "order.refunded": (event) => (event.payload?.node && typeof event.payload.amount === "number" ? { action: "refund", params: { target: event.payload.node, amount: event.payload.amount } } : null)
  },

  guidance: {
    instructions: "You are working an order desk. Each line is one thing on the desk: an order with its packing slip under it, a field, a button, a notice or a reading. Orders are told apart by their number. While a notice shows, the desk does nothing to an order until the notice is dismissed. The printer and the scale are sometimes not ready: an act that says nothing was done can be made again."
  }
});
