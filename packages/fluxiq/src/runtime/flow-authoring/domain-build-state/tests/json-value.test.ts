// A build state value is plain JSON, so what is stored is what is read back,
// and nothing else is refused: not its size, not how deeply it nests (t1124).

import { describe, expect, it } from "vitest";
import { isAutomationStudioDomainBuildStateJson as isJson } from "../json-value.ts";

describe("a build state value", () => {
  it("is refused when it is not plain JSON", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    // A hole would be written back as null; a class instance would lose its prototype.
    // eslint-disable-next-line no-sparse-arrays
    const values: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, cyclic, [1, , 3], new Date(0), [undefined], { a: undefined }, () => 1, 1n, Symbol("s")];
    for (const value of values) expect(isJson(value)).toBe(false);
  });

  it("is kept however large or deeply nested it is, and a value reached twice is no cycle", () => {
    let deep: unknown = "bottom";
    for (let level = 0; level < 5_000; level += 1) deep = level % 2 ? [deep] : { level: deep };
    const shared = { shared: true };
    expect(isJson(deep)).toBe(true);
    expect(isJson({ a: shared, b: [shared, shared] })).toBe(true);
    expect(isJson({ text: "x".repeat(2 * 1024 * 1024), list: Array.from({ length: 10_000 }, (_, index) => index) })).toBe(true);
    expect(isJson(Object.assign(Object.create(null) as object, { a: 1 }))).toBe(true);
    expect(isJson(null)).toBe(true);
  });
});
