import { describe, expect, it } from "vitest";
import { describeJsonValue, serializeJson } from "../index.ts";

describe("serializeJson", () => {
  it("preserves ordinary JSON wire text and omits only requested undefined object members", () => {
    const value = { z: [null, true, -0, "\u{1f600}"], omitted: undefined, a: { b: 2, omitted: undefined } };
    expect(serializeJson(value, { omitUndefinedProperties: true })).toBe(JSON.stringify(value));
    expect(serializeJson({ z: 2, a: 1 }, { sortKeys: true })).toBe('{"a":1,"z":2}');
    expect(() => serializeJson(value)).toThrow(TypeError);
    expect(() => serializeJson([undefined], { omitUndefinedProperties: true })).toThrow(TypeError);
  });

  it("retains complete deep values while omitting optional envelope fields", () => {
    const depth = 12000;
    const text = "x".repeat(80 * 1024);
    let value: unknown = { text, omitted: undefined };
    for (let index = 0; index < depth; index += 1) {
      value = { omitted: undefined, child: value };
    }
    const expected = '{"child":'.repeat(depth) + `{"text":"${text}"}` + "}".repeat(depth);
    expect(serializeJson(value, { omitUndefinedProperties: true })).toBe(expected);
  });

  it("refuses cycles and non-JSON without invoking accessors, and permits repeated acyclic references", () => {
    const shared = { value: 1 };
    expect(serializeJson({ first: shared, second: shared })).toBe('{"first":{"value":1},"second":{"value":1}}');
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    let invoked = false;
    const accessor = Object.defineProperty({}, "value", {
      enumerable: true,
      get: () => {
        invoked = true;
        return 1;
      }
    });
    for (const value of [cyclic, accessor, 1n, Number.NaN, new Date(), [1, , 3]]) {
      expect(() => serializeJson(value)).toThrow(TypeError);
      expect(describeJsonValue(value)).toBe("a non-JSON value");
    }
    expect(invoked).toBe(false);
    expect(describeJsonValue({ z: 2, a: 1 })).toBe('{"a":1,"z":2}');
  });
});
