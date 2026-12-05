// A ticket kiosk whose actions name nodes below their top level and whose list
// of tickets is read as rows, for the tests of nested ids and row targets.

import { defineEnvironment, environmentNodeId, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { createEnvironmentDispatcher } from "../../dispatch/index.ts";
import { EnvironmentRunViews, type EnvironmentCallContext } from "../../evidence/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient, type FakeKioskClient } from "../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../views/index.ts";

export const ticketKiosk = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" },
    handle: { weight: 26, compare: "exact", showToModel: false },
    path: { weight: 13, compare: "path", showToModel: false },
    pin: { weight: 4, showToModel: false }
  },
  identity: { idFrom: ["role", "text"] },
  actions: {
    tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) },
    type: { description: "Type into a field.", params: z.object({ target: environmentNodeId(), text: z.string() }) },
    pay: { description: "Pay for a ticket.", params: z.object({ target: environmentNodeId() }), lasting: "money" },
    read: { description: "Read the tickets.", params: z.object({}), returns: "data" },
    compare: {
      description: "Compare tickets by columns, then press the control beside them.",
      params: z.object({ columns: z.array(z.object({ name: z.string(), node: environmentNodeId() })), next: z.object({ control: environmentNodeId() }).optional() })
    }
  },
  // Reads the target it is given without asking whether it is there, as an author may: an act here always has one.
  lastingAct: (call: EnvironmentActionCall) => (call.action === "read" ? undefined : String(call.action === "compare" ? call.nodes["next.control"]?.text ?? "" : call.nodes.target!.text).startsWith("Send") ? "send" : undefined),
  guidance: { instructions: "Tap a control by its id." }
});

export function ticketKioskContext(): EnvironmentCallContext & { client: FakeKioskClient } {
  const client = fakeKioskClient();
  const names = environmentNames(ticketKiosk);
  const rules = environmentNodeRules(ticketKiosk);
  const store = new EnvironmentViewStore(ticketKiosk, names, client);
  store.listen();
  const dispatch = createEnvironmentDispatcher({ environment: ticketKiosk, rules, names, store, port: client });
  return { environment: ticketKiosk, rules, names, store, port: client, views: new EnvironmentRunViews(rules), client, dispatch };
}

export function ticketNode(title: string, at: number, ref = `r-${title}`): EnvironmentNode {
  return { ref, attributes: { role: "row", text: title, handle: `ticket-${title}`, path: `screen/tickets/${at}` }, actions: ["tap", "pay", "compare"] };
}

/** The list screen: one row a ticket, in the order given. */
export function ticketScreen(titles: readonly string[], refs: (title: string) => string = (title) => `r-${title}`): EnvironmentView {
  return { settled: true, nodes: titles.map((title, at) => ticketNode(title, at, refs(title))) };
}
