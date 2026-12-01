// The made-up kiosk (`../environments/tests/made-up-environment.ts`) selling one
// ticket, as recorded screens for a test client: the ticket list, a checkout
// and a receipt, first as a person meets them, then in a later layout in which
// every control moved. A FluxNode's first run learns its Flow on the first
// layout; a later run finds the same controls again on the moved one.

import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { TestEnvironmentTransition } from "../../../../client-gateway-websocket/src/index.ts";
import { kioskNode } from "../environments/tests/made-up-environment.ts";

type Layout = "first" | "moved";

const TICKETS = [
  { handle: "ticket-harbour", text: "Harbour tour" },
  { handle: "ticket-ferry", text: "Night ferry" },
  { handle: "ticket-island", text: "Island day pass" }
] as const;

const suffix = (layout: Layout): string => (layout === "first" ? "" : "-moved");

/** The ticket list; moved, the rows come in another order at other places with new refs, under a new notice. */
function listScreen(layout: Layout): EnvironmentView {
  const order = layout === "first" ? TICKETS : [TICKETS[2], TICKETS[1], TICKETS[0]];
  const rows = order.map((ticket, index) => kioskNode(`r-${ticket.handle}${suffix(layout)}`, {
    role: "row", text: ticket.text, handle: ticket.handle, path: `screen/tickets/${index}`,
    area: { x: 10, y: (layout === "first" ? 100 : 180) + index * 40, width: 300, height: 30 }
  }, ["tap"]));
  return {
    settled: true,
    nodes: [
      kioskNode(`r-list-heading${suffix(layout)}`, { role: "heading", text: "Choose a ticket", path: "screen/heading" }),
      ...(layout === "first" ? [] : [kioskNode("r-notice", { role: "text", text: "Evening sailings leave late tonight", path: "screen/notice" })]),
      kioskNode(`r-list${suffix(layout)}`, { role: "list", text: "Tickets", path: "screen/tickets" }, [], { children: rows })
    ]
  };
}

/** One ticket's checkout: its price and Pay; moved, Pay stands elsewhere with a new ref. */
function checkoutScreen(layout: Layout): EnvironmentView {
  const pay = kioskNode(`r-pay${suffix(layout)}`, {
    role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay",
    area: layout === "first" ? { x: 10, y: 400, width: 80, height: 30 } : { x: 220, y: 520, width: 90, height: 34 }
  }, ["pay"]);
  return {
    settled: true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Checkout", path: "screen/heading" }),
      kioskNode("r-price", { role: "text", text: "Night ferry", value: "18", path: "screen/price" }),
      kioskNode("r-actions", { role: "group", path: "screen/actions" }, [], { children: [pay] })
    ]
  };
}

/** After paying: the receipt, and Done, which goes back to the list. */
function receiptScreen(layout: Layout): EnvironmentView {
  return {
    settled: true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Receipt", path: "screen/heading" }),
      kioskNode("r-receipt", { role: "text", text: "Night ferry paid", value: "18", path: "screen/receipt" }),
      kioskNode(`r-done${suffix(layout)}`, {
        role: "button", text: "Done", handle: "done", path: "screen/done",
        area: layout === "first" ? { x: 10, y: 300, width: 80, height: 30 } : { x: 160, y: 340, width: 80, height: 30 }
      }, ["tap"])
    ]
  };
}

/** The screens by name: the first visit's, then the moved layout every later visit shows. */
export function ticketScreens(): Record<string, EnvironmentView> {
  return {
    list: listScreen("first"), checkout: checkoutScreen("first"), receipt: receiptScreen("first"),
    "list-moved": listScreen("moved"), "checkout-moved": checkoutScreen("moved"), "receipt-moved": receiptScreen("moved")
  };
}

/**
 * How the screens follow each other: Night ferry opens its checkout, paying 18
 * shows the receipt, and Done goes back to the list, which from then on is the
 * moved layout. Any other act has no rule, and the client answers it as failed.
 */
export const TICKET_TRANSITIONS: readonly TestEnvironmentTransition[] = [
  { action: "tap", from: "list", target: "r-ticket-ferry", to: "checkout" },
  { action: "pay", from: "checkout", target: "r-pay", params: { amount: 18 }, to: "receipt" },
  { action: "tap", from: "receipt", target: "r-done", to: "list-moved" },
  { action: "tap", from: "list-moved", target: "r-ticket-ferry-moved", to: "checkout-moved" },
  { action: "pay", from: "checkout-moved", target: "r-pay-moved", params: { amount: 18 }, to: "receipt-moved" },
  { action: "tap", from: "receipt-moved", target: "r-done-moved", to: "list-moved" }
];
