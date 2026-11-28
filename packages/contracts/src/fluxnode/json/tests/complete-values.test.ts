import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../core.ts";
import { validateJsonValue } from "../../type-schema/index.ts";
import { canonicalJson, findNonJsonPart, isJsonValue, jsonEqual, jsonValueSchema } from "../index.ts";

function deep(value: JsonValue): JsonValue {
  let current = value;
  for (let index = 0; index < 12000; index += 1) current = { next: current };
  return current;
}

describe("complete JSON source values", () => {
  it("validates, compares and serializes deep values with complete long fields", () => {
    const text = "x".repeat(80 * 1024);
    const left = deep({ text, last: null });
    const right = deep({ last: null, text });
    expect(findNonJsonPart(left)).toBeNull();
    expect(jsonValueSchema.safeParse(left).success).toBe(true);
    expect(validateJsonValue({ type: "object" }, left)).toEqual([]);
    expect(jsonEqual(left, right)).toBe(true);
    const written = canonicalJson(left);
    expect(written).toContain(text);
    expect(written).toBe(canonicalJson(right));
    expect(jsonEqual(JSON.parse(written) as JsonValue, left)).toBe(true);
  });

  it("rejects actual cycles without rejecting shared acyclic references", () => {
    const shared = { text: "kept", nested: { value: 1 } };
    const value = { first: shared, second: shared };
    expect(isJsonValue(value)).toBe(true);
    expect(jsonEqual(value, { first: structuredClone(shared), second: structuredClone(shared) })).toBe(true);
    expect(canonicalJson(value)).toBe('{"first":{"nested":{"value":1},"text":"kept"},"second":{"nested":{"value":1},"text":"kept"}}');
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(findNonJsonPart(cycle)).toEqual(["self"]);
    expect(jsonEqual(cycle as JsonValue, cycle as JsonValue)).toBe(false);
    expect(() => canonicalJson(cycle as JsonValue)).toThrow(TypeError);
    expect(shared).toEqual({ text: "kept", nested: { value: 1 } });
  });

  it("uses own data properties and preserves prototype-named JSON fields", () => {
    const value = JSON.parse('{"__proto__":{"kept":true},"constructor":null,"":0}') as JsonValue;
    expect(isJsonValue(value)).toBe(true);
    expect(canonicalJson(value)).toBe('{"":0,"__proto__":{"kept":true},"constructor":null}');
    let calls = 0;
    const getter = Object.defineProperty({}, "value", { enumerable: true, get() {
      calls += 1;
      return "not read";
    } });
    expect(findNonJsonPart(getter)).toEqual(["value"]);
    expect(calls).toBe(0);
    const inherited = new Array(1);
    Object.setPrototypeOf(inherited, { 0: "inherited" });
    expect(findNonJsonPart(inherited)).toEqual([0]);
  });
});
