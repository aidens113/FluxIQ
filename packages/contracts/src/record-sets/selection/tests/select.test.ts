import { describe, expect, it } from "vitest";
import { parseAutomationStudioRecordProcessing } from "../../process/index.ts";
import type { AutomationStudioRecordSchema } from "../../schema.ts";
import { selectAutomationStudioRecordRows } from "../index.ts";
import type { JsonObject, JsonValue } from "../../../core.ts";

const schema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "id", label: "Id", valueType: "string" }, { id: "score", label: "Score", valueType: "number" }, { id: "details", label: "Details", valueType: "json" }] };

describe("explicit read selection over complete source rows", () => {
  it("preserves duplicate occurrences and capture order when selection is absent", () => {
    const rows = [{ id: "same", score: 2 }, { id: "same", score: 2 }];
    expect(selectAutomationStudioRecordRows({ rows, schema })).toEqual({ rows, originalCount: 2, selectedCount: 2 });
  });

  it("deduplicates before sorting and limiting while retaining every safe column", () => {
    const rows = [{ id: "a", score: 2, details: { mark: "first" } }, { id: "b", score: 9, details: { mark: "kept" } }, { id: "a", score: 100, details: { mark: "duplicate" } }, { id: "c", score: 5, details: { mark: "kept too" } }];
    const result = selectAutomationStudioRecordRows({ rows, schema, selection: { dedupe: { by: ["id"] }, sort: [{ field: "score", order: "desc", as: "number" }], limit: 2 } });
    expect(result).toEqual({ rows: [rows[1], rows[3]], originalCount: 4, selectedCount: 2 });
    expect(rows[2]?.score).toBe(100);
  });

  it("allows large explicit limits and the safe-integer boundary without an infrastructure ceiling", () => {
    const rows = Array.from({ length: 10001 }, (_, index) => ({ id: String(index), score: index }));
    expect(selectAutomationStudioRecordRows({ rows, schema, selection: { limit: 10001 } }).rows).toHaveLength(10001);
    expect(selectAutomationStudioRecordRows({ rows, schema, selection: { limit: Number.MAX_SAFE_INTEGER } }).selectedCount).toBe(10001);
    expect(parseAutomationStudioRecordProcessing({ limit: Number.MAX_SAFE_INTEGER }, schema).ok).toBe(true);
    for (const limit of [0, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => selectAutomationStudioRecordRows({ rows: [], schema, selection: { limit } })).toThrow("record_selection.invalid");
      expect(parseAutomationStudioRecordProcessing({ limit }, schema).ok).toBe(false);
    }
  });

  it("retains undeclared complete fields and distinct occurrences when dedupe is not explicitly authored", () => {
    const inputSchema = { ...schema, primaryKey: ["id"] };
    const rows = Object.freeze([Object.freeze({ id: "same", score: 2, outside: "first" }), Object.freeze({ id: "same", score: 2, outside: "second" })]);
    expect(selectAutomationStudioRecordRows({ rows, schema: inputSchema }).rows).toEqual(rows);
    for (const selection of [{ limit: 2 }, { sort: [{ field: "score", order: "desc" as const }] }]) {
      const selected = selectAutomationStudioRecordRows({ rows, schema: inputSchema, selection });
      expect(selected.rows).toEqual(rows);
      expect(selected.selectedCount).toBe(2);
      expect(selected.rows[0]).not.toBe(rows[0]);
    }
    expect(selectAutomationStudioRecordRows({ rows, schema: inputSchema, selection: { dedupe: { by: ["id"] } } }).rows).toEqual([rows[0]]);
  });

  it("keeps late large/deep/prototype-named fields through deliberate row selection without mutating originals", () => {
    let deep: JsonValue = Object.freeze({ leaf: true });
    for (let index = 0; index < 12000; index += 1) deep = Object.freeze({ next: deep });
    const rows: JsonObject[] = Array.from({ length: 10002 }, (_, score) => ({ id: String(score), score }));
    const last = rows[10001]!;
    Object.defineProperty(last, "__proto__", { value: Object.freeze({ safe: true }), enumerable: true });
    Object.assign(last, { extra: "PRIVATE_COMPLETE_VALUE".repeat(5000), deep, constructor: false, empty: null, zero: 0 });
    Object.freeze(last);
    const selected = selectAutomationStudioRecordRows({ rows, schema, selection: { sort: [{ field: "score", order: "desc" }], limit: 1 } });
    const row = selected.rows[0]!;
    expect(row.score).toBe(10001);
    expect(row.extra).toBe(last.extra);
    expect(row.deep).toBe(deep);
    expect(row.constructor).toBe(false);
    expect(row.empty).toBeNull();
    expect(row.zero).toBe(0);
    expect(Object.hasOwn(row, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.getOwnPropertySymbols(row)).toEqual([]);
    row.score = -1;
    expect(last.score).toBe(10001);
    expect(rows).toHaveLength(10002);
  });

  it("applies explicit field exclusion by path and refuses unavailable encryption without blanket value masking", () => {
    const inputSchema: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "secret", label: "Secret", valueType: "string", handling: "exclude" }, { id: "score", label: "Score", valueType: "number" }] };
    const original = Object.freeze({ secret: "equal_value", ordinary: "equal_value", score: 2 });
    for (const selection of [{}, { limit: 1 }]) {
      const result = selectAutomationStudioRecordRows({ rows: [original], schema: inputSchema, selection });
      expect(result.rows).toEqual([{ ordinary: "equal_value", score: 2 }]);
      expect(Object.hasOwn(result.rows[0]!, "secret")).toBe(false);
    }
    const encrypted: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "secret", label: "Secret", valueType: "string", handling: "encrypt" }] };
    expect(() => selectAutomationStudioRecordRows({ rows: [original], schema: encrypted })).toThrow("record_schema.encrypt_unavailable");
    expect(original.secret).toBe("equal_value");
  });

  it("preserves existing opaque metadata while stripping its own positional token and never invokes source accessors", () => {
    const opaque = Symbol("opaque source metadata");
    const original = { id: "kept", score: 2, extra: true };
    Object.defineProperty(original, opaque, { value: Object.freeze({ source: "trusted" }), enumerable: true });
    const selected = selectAutomationStudioRecordRows({ rows: [original], schema, selection: { limit: 1 } }).rows[0]!;
    expect(Object.getOwnPropertySymbols(selected)).toEqual([opaque]);
    expect(Reflect.get(selected, opaque)).toBe(Reflect.get(original, opaque));
    let invoked = 0;
    const unsafe = Object.defineProperty({ score: 1 }, "unknown", { enumerable: true, get() {
      invoked += 1;
      throw new Error("PRIVATE_ACCESSOR");
    } });
    expect(() => selectAutomationStudioRecordRows({ rows: [unsafe], schema })).toThrow("record_selection.invalid_source");
    const excluded = { schemaVersion: "0.1" as const, fields: [{ id: "unknown", label: "Unknown", valueType: "string" as const, handling: "exclude" as const }, { id: "score", label: "Score", valueType: "number" as const }] };
    expect(selectAutomationStudioRecordRows({ rows: [unsafe], schema: excluded }).rows).toEqual([{ score: 1 }]);
    expect(invoked).toBe(0);
  });
});
