// The scope's address scan reads a whole value, wherever an address sits (t1131 finding 16).
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../../core/index.ts";
import { automationStudioAnswerFirstScopeRule } from "../scope-rule.ts";

const rule = automationStudioAnswerFirstScopeRule({ permittedConsequences: [], sites: ["market.example"] });

describe("the scope's address scan", () => {
  it("t1131 finding 16: finds an address however deep it is nested", () => {
    let value: JsonValue = "https://elsewhere.example/deep";
    for (let level = 0; level < 5_000; level += 1) value = level % 2 === 0 ? { next: value } : [value];
    expect(rule.hostsIn(value)).toEqual(["elsewhere.example"]);
  });

  it("t1131 finding 16: finds an address after any number of other strings", () => {
    const value: JsonValue = { rows: Array.from({ length: 200_000 }, (_, at) => `row ${at}`), last: "https://elsewhere.example/late" };
    expect(rule.hostsIn(value)).toEqual(["elsewhere.example"]);
  });

  it("still names each host once", () => {
    expect(rule.hostsIn(["https://a.example/x", { to: "https://a.example/y", via: "https://b.example/" }])).toEqual(expect.arrayContaining(["a.example", "b.example"]));
    expect(rule.hostsIn(["https://a.example/x", "https://a.example/y"])).toEqual(["a.example"]);
  });
});
