import { describe, expect, it } from "vitest";
import { copyAutomationStudioRecordJson, serializeAutomationStudioRecordJson } from "../index.ts";

describe("complete iterative record JSON", () => {
  it("refuses enumerable accessors without invoking them and retains own prototype-named data", () => {
    let invoked = 0;
    const object = Object.defineProperty({}, "value", { enumerable: true, get() {
      invoked += 1;
      throw new Error("private getter");
    } });
    const array = Object.defineProperty([1], "0", { enumerable: true, get() {
      invoked += 1;
      throw new Error("private index");
    } });
    expect(copyAutomationStudioRecordJson(object)).toBeUndefined();
    expect(copyAutomationStudioRecordJson(array)).toBeUndefined();
    expect(invoked).toBe(0);
    const hidden = Object.defineProperty({ safe: true }, "hidden", { get() {
      invoked += 1;
      throw new Error("not JSON");
    } });
    expect(copyAutomationStudioRecordJson(hidden)).toEqual({ safe: true });
    const original = JSON.parse('{"__proto__":{"safe":true},"constructor":1}');
    const copied = copyAutomationStudioRecordJson(original)!;
    if (typeof copied !== "object" || copied === null) throw new Error("Expected a copied object");
    expect(Object.hasOwn(copied, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(copied)).toBe(Object.prototype);
    expect(invoked).toBe(0);
  });
  it("keeps default canonical source encoding independent of legacy digest formatting", () => {
    const value = { z: undefined, a: 1, A: 2 };
    expect(serializeAutomationStudioRecordJson(value, true)).toBe('{"A":2,"a":1}');
    expect(serializeAutomationStudioRecordJson(value, true, { compareKeys: (a, b) => a.localeCompare(b), legacyStable: true })).toBe(`{${Object.keys(value).sort((a, b) => a.localeCompare(b)).map(key => `${JSON.stringify(key)}:${value[key as keyof typeof value] ?? "null"}`).join(",")}}`);
  });
  it("copies/serializes deeply nested large values without a recursive depth ceiling", () => {
    let value: unknown = "\u00e9".repeat(70_000);
    for (let depth = 0; depth < 4096; depth += 1) value = { next: value };
    const copied = copyAutomationStudioRecordJson(value);
    expect(copied).toBeDefined();
    let leaf: unknown = copied;
    for (let depth = 0; depth < 4096; depth += 1) leaf = (leaf as { next: unknown }).next;
    expect(leaf).toBe("\u00e9".repeat(70_000));
    const json = serializeAutomationStudioRecordJson(copied);
    expect(json.startsWith('{"next":')).toBe(true);
    expect(json.endsWith("}".repeat(4096))).toBe(true);
    expect(JSON.parse(json)).toBeDefined();
  });

  it("preserves own prototype-named fields and canonical order without polluting prototypes", () => {
    const value: unknown = JSON.parse('{"z":1,"__proto__":{"polluted":true},"a":[true,null,0]}');
    const copied = copyAutomationStudioRecordJson(value) as Record<string, unknown>;
    expect(Object.getPrototypeOf(copied)).toBe(Object.prototype);
    expect(Object.hasOwn(copied, "__proto__")).toBe(true);
    expect(copied.polluted).toBeUndefined();
    expect(serializeAutomationStudioRecordJson(copied, true)).toBe('{"__proto__":{"polluted":true},"a":[true,null,0],"z":1}');
  });

  it("refuses malformed JSON values while allowing repeated acyclic objects", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const sparse = new Array(2);
    sparse[1] = true;
    for (const value of [cyclic, sparse, { value: Infinity }, { value: undefined }, { value: () => 1 }, new Date()]) expect(copyAutomationStudioRecordJson(value)).toBeUndefined();
    expect(() => serializeAutomationStudioRecordJson(cyclic)).toThrow("records.invalid_json");
    expect(copyAutomationStudioRecordJson([{}, {}])).toEqual([{}, {}]);
    const repeated = { value: true };
    expect(copyAutomationStudioRecordJson([repeated, repeated])).toEqual([{ value: true }, { value: true }]);
  });
});
