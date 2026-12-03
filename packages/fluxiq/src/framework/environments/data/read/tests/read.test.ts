import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentModelLens, environmentModelProjection, EnvironmentSeenValues } from "../../../evidence/model-text/index.ts";
import { environmentSavedNode } from "../../../targets/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment } from "../../../tests/made-up-environment.ts";
import { environmentNodeOfRow, readEnvironmentData } from "../../index.ts";
import { kioskRules, ticketData, ticketResult, ticketRow } from "../../tests/ticket-data.ts";

const read = (value: unknown, captured?: JsonObject[]) => readEnvironmentData(kioskEnvironment, kioskRules, value as JsonValue, captured);

describe("a data result as Core holds it", () => {
  it("keeps every row and every column, asked for or not, hidden and undeclared ones too, and no secret", () => {
    const data = ticketData(ticketResult(10_000));
    expect(data.rows).toHaveLength(10_000);
    expect(data.rows[9_999]).toEqual({
      Ticket_name: "Harbour tour 9999",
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
    const columns = ["Ticket name", "Ticket-name!", "Ticket name?", "价格", "ref", "__proto__", "constructor"].map((key) => ({ key }));
    const { columns: held } = ticketData(ticketResult(0, { columns, rows: [], asked: [] }));
    expect(held.map((column) => column.id)).toEqual(["Ticket_name", "Ticket-name", "Ticket_name_2", "column_4", "column_5", "proto", "column_7"]);
    expect(held.map((column) => column.label)).toEqual(columns.map((column) => column.key));
  });

  it("shows a column read from an attribute only where the environment shows that attribute, whatever the client says", () => {
    const columns = [{ key: "a", attribute: "text" }, { key: "b", attribute: "path" }, { key: "c", attribute: "unknown" }, { key: "Handle" }, { key: "d", label: "P.i.n" }, { key: "e", hidden: true as const }];
    expect(ticketData(ticketResult(0, { columns, rows: [], asked: [] })).columns.map((column) => [column.key, column.shown])).toEqual([["a", true], ["b", false], ["c", false], ["Handle", false], ["d", false], ["e", false]]);
  });

  it("reads a bare list: of objects, of plain values, and of nodes", () => {
    const objects = read([{ title: "Night ferry", handle: "h-9" }, { title: "Day pass", price: 4 }]);
    expect(objects).toMatchObject({ status: "rows", data: { rows: [{ title: "Night ferry", not_shown: { attributes: { handle: "h-9" } } }, { title: "Day pass", price: 4 }] } });
    expect(read(["a", 2])).toMatchObject({ status: "rows", data: { rows: [{ value: "a" }, { value: 2 }] } });
    const nodes = read([{ ref: "r-1", attributes: { role: "row", text: "Night ferry", value: "9137", path: "p/1" }, secret: ["value"], children: [{ ref: "r-2", attributes: { text: "Deck" } }] }]);
    expect(nodes).toMatchObject({ status: "rows", data: { rows: [{ role: "row", text: "Night ferry", children: [{ rowNode: { attributes: { text: "Deck" } } }], node: { rowNode: { attributes: { role: "row", text: "Night ferry", path: "p/1" } } } }] } });
    expect(JSON.stringify(nodes)).not.toMatch(/9137|"r-/u);
  });

  it("makes a column of a bare list a node column where every value of it is a node, whatever else the node holds", () => {
    const control = (text: string) => ({ ref: `r-${text}`, attributes: { text }, actions: ["tap"] });
    const reading = read([{ title: "a", control: control("Go"), mixed: control("x") }, { title: "b", control: null, mixed: "x" }]);
    expect(reading).toMatchObject({ status: "rows", data: { rows: [{ control: { rowNode: { attributes: { text: "Go" } } } }, { title: "b" }] } });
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

  it("withholds a text that repeats a secret attribute of any node, or its own row's secret column, and no other", () => {
    const rows = [ticketRow(0, { seats: "PIN-7F3Q at SECRET-1", gate: ["code SECRET-0"] }), ticketRow(1, { seats: "code SECRET-0", item: null })];
    const [first, second] = ticketData(ticketResult(0, { rows })).rows;
    expect(first!.seats).toContain("(environment.value_withheld)");
    expect(JSON.stringify(first!.not_shown)).not.toContain("SECRET-0");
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
    const context = kioskContext();
    const lens = environmentModelLens(kioskEnvironment);
    const project = environmentModelProjection(lens, new EnvironmentSeenValues(lens, context.store));
    const { rows } = ticketData(ticketResult(2));
    const shown = JSON.stringify(project({ rows: rows as JsonValue, text: JSON.stringify(rows) }));
    expect(shown).not.toMatch(/staff-note|gate-mark|screen\/list/u);
    expect(shown).toContain("Harbour tour 1");
  });
});
