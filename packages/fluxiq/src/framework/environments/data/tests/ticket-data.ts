// What a ticket kiosk's client answers when it reads a list of tickets: rows
// with shown, hidden, secret and undeclared columns, and each row's own node.

import type { EnvironmentDataResult, EnvironmentDataRow } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentColumnId, readEnvironmentData, type EnvironmentReadData } from "../index.ts";

export const kioskRules = environmentNodeRules(kioskEnvironment);
export const SCOPE = { projectId: "project.1", flowId: "flow.1" };

/** What the column `Ticket name` goes by. */
export const TICKET_NAME = environmentColumnId("Ticket name");

/** One ticket's row. `staff` is declared hidden, `code` secret, `gate` is never declared, and `item` is the row's own node. */
export function ticketRow(index: number, over: Record<string, JsonValue> = {}): EnvironmentDataRow {
  return {
    "Ticket name": `Harbour tour ${index}`,
    price: 10 + (index % 7),
    seats: `${index % 40} left`,
    staff: `staff-note-${index}`,
    code: `SECRET-${index}`,
    gate: `gate-mark-${index}`,
    item: { ref: `r-${index}`, attributes: { role: "row", text: `Harbour tour ${index}`, path: `screen/list/${index}`, pin: "PIN-7F3Q" }, secret: ["pin"], actions: ["tap"] } as unknown as JsonValue,
    ...over
  };
}

/** The whole answer: the call asked for the price alone, and every column came back. */
export function ticketResult(count: number, over: Partial<EnvironmentDataResult> = {}): EnvironmentDataResult {
  return {
    columns: [
      { key: "Ticket name", label: "Ticket name", attribute: "text", identifies: true },
      { key: "price", valueType: "number", semanticType: "currency" },
      { key: "seats" },
      { key: "staff", hidden: true },
      { key: "code", secret: true },
      { key: "item", node: true }
    ],
    rows: Array.from({ length: count }, (_, index) => ticketRow(index)),
    coverage: { complete: true, more: true },
    list: { key: "tickets-by-the-door", place: "part=2" },
    asked: ["price"],
    ...over
  };
}

/** The answer read, or a failure that says why it is not rows. */
export function ticketData(result: EnvironmentDataResult): EnvironmentReadData {
  const reading = readEnvironmentData(kioskEnvironment, kioskRules, result as unknown as JsonValue);
  if (reading.status !== "rows") throw new Error(JSON.stringify(reading));
  return reading.data;
}
