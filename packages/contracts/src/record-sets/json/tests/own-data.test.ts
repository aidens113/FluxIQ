import { describe, expect, it } from "vitest";
import { automationStudioRecordJsonOwnData } from "../index.ts";

describe("descriptor-only JSON container reads", () => {
  it("lists canonical own keys, omits undefined members and reads holes as null", () => {
    const record = Object.freeze(JSON.parse('{"b":1,"__proto__":2,"a":null,"":3}') as Record<string, unknown>);
    expect(automationStudioRecordJsonOwnData.open(record, true)).toEqual({ array: false, keys: ["", "__proto__", "a", "b"] });
    expect(automationStudioRecordJsonOwnData.get(record, "__proto__")).toBe(2);
    expect(automationStudioRecordJsonOwnData.open(Object.freeze({ x: undefined, y: 0 }), false)).toEqual({ array: false, keys: ["y"] });
    const sparse = new Array(2);
    sparse[1] = false;
    Object.freeze(sparse);
    expect(automationStudioRecordJsonOwnData.open(sparse, true)).toEqual({ array: true, length: 2 });
    expect(automationStudioRecordJsonOwnData.get(sparse, 0)).toBeNull();
    expect(automationStudioRecordJsonOwnData.get(sparse, 1)).toBe(false);
  });

  it("refuses accessors, inherited prototypes and mutable containers without invoking them", () => {
    let calls = 0;
    const accessor = Object.freeze(Object.defineProperty({}, "a", { get: () => {
      calls += 1;
      return 1;
    }, enumerable: true }));
    expect(() => automationStudioRecordJsonOwnData.open(accessor, true)).toThrow("records.invalid_json");
    expect(() => automationStudioRecordJsonOwnData.get(accessor, "a")).toThrow("records.invalid_json");
    expect(calls).toBe(0);
    expect(() => automationStudioRecordJsonOwnData.open(Object.freeze(new Date(0)), true)).toThrow("records.invalid_json");
    expect(() => automationStudioRecordJsonOwnData.open({ a: 1 }, true)).toThrow("records.mutable_json");
    expect(() => automationStudioRecordJsonOwnData.open([1], true)).toThrow("records.mutable_json");
  });
});
