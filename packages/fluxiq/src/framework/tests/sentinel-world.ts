// The made-up kiosk (`../environments/tests/made-up-environment.ts`) selling one
// ticket, with marker values a model must never read: a secret attribute (`pin`,
// marked secret on the node), a declared attribute the model is not shown
// (`handle`), and an attribute the kiosk never declared (`accountNo`). Each acting
// control carries all three where it can. The world has three layouts: the first
// visit, a moved one (every control at a new place with a new ref), and a third
// whose checkout renamed Pay, so the saved Flow breaks there and is repaired.

import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { TestEnvironmentTransition } from "../../../../client-gateway-websocket/src/index.ts";
import { kioskNode } from "../environments/tests/made-up-environment.ts";

type Layout = "first" | "moved" | "third";

const SECRET = "SNTL-SECRET-9c2";
const DECLARED = "SNTL-HIDDEN-DECLARED-7d3";
const UNDECLARED = "SNTL-HIDDEN-UNDECLARED-4b1";

const suffix = (layout: Layout): string => (layout === "first" ? "" : `-${layout}`);
const hidden = (name: string) => ({ handle: `${name}-${DECLARED}`, accountNo: UNDECLARED });

function listScreen(layout: Layout): EnvironmentView {
  const tickets = ["Harbour tour", "Night ferry", "Island day pass"];
  const order = layout === "first" ? tickets : [...tickets].reverse();
  const rows = order.map((text, index) => kioskNode(`r-${text.toLowerCase().replace(/ /gu, "-")}${suffix(layout)}`, {
    role: "row", text, path: `screen/tickets/${index}`, ...hidden(text.toLowerCase().replace(/ /gu, "-")),
    area: { x: 10, y: (layout === "first" ? 100 : 180) + index * 40, width: 300, height: 30 }
  }, ["tap"]));
  return {
    settled: true,
    nodes: [
      kioskNode(`r-list-heading${suffix(layout)}`, { role: "heading", text: "Choose a ticket", path: "screen/heading" }),
      kioskNode(`r-list${suffix(layout)}`, { role: "list", text: "Tickets", path: "screen/tickets" }, [], { children: rows })
    ]
  };
}

function checkoutScreen(layout: Layout): EnvironmentView {
  const renamed = layout === "third";
  const pay = kioskNode(renamed ? "r-confirm-third" : `r-pay${suffix(layout)}`, {
    role: "button", text: renamed ? "Confirm payment" : "Pay", path: "screen/actions/pay", ...hidden(renamed ? "confirm" : "pay"), pin: SECRET,
    area: layout === "first" ? { x: 10, y: 400, width: 80, height: 30 } : { x: 220, y: 520, width: 90, height: 34 }
  }, ["pay"], { secret: ["pin"] });
  return {
    settled: true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Checkout", path: "screen/heading" }),
      kioskNode("r-price", { role: "text", text: "Night ferry", value: "18", path: "screen/price" }),
      kioskNode("r-pin", { role: "field", text: "PIN", pin: SECRET, path: "screen/pin", accountNo: UNDECLARED }, ["type"], { secret: ["pin"] }),
      kioskNode("r-actions", { role: "group", path: "screen/actions" }, [], { children: [pay] })
    ]
  };
}

function receiptScreen(layout: Layout): EnvironmentView {
  return {
    settled: true,
    nodes: [
      kioskNode("r-heading", { role: "heading", text: "Receipt", path: "screen/heading" }),
      kioskNode("r-receipt", { role: "text", text: "Night ferry paid", value: "18", path: "screen/receipt" }),
      kioskNode(`r-done${suffix(layout)}`, {
        role: "button", text: "Done", path: "screen/done", ...hidden("done"),
        area: layout === "first" ? { x: 10, y: 300, width: 80, height: 30 } : { x: 160, y: 340, width: 80, height: 30 }
      }, ["tap"])
    ]
  };
}

const LAYOUTS: readonly Layout[] = ["first", "moved", "third"];
const NEXT: Record<Layout, Layout> = { first: "moved", moved: "third", third: "third" };

/** The screens, how they follow each other, and the marker values (header). */
export function kioskSentinelWorld(): { screens: Record<string, EnvironmentView>; on: TestEnvironmentTransition[]; sentinels: { secret: string; declared: string; undeclared: string } } {
  const screens: Record<string, EnvironmentView> = {};
  const on: TestEnvironmentTransition[] = [];
  for (const layout of LAYOUTS) {
    const at = suffix(layout);
    Object.assign(screens, { [`list${at}`]: listScreen(layout), [`checkout${at}`]: checkoutScreen(layout), [`receipt${at}`]: receiptScreen(layout) });
    on.push(
      { action: "tap", from: `list${at}`, target: `r-night-ferry${at}`, to: `checkout${at}` },
      { action: "pay", from: `checkout${at}`, target: layout === "third" ? "r-confirm-third" : `r-pay${at}`, params: { amount: 18 }, to: `receipt${at}` },
      { action: "tap", from: `receipt${at}`, target: `r-done${at}`, to: `list${suffix(NEXT[layout])}` }
    );
  }
  return { screens, on, sentinels: { secret: SECRET, declared: DECLARED, undeclared: UNDECLARED } };
}
