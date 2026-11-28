import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../../core/index.ts";
import { selectJsonValues } from "../index.ts";

describe("generic own-value JSON selection", () => {
  it("distinguishes missing, null, primitives and empty arrays", () => {
    const source = { missingSibling: null, values: [1, null, {}, []] };
    expect(selectJsonValues(source, [{ key: "absent" }])).toEqual([]);
    expect(selectJsonValues(source, [{ key: "missingSibling" }])).toEqual([{ value: null, pointer: "/missingSibling" }]);
    expect(selectJsonValues(source, [{ key: "values" }, { each: true }]).map((match) => match.value)).toEqual([1, null, {}, []]);
    expect(selectJsonValues([], [])).toEqual([{ value: [], pointer: "" }]);
    expect(selectJsonValues([], [{ each: true }])).toEqual([]);
    expect(selectJsonValues(null, [{ each: true }])).toEqual([]);
  });

  it("walks descendants including self in stable pre-order and preserves repeated occurrences", () => {
    const repeated = { value: 1 };
    const source = { values: [repeated, repeated], tail: null };
    expect(selectJsonValues(source, [{ descendants: true }]).map((match) => match.pointer)).toEqual(["", "/values", "/values/0", "/values/0/value", "/values/1", "/values/1/value", "/tail"]);
    expect(selectJsonValues(source, [{ descendants: true }, { key: "value" }])).toEqual([{ value: 1, pointer: "/values/0/value" }, { value: 1, pointer: "/values/1/value" }]);
    expect(source.values[0]).toBe(source.values[1]);
  });

  it("selects late records without an argument-count or row limit", () => {
    const values = Array.from({ length: 100002 }, (_, index) => index);
    const selected = selectJsonValues({ values }, [{ key: "values" }, { each: true }]);
    expect(selected).toHaveLength(values.length);
    expect(selected.at(-1)).toEqual({ value: 100001, pointer: "/values/100001" });
  });

  it("reaches deeply retained values without recursion or shortened strings/pointers", () => {
    const text = "full ".repeat(18000);
    let source: JsonValue = { wanted: text };
    for (let index = 0; index < 12000; index += 1) source = { next: source };
    const selected = selectJsonValues(source, [{ descendants: true }, { key: "wanted" }]);
    expect(selected).toHaveLength(1);
    expect(selected[0]?.value).toBe(text);
    expect(selected[0]?.pointer).toBe(`${"/next".repeat(12000)}/wanted`);
  });

  it("keeps prototype-named own fields and never reads inherited values or getters", () => {
    const source = JSON.parse('{"__proto__":null,"constructor":{"a/b~c":1},"":2}') as JsonValue;
    expect(selectJsonValues(source, [{ key: "__proto__" }])).toEqual([{ value: null, pointer: "/__proto__" }]);
    expect(selectJsonValues(source, [{ key: "constructor" }, { key: "a/b~c" }])).toEqual([{ value: 1, pointer: "/constructor/a~1b~0c" }]);
    expect(selectJsonValues(source, [{ key: "toString" }])).toEqual([]);
    expect(selectJsonValues(source, [{ key: "" }])).toEqual([{ value: 2, pointer: "/" }]);
    let calls = 0;
    const getter = Object.defineProperty({}, "hidden", { enumerable: true, get() {
      calls += 1;
      return 1;
    } });
    expect(() => selectJsonValues(getter, [{ descendants: true }])).toThrow();
    expect(calls).toBe(0);
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => selectJsonValues(cycle as JsonValue, [{ descendants: true }])).toThrow();
  });
});
