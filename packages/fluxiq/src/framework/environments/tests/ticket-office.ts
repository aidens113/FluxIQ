// A ticket office: a made-up environment of this package's own, for reads. Its desk shows the next
// tickets as rows a clerk may hold, and the read hands over the whole register, thousands of rows,
// with a column a person never sees, a secret one, and the row's own node. None of the Lab's
// realistic scenarios is like it.

import type { TestEnvironmentTransition } from "../../../../../client-gateway-websocket/src/index.ts";
import { defineEnvironment, environmentNodeId, type EnvironmentDataResult, type EnvironmentDataRow, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import type { JsonValue } from "../../../core/index.ts";

export const officeEnvironment = defineEnvironment({
  id: "office",
  title: "Ticket office",
  runtime: "office",
  attributes: {
    role: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    text: { weight: 24, showToModel: true, modelFormat: "quoted" },
    state: { showToModel: true },
    handle: { weight: 26, compare: "exact", showToModel: false },
    path: { weight: 13, compare: "path", showToModel: false },
    area: { weight: 8, showToModel: false },
    margin: { weight: 2, showToModel: false },
    pin: { weight: 2, showToModel: false }
  },
  identity: { idFrom: ["role", "text"] },
  actions: {
    tap: { description: "Tap a control on the desk.", params: z.object({ target: environmentNodeId() }) },
    hold: { description: "Hold one ticket for the next caller.", params: z.object({ target: environmentNodeId() }) },
    read: { description: "Read every ticket of the register.", params: z.object({}), returns: "data" }
  },
  recording: {},
  guidance: { instructions: "The desk shows the next tickets. Read the register for all of them." },
  words: { view: "desk", node: "control" }
});

/** A value no model, output or record may ever hold. */
export const SECRET = /SECRET-\d|PIN-7F3Q/u;
/** A value kept with the captured rows alone. */
export const HIDDEN = /clerk-note-\d|undeclared-\d/u;

export type DeskLayout = "first" | "moved";

const node = (ref: string, attributes: EnvironmentNode["attributes"], actions: readonly string[] = [], extra: Pick<EnvironmentNode, "secret" | "children"> = {}): EnvironmentNode => ({ ref, attributes, ...(actions.length ? { actions } : {}), ...extra });
const refOf = (index: number, layout: DeskLayout): string => `r-ticket-${index}${layout === "first" ? "" : "-moved"}`;

/** One ticket's row as the desk shows it: what the client's node for it is, in this layout. */
function ticketNode(index: number, layout: DeskLayout, held = false): EnvironmentNode {
  const place = layout === "first" ? index : 40 - index;
  return node(refOf(index, layout), {
    role: "row", text: `Harbour tour ${index}`, handle: `ticket-${index}`, path: `desk/${layout === "first" ? "list" : "board"}/${place}`,
    area: { x: 10, y: 100 + place * 20, width: 200, height: 18 }, margin: index, pin: "PIN-7F3Q", ...(held ? { state: "held" } : {})
  }, ["tap", "hold"], { secret: ["pin"] });
}

/** The desk: a heading, the register's list with `shown` tickets in it, and Close. Moved, every row and control stands elsewhere with another ref. */
export function desk(layout: DeskLayout, options: { shown?: number; held?: readonly number[] } = {}): EnvironmentView {
  const tickets = Array.from({ length: options.shown ?? 4 }, (_, index) => ticketNode(index, layout, options.held?.includes(index)));
  const suffix = layout === "first" ? "" : "-moved";
  return {
    settled: true,
    nodes: [
      node(`r-heading${suffix}`, { role: "heading", text: "Ticket register", path: "desk/heading" }),
      ...(layout === "first" ? [] : [node("r-notice", { role: "text", text: "Board moved to the window", path: "desk/notice" })]),
      node(`r-list${suffix}`, { role: "list", text: "Tickets", path: layout === "first" ? "desk/list" : "desk/board" }, [], { children: layout === "first" ? tickets : [...tickets].reverse() }),
      node(`r-close${suffix}`, { role: "button", text: "Close register", handle: "close", path: "desk/close" }, ["tap"])
    ]
  };
}

/** One row of the register. `clerk` is declared hidden, `code` secret, `batch` is never declared, `item` is the row's own node. */
export function registerRow(index: number, layout: DeskLayout): EnvironmentDataRow {
  return {
    "Ticket name": `Harbour tour ${index}`,
    price: 10 + (index % 7),
    seats: `${index % 40} left`,
    clerk: `clerk-note-${index}`,
    code: `SECRET-${index}`,
    batch: `undeclared-${index}`,
    item: ticketNode(index, layout) as unknown as JsonValue
  } as EnvironmentDataRow;
}

/** The register's whole answer. Moved, its rows come in the same order with every node elsewhere. */
export function register(count: number, layout: DeskLayout, over: Partial<EnvironmentDataResult> = {}): EnvironmentDataResult {
  return {
    columns: [
      { key: "Ticket name", label: "Ticket name", attribute: "text", identifies: true },
      { key: "price", label: "Price", valueType: "number", semanticType: "currency" },
      { key: "seats", label: "Seats" },
      { key: "clerk", hidden: true },
      { key: "code", secret: true },
      { key: "item", node: true }
    ],
    rows: Array.from({ length: count }, (_, index) => registerRow(index, layout)),
    coverage: { complete: true },
    list: { key: "ticket-register", place: "part=1" },
    ...over
  };
}

/** The answer of a read on one screen. */
export function readOn(screen: string, data: unknown): TestEnvironmentTransition {
  return { action: "read", from: screen, data: data as JsonValue };
}

/** The desks in which each ticket up to `count` has been held, in order, and the holds that lead from each to the next. */
export function holdDesks(count: number, layout: DeskLayout, name: string): { screens: Record<string, EnvironmentView>; on: TestEnvironmentTransition[] } {
  const screens: Record<string, EnvironmentView> = {};
  const on: TestEnvironmentTransition[] = [];
  const screenOf = (held: number): string => `${name}-${held}`;
  for (let held = 0; held <= count; held += 1) screens[screenOf(held)] = desk(layout, { shown: count, held: Array.from({ length: held }, (_, index) => index) });
  for (let held = 0; held < count; held += 1) on.push({ action: "hold", from: screenOf(held), target: refOf(held, layout), to: screenOf(held + 1) });
  return { screens, on };
}
