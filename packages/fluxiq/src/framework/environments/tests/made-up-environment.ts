// A made-up environment for Core's own tests: a ticket kiosk, a kind of
// environment none of the realistic scenarios is. Its client reports screens of
// controls; a person can tap, type, pay and read. W5 extends this fixture for
// the end-to-end proof, so it stays a plain definition plus screen builders.

import { defineEnvironment, environmentNodeId, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";

export const KIOSK_RUNTIME = "kiosk";

export const kioskEnvironment = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: KIOSK_RUNTIME,
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" },
    value: { showToModel: true },
    handle: { weight: 26, compare: "exact", showToModel: false },
    path: { weight: 13, compare: "path", showToModel: false },
    area: { weight: 8, showToModel: false },
    pin: { weight: 4, showToModel: false }
  },
  identity: { idFrom: ["role", "text"] },
  actions: {
    tap: { description: "Tap a control on the screen.", params: z.object({ target: environmentNodeId() }) },
    type: { description: "Type text into a field.", params: z.object({ target: environmentNodeId(), text: z.string() }) },
    pay: { description: "Pay the amount shown with the card on file.", params: z.object({ target: environmentNodeId(), amount: z.number() }), lasting: "money" },
    read: { description: "Read the tickets listed on the screen.", params: z.object({}), returns: "data" }
  },
  recording: {
    pressed: (event) => {
      const node = event.payload?.node;
      return node && typeof node === "object" && !Array.isArray(node) ? { action: "tap", params: { target: node as unknown as EnvironmentNode } } : null;
    }
  },
  lastingAct: (call) => (call.action === "tap" && call.nodes.target?.text === "Send" ? "send" : undefined),
  guidance: { instructions: "The kiosk shows one screen at a time. Tap a control by its id; type into a field by its id.", examples: ["Tap [n1] to open the ticket list."] },
  words: { view: "screen", node: "control" }
});

/** One control of a kiosk screen. */
export function kioskNode(ref: string, attributes: EnvironmentNode["attributes"], actions: readonly string[] = [], extra: Pick<EnvironmentNode, "secret" | "children"> = {}): EnvironmentNode {
  return { ref, attributes, ...(actions.length ? { actions } : {}), ...extra };
}

/** The payment screen: a heading, an amount field, a secret PIN field, Pay and Send, and three tickets. */
export function paymentScreen(over: { payAt?: { x: number; y: number }; payRef?: string; payPath?: string; payFirst?: boolean; settled?: boolean } = {}): EnvironmentView {
  const pay = kioskNode(over.payRef ?? "r-pay", { role: "button", text: "Pay", handle: "pay", path: over.payPath ?? "screen/actions/pay", area: { x: over.payAt?.x ?? 10, y: over.payAt?.y ?? 400, width: 80, height: 30 } }, ["tap", "pay"]);
  const send = kioskNode("r-send", { role: "button", text: "Send", handle: "send", path: "screen/actions/send", area: { x: 100, y: 400, width: 80, height: 30 } }, ["tap"]);
  const actions = over.payFirst === false ? [send, pay] : [pay, send];
  return {
    settled: over.settled ?? true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Checkout", path: "screen/heading" }),
      kioskNode("r-amount", { role: "field", text: "Amount", value: "12.50", handle: "amount", path: "screen/amount" }, ["type", "tap"]),
      kioskNode("r-pin", { role: "field", text: "PIN", handle: "pin", path: "screen/pin" }, ["type"], { secret: ["pin"] }),
      kioskNode("r-actions", { role: "group", path: "screen/actions" }, [], { children: actions }),
      kioskNode("r-tickets", { role: "list", text: "Tickets", path: "screen/tickets" }, ["read"], {
        children: ["Harbour tour", "Night ferry", "Island day pass"].map((title, index) => kioskNode(`r-ticket-${index}`, { role: "row", text: title, path: `screen/tickets/${index}` }, ["tap"]))
      })
    ]
  };
}

/** The screen after paying: the Pay control is gone and a receipt stands in its place. */
export function receiptScreen(): EnvironmentView {
  return {
    settled: true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Receipt", path: "screen/heading" }),
      kioskNode("r-done", { role: "button", text: "Done", handle: "done", path: "screen/done" }, ["tap"])
    ]
  };
}
