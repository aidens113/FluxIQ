import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "../../view.ts";
import { environmentSecretValues, environmentViewWithoutSecrets, withoutEnvironmentSecretValues } from "../index.ts";

const view: EnvironmentView = {
  settled: true,
  context: { screen: "checkout" },
  nodes: [
    { ref: "r-amount", attributes: { role: "field", text: "Amount", value: "12.50" }, actions: ["type"] },
    {
      ref: "r-group",
      attributes: { role: "group" },
      children: [{ ref: "r-code", attributes: { role: "field", text: "Code", value: "4821", hint: "4 digits" }, secret: ["value", "hint"], actions: ["type"] }]
    }
  ]
};

describe("environmentViewWithoutSecrets", () => {
  it("drops every value a node marks secret, at any depth, and keeps the names", () => {
    const screened = environmentViewWithoutSecrets(view);
    expect(screened.nodes[1]!.children![0]).toEqual({ ref: "r-code", attributes: { role: "field", text: "Code" }, secret: ["value", "hint"], actions: ["type"] });
    expect(JSON.stringify(screened)).not.toContain("4821");
    expect(screened.nodes[0]).toBe(view.nodes[0]);
    expect(screened.context).toEqual({ screen: "checkout" });
  });

  it("never changes the view it was given", () => {
    const before = JSON.stringify(view);
    environmentViewWithoutSecrets(view);
    expect(JSON.stringify(view)).toBe(before);
  });

  it("hands back the same view when nothing in it is secret, or a secret name carries no value", () => {
    const clean: EnvironmentView = { settled: true, nodes: [{ ref: "a", attributes: { text: "Start" } }, { ref: "b", attributes: { text: "Code" }, secret: ["value"] }] };
    expect(environmentViewWithoutSecrets(clean)).toBe(clean);
  });
});

describe("withoutEnvironmentSecretValues", () => {
  it("screens nodes wherever they sit in a payload, and leaves everything else as it was", () => {
    const payload = {
      state: { view },
      recorded: [{ node: { attributes: { text: "Code", value: "7730" }, secret: ["value"] } }],
      other: { attributes: { value: "kept" }, note: "no secret list, not a node" },
      count: 3
    };
    const screened = withoutEnvironmentSecretValues(payload);
    expect(JSON.stringify(screened)).not.toMatch(/4821|7730/u);
    expect(screened.recorded[0]!.node).toEqual({ attributes: { text: "Code" }, secret: ["value"] });
    expect(screened.other).toBe(payload.other);
    expect(screened.count).toBe(3);
  });

  it("hands back the same value when there is nothing to drop", () => {
    const payload = { state: { nodes: [{ ref: "a", attributes: { text: "Start" } }] }, list: [1, "two", null] };
    expect(withoutEnvironmentSecretValues(payload)).toBe(payload);
    expect(withoutEnvironmentSecretValues("plain")).toBe("plain");
    expect(withoutEnvironmentSecretValues(null)).toBeNull();
  });

  it("drops a secret value nested however deep", () => {
    type Nested = { attributes: Record<string, string>; secret?: string[]; children?: Nested[] };
    let payload: Nested = { attributes: { value: "8150", text: "Code" }, secret: ["value"] };
    for (let level = 1; level < 10_000; level += 1) payload = { attributes: {}, children: [payload] };
    let at: Nested = withoutEnvironmentSecretValues(payload);
    while (at.children !== undefined) at = at.children[0]!;
    expect(at).toEqual({ attributes: { text: "Code" }, secret: ["value"] });
  });

  it("leaves an object that holds itself as it was where it loops", () => {
    const looping: { node: object; self?: object } = { node: { attributes: { value: "7713" }, secret: ["value"] } };
    looping.self = looping;
    const screened = withoutEnvironmentSecretValues(looping);
    expect(screened.node).toEqual({ attributes: {}, secret: ["value"] });
    expect(screened.self).toBe(looping);
  });

  it("screens a node a payload holds in two places in both", () => {
    const node = { ref: "r", attributes: { value: "6062" }, secret: ["value"] };
    const screened = withoutEnvironmentSecretValues({ first: node, again: [node] });
    expect(JSON.stringify(screened)).not.toContain("6062");
    expect(screened.again[0]).toBe(screened.first);
  });

  it("fails toward hiding when a node's secret is not a list", () => {
    const named = withoutEnvironmentSecretValues({ attributes: { value: "3141", text: "Code" }, secret: "value" });
    expect(named.attributes).toEqual({ text: "Code" });
    for (const secret of [7, true, null, { value: true }]) {
      const screened = withoutEnvironmentSecretValues({ attributes: { value: "2718", text: "Code" }, secret });
      expect(screened.attributes, JSON.stringify(secret)).toEqual({});
      expect(JSON.stringify(screened)).not.toContain("2718");
    }
    const absent = { attributes: { value: "kept" }, secret: undefined };
    expect(withoutEnvironmentSecretValues(absent)).toBe(absent);
  });

  it("keeps a key named like an object's prototype as plain data", () => {
    const payload = JSON.parse('{"__proto__":{"polluted":true},"node":{"attributes":{"value":"5150"},"secret":["value"]}}') as Record<string, unknown>;
    const screened = withoutEnvironmentSecretValues(payload) as Record<string, unknown>;
    expect(Object.getPrototypeOf(screened)).toBe(Object.prototype);
    expect(Object.hasOwn(screened, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(JSON.stringify(screened)).not.toContain("5150");
  });
});

describe("environmentSecretValues", () => {
  it("finds exactly what the drop takes, at any depth and however `secret` is written", () => {
    expect(environmentSecretValues(view)).toEqual(["4821", "4 digits"]);
    expect(environmentSecretValues({ node: { attributes: { value: "3141", text: "Code" }, secret: "value" } })).toEqual(["3141"]);
    expect(environmentSecretValues({ attributes: { value: "2718", text: "Code" }, secret: 7 })).toEqual(["2718", "Code"]);
    expect(environmentSecretValues({ attributes: { value: "kept" }, secret: undefined })).toEqual([]);
    expect(environmentSecretValues(environmentViewWithoutSecrets(view))).toEqual([]);
  });
});
