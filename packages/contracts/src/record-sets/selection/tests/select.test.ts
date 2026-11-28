import { describe, expect, it } from "vitest";
import { parseAutomationStudioRecordProcessing } from "../../process/index.ts";
import type { AutomationStudioRecordSchema } from "../../schema.ts";
import { selectAutomationStudioRecordRows } from "../index.ts";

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
});
