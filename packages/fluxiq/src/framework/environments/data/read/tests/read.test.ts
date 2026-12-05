import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { parseAutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentModelLens, environmentModelProjection } from "../../../evidence/model-text/index.ts";
import { environmentSavedNode } from "../../../targets/index.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import { environmentNodeOfRow, readEnvironmentData } from "../../index.ts";
import { kioskRules, TICKET_NAME, ticketData, ticketResult, ticketRow } from "../../tests/ticket-data.ts";

const read = (value: unknown, captured?: JsonObject[]) => readEnvironmentData(kioskEnvironment, kioskRules, value as JsonValue, captured);

describe("a data result as Core holds it", () => {
  it("keeps every row and every column, asked for or not, hidden and undeclared ones too, and no secret", () => {
    const data = ticketData(ticketResult(10_000));
    expect(data.rows).toHaveLength(10_000);
    expect(data.rows[9_999]).toEqual({
      [TICKET_NAME]: "Harbour tour 9999",
      price: 10 + (9_999 % 7),
      seats: "39 left",
      item: { rowNode: { attributes: { role: "row", text: "Harbour tour 9999", path: "screen/list/9999" } } },
      not_shown: { attributes: { staff: "staff-note-9999", gate: "gate-mark-9999", item: { actions: ["tap"] } }, capturedOnly: true }
    });
    expect(JSON.stringify(data)).not.toMatch(/SECRET-|PIN-7F3Q|"r-\d/u);
  });

  it("holds a row's item as a row node a step can be bound to, and nothing else a step could take for a target", () => {
    const [row] = ticketData(ticketResult(1)).rows;
    expect(environmentNodeOfRow(row!, "item")).toEqual({ attributes: { role: "row", text: "Harbour tour 0", path: "screen/list/0" } });
    for (const key of Object.keys(row!)) {
      expect(environmentSavedNode(row![key])).toBeUndefined();
      if (key !== "item") expect(environmentNodeOfRow(row!, key)).toBeUndefined();
    }
  });

  it("keeps a nested item's whole hierarchy, its nodes as row nodes with no secret and no ref", () => {
    const seats = { ref: "r-x", attributes: { role: "list", pin: "9137", area: { deep: [1] } }, secret: ["pin"], children: [{ ref: "r-y", attributes: { text: "Aisle", handle: "h-1" } }] };
    const data = ticketData(ticketResult(1, { rows: [ticketRow(0, { seats: seats as unknown as JsonValue })] }));
    expect(data.rows[0]!.seats).toEqual({ rowNode: { attributes: { role: "list" } }, attributes: { area: { deep: [1] } }, children: [{ rowNode: { attributes: { text: "Aisle", handle: "h-1" } } }] });
  });

  it("gives every column an id a record can hold, with the key as its label, and no two the same", () => {
    const columns = ["Ticket name", "Ticket-name!", "Ticket name?", "价格", "ref", "__proto__", "constructor", "Ticket-name", "ticket-name"].map((key) => ({ key }));
    const { columns: held } = ticketData(ticketResult(0, { columns, rows: [], asked: [] }));
    expect(held.map((column) => column.id.replace(/_x[0-9a-f]{12}$/u, "_x"))).toEqual(["Ticket_name_x", "Ticket-name_x", "Ticket_name_x", "column_x", "ref_x", "proto_x", "constructor_x", "Ticket-name", "ticket-name"]);
    expect(new Set(held.map((column) => column.id)).size).toBe(columns.length);
    expect(held.map((column) => column.label)).toEqual(columns.map((column) => column.key));
    for (const { id, label } of held) expect(parseAutomationStudioRecordSchema({ schemaVersion: "0.1", fields: [{ id, label, valueType: "json" }] })).toMatchObject({ ok: true });
  });

  it("shows a column read from an attribute only where the environment shows that attribute, whatever the client says", () => {
    const columns = [{ key: "a", attribute: "text" }, { key: "b", attribute: "path" }, { key: "c", attribute: "unknown" }, { key: "Handle" }, { key: "d", label: "P.i.n" }, { key: "e", hidden: true as const }];
    expect(ticketData(ticketResult(0, { columns, rows: [], asked: [] })).columns.map((column) => [column.key, column.shown])).toEqual([["a", true], ["b", false], ["c", false], ["Handle", false], ["d", false], ["e", false]]);
  });

  it("reads a bare list: of objects, of plain values, and of nodes", () => {
    const objects = read([{ text: "Night ferry", handle: "h-9", gate: 3 }, { Text: "Day pass", text: "Day pass" }]);
    expect(objects).toMatchObject({ status: "rows", data: { rows: [{ text: "Night ferry", not_shown: { attributes: { handle: "h-9", gate: 3 } } }, { Text: "Day pass", text: "Day pass" }] } });
    expect(read(["a", 2])).toMatchObject({ status: "rows", data: { rows: [{ value: "a" }, { value: 2 }] } });
    const nodes = read([{ ref: "r-1", attributes: { role: "row", text: "Night ferry", value: "9137", path: "p/1" }, secret: ["value"], children: [{ ref: "r-2", attributes: { text: "Deck" } }] }]);
    expect(nodes).toMatchObject({ status: "rows", data: { rows: [{ role: "row", text: "Night ferry", children: [{ rowNode: { attributes: { text: "Deck" } } }], node: { rowNode: { attributes: { role: "row", text: "Night ferry", path: "p/1" } } } }] } });
    expect(JSON.stringify(nodes)).not.toMatch(/9137|"r-/u);
  });

  it("shows of a bare list's keys, which nobody declared, only those the environment shows by that name, and captures every one whole", () => {
    const reading = read([{ text: "Night ferry", gate: "gate 9", value: "kept aside", STAFF: ["Ada"] }, { text: "Day pass", gate: { of: 4 } }]);
    if (reading.status !== "rows") throw new Error("no rows");
    expect(reading.data.columns.map(({ key, shown }) => [key, shown])).toEqual([["text", true], ["gate", false], ["value", true], ["STAFF", false]]);
    expect(reading.data.rows).toEqual([
      { text: "Night ferry", value: "kept aside", not_shown: { attributes: { gate: "gate 9", STAFF: ["Ada"] }, capturedOnly: true } },
      { text: "Day pass", not_shown: { attributes: { gate: { of: 4 } }, capturedOnly: true } }
    ]);
    const unshownValue = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, value: { weight: 2, showToModel: false } } });
    const given = readEnvironmentData(unshownValue, environmentNodeRules(unshownValue), [{ value: "kept aside" }]);
    expect(given).toMatchObject({ data: { columns: [{ key: "value", shown: false }], rows: [{ not_shown: { attributes: { value: "kept aside" } } }] } });
    const shownByDefault = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, badge: { weight: 2 } } });
    expect(readEnvironmentData(shownByDefault, environmentNodeRules(shownByDefault), [{ badge: "New" }])).toMatchObject({
      data: { columns: [{ key: "badge", shown: true }], rows: [{ badge: "New" }] }
    });
  });

  it("makes a column of a bare list a node column where every value of it is a node, whatever else the node holds", () => {
    const control = (text: string) => ({ ref: `r-${text}`, attributes: { text }, actions: ["tap"] });
    const reading = read([{ text: "a", control: control("Go"), mixed: control("x") }, { text: "b", control: null, mixed: "x" }]);
    expect(reading).toMatchObject({ status: "rows", data: { rows: [{ control: { rowNode: { attributes: { text: "Go" } } } }, { text: "b" }] } });
    if (reading.status !== "rows") throw new Error("no rows");
    expect(environmentNodeOfRow(reading.data.rows[0]!, "control")).toEqual({ attributes: { text: "Go" } });
    expect(environmentNodeOfRow(reading.data.rows[0]!, "mixed")).toBeUndefined();
  });

  it("holds no ref another node's attribute refers by, and shows no such attribute", () => {
    const covering = defineEnvironment({ ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, coveredBy: { showToModel: true, modelFormat: "node" } } });
    const node = { ref: "r-1", attributes: { role: "row", text: "Deck", coveredBy: "r-cover", area: { deep: [1] } } };
    const reading = readEnvironmentData(covering, environmentNodeRules(covering), [node] as unknown as JsonValue);
    expect(reading).toMatchObject({ status: "rows" });
    expect(JSON.stringify(reading)).not.toMatch(/r-cover|"r-1"/u);
    const declared = readEnvironmentData(covering, environmentNodeRules(covering), { columns: [{ key: "over", attribute: "coveredBy" }, { key: "coveredBy" }], rows: [], coverage: { complete: true } });
    expect(declared).toMatchObject({ data: { columns: [{ key: "over", shown: false }, { key: "coveredBy", shown: false }] } });
  });

  it("drops a secret attribute's value and a secret column's where they stand, and changes no cell that says the same", () => {
    const rows = [ticketRow(0, { seats: "PIN-7F3Q at SECRET-1", gate: ["code SECRET-0"] }), ticketRow(1, { seats: "code SECRET-0", item: null })];
    const [first, second] = ticketData(ticketResult(0, { rows })).rows;
    expect(first).toMatchObject({ seats: "PIN-7F3Q at SECRET-1", item: { rowNode: { attributes: { role: "row", text: "Harbour tour 0", path: "screen/list/0" } } }, not_shown: { attributes: { gate: ["code SECRET-0"] } } });
    expect(JSON.stringify(first!.item)).not.toContain("PIN-7F3Q");
    expect(Object.keys(first!)).not.toContain("code");
    expect(second!.seats).toBe("code SECRET-0");
  });

  it("is other for what is no rows, malformed with places only, and asks for a streamed capture's records", () => {
    for (const value of [undefined, 3, "text", { total: 4 }, { columns: ["a"] }]) expect(read(value)).toEqual({ status: "other" });
    const malformed = read({ ...ticketResult(1), rows: [3], coverage: {} });
    expect(malformed).toMatchObject({ status: "malformed" });
    expect(JSON.stringify(malformed)).not.toMatch(/Harbour|staff/u);
    const { rows, ...without } = ticketResult(2);
    const streamed = { ...without, recordsCapture: { version: 1, captureId: "c", datasetId: "d" } };
    expect(read(streamed)).toEqual({ status: "capture_needed" });
    const reading = read(streamed, rows as unknown as JsonObject[]);
    expect(reading).toEqual(read(ticketResult(2)));
  });

  it("never reaches a model through a request that carries a captured row whole", () => {
    const project = environmentModelProjection(environmentModelLens(kioskEnvironment));
    const { rows } = ticketData(ticketResult(2));
    const shown = JSON.stringify(project({ rows: rows as JsonValue }));
    expect(shown).not.toMatch(/staff-note|gate-mark|screen\/list/u);
    expect(shown).toContain("Harbour tour 1");
  });
});
