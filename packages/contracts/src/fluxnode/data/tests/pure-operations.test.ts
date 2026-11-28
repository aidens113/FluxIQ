import { describe, expect, it } from "vitest";
import { dataJsonPathSchema, dataStepSchema } from "../index.ts";

describe("generic pure data operation declarations", () => {
  it("reads explicit select/expand/regex operations with closed shapes", () => {
    expect(dataStepSchema.safeParse({ id: "selected", kind: "json_select", path: [{ descendants: true }, { key: "items" }, { each: true }], as: "chosen", pointerAs: "origin" }).success).toBe(true);
    expect(dataStepSchema.safeParse({ id: "expanded", kind: "expand", from: { field: "items" }, as: "item", indexAs: "position" }).success).toBe(true);
    const regex = dataStepSchema.safeParse({ id: "matched", kind: "regex", from: { field: "text" }, pattern: "" , as: "match" });
    expect(regex.success && regex.data.kind === "regex" && regex.data.mode).toBe("first");
    expect(regex.success && regex.data.kind === "regex" && regex.data.flags).toBe("");
  });

  it("distinguishes path instructions from literal prototype-named keys", () => {
    expect(dataJsonPathSchema.safeParse([]).success).toBe(true);
    expect(dataJsonPathSchema.safeParse([{ key: "__proto__" }, { key: "" }, { index: 0 }]).success).toBe(true);
    for (const invalid of [[{ each: false }], [{ descendants: true, key: "x" }], [{ index: -1 }], [{ execute: "code" }]]) expect(dataJsonPathSchema.safeParse(invalid).success).toBe(false);
  });

  it("refuses unsupported/duplicate flags, alias collisions and callback/code forms", () => {
    for (const flags of ["g", "u", "y", "ii", "imsx"]) expect(dataStepSchema.safeParse({ id: "r", kind: "regex", from: { value: "text" }, pattern: "a", flags, as: "match" }).success).toBe(false);
    expect(dataStepSchema.safeParse({ id: "s", kind: "json_select", path: [], as: "x", pointerAs: "x" }).success).toBe(false);
    expect(dataStepSchema.safeParse({ id: "e", kind: "expand", from: { field: "items" }, as: "x", indexAs: "x" }).success).toBe(false);
    expect(dataStepSchema.safeParse({ id: "r", kind: "regex", from: { value: "text" }, pattern: "a", as: "match", callback: "run" }).success).toBe(false);
    expect(dataStepSchema.safeParse({ id: "e", kind: "expand", from: { code: "run" }, as: "x" }).success).toBe(false);
  });
});
