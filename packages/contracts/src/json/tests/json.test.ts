import { describe, expect, it } from "vitest";
import { deepFold, isStackExhausted, jsonCopy, jsonText } from "../index.ts";

/** Arrays and objects by turns, `levels` deep, around `inner`. */
function nested(levels: number, inner: unknown): unknown {
  let value = inner;
  for (let level = 0; level < levels; level += 1) value = level % 2 === 0 ? [value] : { at: value };
  return value;
}

describe.each([1_000, 10_000, 100_000])("a value %i levels deep", (levels) => {
  it("is written as JSON.stringify would write it", () => {
    const text = jsonText(nested(levels, { said: "\"é\"", at: [1, null, true], gone: undefined }));
    expect(text.length).toBe(levels / 2 * 2 + levels / 2 * "{\"at\":}".length + "{\"said\":\"\\\"é\\\"\",\"at\":[1,null,true]}".length);
    expect(text).toContain("{\"said\":\"\\\"é\\\"\",\"at\":[1,null,true]}");
  });

  it("is copied whole, sharing nothing", () => {
    const value = nested(levels, { said: "inner" });
    const copy = jsonCopy(value);
    expect(jsonText(copy) === jsonText(value)).toBe(true);
    let [from, to]: unknown[] = [value, copy];
    while (typeof from === "object" && from !== null) {
      if (from === to) throw new Error("shared");
      [from, to] = [Object.values(from)[0], Object.values(to as object)[0]];
    }
  });

  it("is folded from its innermost out, each value asked in order", () => {
    const depth = deepFold<unknown, number>(nested(levels, "inner"), (value) => typeof value !== "object" || value === null ? { result: 0 } : { inner: Object.values(value), close: (below) => 1 + Math.max(0, ...below) });
    expect(depth).toBe(levels);
  });
});

it("a fold asks each value before those inside it, in order, and closes each once all of them have a result", () => {
  const asked: string[] = [];
  type Tree = { name: string; inner: Tree[] };
  const leaf = (name: string): Tree => ({ name, inner: [] });
  const said = deepFold<Tree, string>({ name: "a", inner: [{ name: "b", inner: [leaf("c"), leaf("d")] }, leaf("e")] }, (tree) => {
    asked.push(tree.name);
    return tree.inner.length === 0 ? { result: tree.name } : { inner: tree.inner, close: (results) => `${tree.name}(${results.join(" ")})` };
  });
  expect(said).toBe("a(b(c d) e)");
  expect(asked).toEqual(["a", "b", "c", "d", "e"]);
  expect(deepFold<Tree, number>(leaf("a"), () => ({ inner: [], close: (results) => results.length }))).toBe(0);
});

it("what is no JSON is written, copied and refused as the platform does", () => {
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  expect(() => jsonText(loop)).toThrow(TypeError);
  expect(jsonText({ at: new Date(0), gone: undefined, no: Number.NaN })).toBe("{\"at\":\"1970-01-01T00:00:00.000Z\",\"no\":null}");
  const odd = { at: new Date(0), gone: undefined, many: new Map([["a", 1]]) };
  expect(jsonCopy(odd)).toEqual(odd);
  expect(jsonCopy(loop).self).not.toBe(loop);
  expect(() => jsonCopy({ call: () => 1 })).toThrow();
});

it("knows a stack run out from every other failure", () => {
  const down = (): number => 1 + down();
  let thrown: unknown;
  try {
    down();
  } catch (error) {
    thrown = error;
  }
  expect(isStackExhausted(thrown)).toBe(true);
  expect(isStackExhausted(Object.assign(new Error("too much recursion"), { name: "InternalError" }))).toBe(true);
  for (const other of [new RangeError("Invalid string length"), new RangeError("Invalid array length"), new Error("Maximum call stack size exceeded"), "Maximum call stack size exceeded", undefined]) expect(isStackExhausted(other)).toBe(false);
});
