import { describe, expect, it } from "vitest";
import { environmentDataResultSchema, type EnvironmentDataResult } from "../index.ts";

const base: EnvironmentDataResult = {
  columns: [{ key: "Ticket name", label: "Ticket" }, { key: "price", attribute: "value", valueType: "number" }, { key: "item", node: true }],
  rows: [{ "Ticket name": "Night ferry", price: 12.5, item: { attributes: { role: "row", text: "Night ferry" } } }],
  coverage: { complete: true }
};
const accepts = (value: unknown): boolean => environmentDataResultSchema.safeParse(value).success;

describe("the data result schema", () => {
  it("accepts rows with every column, whatever its key, and what the read says of itself", () => {
    const value: EnvironmentDataResult = {
      ...base,
      list: { key: "tickets", place: "part=2" },
      coverage: { complete: false, more: true, reason: "still_loading" },
      asked: ["price"],
      assumptions: [{ path: "fields.1", written: "Price", column: "price", how: "spelling", score: 1 }],
      conditions: { tested: [{ column: "price", keptValues: ["12.5"] }, {}], leftOut: [{ row: { price: 40 }, failed: [0], position: { part: 1, item: 4 }, marks: [{ kind: "outside", said: "Join" }] }] }
    };
    expect(environmentDataResultSchema.parse(value)).toEqual(value);
  });

  it("takes rows or the capture that holds them, never both and never neither", () => {
    const recordsCapture = { version: 1, captureId: "c.1", datasetId: "d.1" };
    const { rows, ...without } = base;
    expect(accepts({ ...without, recordsCapture })).toBe(true);
    expect(accepts({ ...without, rows, recordsCapture })).toBe(false);
    expect(accepts(without)).toBe(false);
  });

  it("refuses a result that does not say its coverage, names a column it has not, or repeats one", () => {
    const { coverage: _coverage, ...without } = base;
    expect(accepts(without)).toBe(false);
    expect(accepts({ ...base, asked: ["seat"] })).toBe(false);
    expect(accepts({ ...base, columns: [...base.columns, { key: "price" }] })).toBe(false);
    expect(accepts({ ...base, assumptions: [{ path: "fields.0", written: "x", column: "seat", how: "nearest", score: 0.8 }] })).toBe(false);
    expect(accepts({ ...base, conditions: { tested: [{}], leftOut: [{ row: {}, failed: [1] }] } })).toBe(false);
    expect(accepts({ ...base, conditions: { tested: [{}], leftOut: [{ row: {}, failed: [] }] } })).toBe(false);
    expect(accepts({ ...base, unknown: 1 })).toBe(false);
  });
});
