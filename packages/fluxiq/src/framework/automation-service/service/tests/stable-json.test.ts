import { describe, expect, it } from "vitest";
import { stableJson } from "../stable-json.ts";

describe("historical stable JSON formatting without recursive depth loss", () => {
  it("preserves locale ordering, undefined, sparse arrays and own prototype-named fields", () => {
    const old = (value: unknown): string => Array.isArray(value) ? `[${value.map(old).join(",")}]` : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${old(item)}`).join(",")}}` : JSON.stringify(value) ?? "null";
    const sparse: unknown[] = new Array(3);
    sparse[1] = undefined;
    const input = Object.assign(JSON.parse('{"__proto__":{"own":true},"constructor":"own"}'), { z: undefined, A: "upper", a: "lower", _: sparse, absent: [undefined, null], date: new Date(0) });
    expect(stableJson(input)).toBe(old(input));
    expect(stableJson(input)).toContain('"__proto__":{"own":true}');
  });
  it("keeps large and deep values whole", () => {
    let value: unknown = "complete".repeat(12000);
    for (let depth = 0; depth < 12000; depth += 1) value = { nested: value };
    const encoded = stableJson(value);
    expect(encoded.startsWith('{"nested":')).toBe(true);
    expect(encoded).toContain("complete".repeat(12000));
    expect(encoded.endsWith("}".repeat(12000))).toBe(true);
  });
});
