// A column goes by its key and by nothing else: not by where it stood, nor by
// what stood beside it. Made-up columns of a ticket kiosk.

import { parseAutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstProcessedRows } from "../../../../automation-service/service/answer-first/rows/index.ts";
import { environmentRecordOutput, environmentRecordSchema } from "../../index.ts";
import { ticketData, ticketResult } from "../../tests/ticket-data.ts";
import { environmentColumnId } from "../index.ts";

const KEYS = ["名前", "席", "料金", "Price ($)", "Price (€)", "Price", "price", "Price_", "ticket name", "ticket-name", "ticket_name", "café", "cafe", "ref", "not_shown", "constructor", "", " ", "\ud800", "\ud801", "a".repeat(300), `${"a".repeat(300)}b`];

describe("the id of a column", () => {
  it("is another for every key, and one a record field may have", () => {
    const ids = KEYS.map(environmentColumnId);
    expect(new Set(ids).size).toBe(KEYS.length);
    expect(ids.filter((id) => /^\d|[^A-Za-z0-9_-]/u.test(id) || id.length > 100)).toEqual([]);
    for (const id of ids) expect(parseAutomationStudioRecordSchema({ schemaVersion: "0.1", fields: [{ id, label: "x", valueType: "json" }] })).toMatchObject({ ok: true });
  });

  it("is the key itself where it can be, and never another key's id", () => {
    expect(["price", "Ticket-name", "seats_left"].map(environmentColumnId)).toEqual(["price", "Ticket-name", "seats_left"]);
    for (const key of KEYS) {
      const id = environmentColumnId(key);
      if (id !== key) expect(environmentColumnId(id)).not.toBe(id);
    }
  });

  it("is the same whatever columns stand beside it and in whatever order", () => {
    const idsOf = (keys: readonly string[]): Map<string, string> => new Map(ticketData(ticketResult(0, { columns: keys.map((key) => ({ key })), rows: [], asked: [] })).columns.map((column) => [column.key, column.id]));
    const shown = KEYS.filter((key) => key.trim() !== "" && !/[\ud800-\udfff]/u.test(key) && key.length < 200 && key !== "ref");
    const all = idsOf(shown);
    for (const keys of [[...shown].reverse(), shown.slice(3), shown.filter((_, at) => at % 2 === 0)]) for (const [key, id] of idsOf(keys)) expect([key, id]).toEqual([key, all.get(key)]);
    for (const key of shown) expect(idsOf([key]).get(key)).toBe(all.get(key));
  });
});

describe("a later read's rows", () => {
  const read = (columns: readonly string[]) => ticketData(ticketResult(0, {
    columns: columns.map((key) => ({ key })), asked: [],
    rows: [0, 1].map((row) => Object.fromEntries(columns.map((key) => [key, `${key} of ${row}`])))
  }));
  const first = read(["名前", "席", "Price ($)", "Price (€)"]);
  const schema = environmentRecordSchema(first)!;
  const euros = environmentColumnId("Price (€)");
  const processed = (columns: readonly string[]) => automationStudioAnswerFirstProcessedRows(read(columns).rows, schema, { columns: [euros, environmentColumnId("席")], dedupe: false }).rows;

  it("give processing declared on the first read the same columns' values, reordered, with columns more and with columns less", () => {
    const expected = [0, 1].map((row) => ({ [euros]: `Price (€) of ${row}`, [environmentColumnId("席")]: `席 of ${row}` }));
    expect(processed(["名前", "席", "Price ($)", "Price (€)"])).toEqual(expected);
    expect(processed(["Price (€)", "Price ($)", "席", "名前"])).toEqual(expected);
    expect(processed(["備考", "Price (£)", "席", "名前", "Price (€)"])).toEqual(expected);
    for (const row of processed(["席", "Price ($)", "名前"])) {
      expect(row[euros] ?? null).toBeNull();
      expect(row[environmentColumnId("席")]).toMatch(/^席 of/u);
    }
  });

  it("fill the dataset the first read named, whatever order and labels their columns came in", () => {
    const named = environmentRecordOutput("kiosk.read", first)!;
    expect(environmentRecordOutput("kiosk.read", read(["Price (€)", "席", "名前", "Price ($)"]))!.datasetId).toBe(named.datasetId);
    const relabelled = ticketData(ticketResult(0, { columns: ["名前", "席", "Price ($)", "Price (€)"].map((key) => ({ key, label: `${key}!` })), rows: [], asked: [] }));
    expect(environmentRecordOutput("kiosk.read", relabelled)!.schema.fields.map(({ id }) => id)).toEqual(named.schema.fields.map(({ id }) => id));
    expect(environmentRecordOutput("kiosk.read", read(["名前", "席", "Price ($)"]))!.datasetId).not.toBe(named.datasetId);
  });
});

describe("what a saved column is called", () => {
  const labels = (columns: { key: string; label?: string }[]) => new Map(environmentRecordSchema(ticketData(ticketResult(0, { columns, rows: [], asked: [] })))!.fields.map((field) => [field.id, field.label]));

  it("is its label where no other column goes by it, and its id where one does, whichever came first", () => {
    const columns = [{ key: "a", label: "Price" }, { key: "b", label: "price" }, { key: "c", label: "Seats" }, { key: "seats", label: "Left" }, { key: "d", label: "Day" }];
    for (const given of [columns, [...columns].reverse()]) expect(Object.fromEntries(labels(given))).toEqual({ a: "a", b: "b", c: "c", seats: "Left", d: "Day" });
  });
});
