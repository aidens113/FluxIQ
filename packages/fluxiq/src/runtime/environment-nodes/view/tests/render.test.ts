import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { renderEnvironmentView } from "../render.ts";
import { TEST_ATTRIBUTES, testIds, testRows } from "./support.ts";

const view = (nodes: EnvironmentNode[], settled = true) => ({ nodes, settled });
const options = { attributes: TEST_ATTRIBUTES };

describe("renderEnvironmentView", () => {
  it("gives every shown node a line with its id, shown attributes in declared order, and its actions", () => {
    const nodes: EnvironmentNode[] = [
      { ref: "r1", attributes: { kind: "form" }, children: [
        { ref: "r2", attributes: { label: "Send", kind: "button" }, actions: ["press"] },
        { ref: "r3", attributes: { value: "", label: "Message", kind: "text field" }, actions: ["type", "tap"] }
      ] }
    ];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), options);
    expect(out.text).toBe(['[n1] form', '  [n2] button "Send" · press', '  [n3] "text field" "Message" value="" · type, tap'].join("\n"));
    for (const id of ["n1", "n2", "n3"]) expect(out.shown.has(id)).toBe(true);
    expect(out.shown.get("n2")).toEqual({ id: "n2", ref: "r2", attributes: { label: "Send", kind: "button" }, actions: ["press"] });
    expect(out.settled).toBe(true);
  });

  it("shows an action alone when a node has no shown attribute", () => {
    const nodes: EnvironmentNode[] = [{ ref: "a", attributes: { key: "k1" }, actions: ["open", "close"] }];
    expect(renderEnvironmentView(view(nodes), testIds(nodes), options).text).toBe("[n1] · open, close");
  });

  it("never renders an attribute with showToModel: false, a secret attribute, an undeclared attribute or a ref", () => {
    const nodes: EnvironmentNode[] = [{
      ref: "ref-marker-1",
      attributes: {
        kind: "text field",
        label: "Code",
        value: "secret-marker-2",
        key: "hidden-marker-3",
        bounds: { x: 1, y: 2, width: 3, height: 4 },
        stray: "undeclared-marker-4"
      },
      secret: ["value"],
      actions: ["type"]
    }];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), options);
    expect(out.text).toBe('[n1] "text field" "Code" · type');
    for (const marker of ["ref-marker-1", "secret-marker-2", "hidden-marker-3", "undeclared-marker-4", "stray", "bounds"]) expect(out.text).not.toContain(marker);
    const shown = out.shown.get("n1")!;
    expect(shown.ref).toBe("ref-marker-1");
    expect(shown.attributes).toEqual({ kind: "text field", label: "Code", key: "hidden-marker-3", bounds: { x: 1, y: 2, width: 3, height: 4 }, stray: "undeclared-marker-4" });
    expect("value" in shown.attributes).toBe(false);
  });

  it("shows declared attributes by default when showToModel is omitted, hides showToModel: false, and never leaks secrets", () => {
    const attributes: EnvironmentNodeAttributes = {
      kind: { modelFormat: "value" },
      label: { modelFormat: "quoted" },
      badge: {},
      secretField: {},
      hiddenInternal: { weight: 10, showToModel: false }
    };
    const nodes: EnvironmentNode[] = [
      {
        ref: "ref-1",
        attributes: { kind: "field", label: "Token", badge: "live", secretField: "secret-should-hide", hiddenInternal: "internal-only", undeclared: "raw-undeclared" },
        secret: ["secretField"]
      },
      {
        ref: "ref-malformed",
        attributes: { kind: "field", label: "MalformedSecret", badge: "should-hide-all" },
        secret: 42 as unknown as string[],
        actions: ["type"]
      }
    ];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), { attributes });
    expect(out.text).toBe('[n1] field "Token" badge="live"\n[n2] · type');
    expect(out.text).not.toContain("secret-should-hide");
    expect(out.text).not.toContain("internal-only");
    expect(out.text).not.toContain("raw-undeclared");
    expect(out.text).not.toContain("should-hide-all");
    expect("secretField" in out.shown.get("n1")!.attributes).toBe(false);
    expect(out.shown.get("n2")!.attributes).toEqual({});
  });

  it("writes each model format, and escapes quoted strings as JSON", () => {
    const attributes: EnvironmentNodeAttributes = {
      a: { showToModel: true },
      b: { showToModel: true, modelFormat: "named" },
      c: { showToModel: true, modelFormat: "value" },
      d: { showToModel: true, modelFormat: "quoted" }
    };
    const text = "Say \"hi\"\nthen go";
    const nodes: EnvironmentNode[] = [{ ref: "r", attributes: { a: text, b: text, c: text, d: text } }];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), { attributes });
    expect(out.text).toBe(`[n1] a="Say \\"hi\\"\\nthen go" b="Say \\"hi\\"\\nthen go" "Say \\"hi\\"\\nthen go" "Say \\"hi\\"\\nthen go"`);
  });

  it("writes numbers, booleans, lists, maps and boxes the same way in every format", () => {
    const attributes: EnvironmentNodeAttributes = {
      count: { showToModel: true },
      on: { showToModel: true, modelFormat: "value" },
      tags: { showToModel: true, modelFormat: "quoted" },
      extra: { showToModel: true },
      box: { showToModel: true, modelFormat: "value" }
    };
    const nodes: EnvironmentNode[] = [{ ref: "r", attributes: { count: 3, on: true, tags: ["x", "y"], extra: { k: "v" }, box: { x: 1, y: 2, width: 3, height: 4 } } }];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), { attributes });
    expect(out.text).toBe('[n1] count=3 true ["x","y"] extra={"k":"v"} {"x":1,"y":2,"width":3,"height":4}');
  });

  it("follows the declared order of the attributes table, not the node's", () => {
    const attributes: EnvironmentNodeAttributes = { second: { showToModel: true }, first: { showToModel: true } };
    const nodes: EnvironmentNode[] = [{ ref: "r", attributes: { first: "1", second: "2" } }];
    expect(renderEnvironmentView(view(nodes), testIds(nodes), { attributes }).text).toBe('[n1] second="2" first="1"');
  });

  it("folds a node with nothing to show into its single child, and adds no line for one with several", () => {
    const single: EnvironmentNode[] = [{ ref: "a", attributes: {}, children: [{ ref: "b", attributes: { key: "k" }, children: [{ ref: "c", attributes: { kind: "button", label: "Go" } }] }] }];
    expect(renderEnvironmentView(view(single), testIds(single), options).text).toBe('[n3] button "Go"');
    const several: EnvironmentNode[] = [{ ref: "a", attributes: { kind: "group" }, children: [{ ref: "b", attributes: {}, children: [
      { ref: "c", attributes: { kind: "button", label: "One" } },
      { ref: "d", attributes: { kind: "link", label: "Two" } }
    ] }] }];
    const out = renderEnvironmentView(view(several), testIds(several), options);
    expect(out.text).toBe(['[n1] group', '  [n3] button "One"', '  [n4] link "Two"'].join("\n"));
    expect(out.shown.has("n2")).toBe(false);
  });

  it("notes an unsettled environment", () => {
    const nodes: EnvironmentNode[] = [{ ref: "a", attributes: { kind: "button" } }];
    const out = renderEnvironmentView(view(nodes, false), testIds(nodes), options);
    expect(out.settled).toBe(false);
    expect(out.text.split("\n")[0]).toContain("still changing");
  });

  it("shows a long run whole while the estimate fits the allowance", () => {
    const nodes = [testRows(30)];
    const out = renderEnvironmentView(view(nodes), testIds(nodes), { ...options, tokenAllowance: 100_000 });
    expect(out.runs).toEqual([]);
    expect(out.text).toContain("Entry number 29");
    expect(out.text).not.toContain("core.show_more");
    expect(out.estimatedTokens).toBeLessThanOrEqual(out.allowanceEstimatedTokens);
  });

  it("collapses a run past the allowance, with explicit counts and every captured node kept", () => {
    const nodes = [testRows(200)];
    const ids = testIds(nodes);
    const full = renderEnvironmentView(view(nodes), ids, { ...options, tokenAllowance: 1_000_000 });
    const allowance = Math.floor(full.estimatedTokens / 4);
    const out = renderEnvironmentView(view(nodes), ids, { ...options, tokenAllowance: allowance });
    expect(out.estimatedTokens).toBeLessThanOrEqual(allowance);
    expect(out.allowanceEstimatedTokens).toBe(allowance);
    const run = out.runs[0]!;
    expect(out.runs).toHaveLength(1);
    expect(run.total).toBe(200);
    expect(run.nodes).toHaveLength(200);
    expect(run.shown.startIndex).toBe(0);
    expect(run.shown.endIndexExclusive).toBeGreaterThan(0);
    expect(run.shown.endIndexExclusive).toBeLessThan(200);
    expect(run.parentId).toBe("n1");
    expect(out.text).toContain(`[${run.id}] ${run.shown.endIndexExclusive} of 200 similar entries shown`);
    expect(out.text).toContain("core.show_more");
    expect(out.text).not.toContain("Entry number 199");
    expect(out.text).toContain("Entry number 0");
  });

  it("collapses the longest run first", () => {
    const nodes = [testRows(10), testRows(300)];
    const ids = testIds(nodes);
    const full = renderEnvironmentView(view(nodes), ids, { ...options, tokenAllowance: 1_000_000 });
    const out = renderEnvironmentView(view(nodes), ids, { ...options, tokenAllowance: Math.floor(full.estimatedTokens * 0.8) });
    expect(out.runs.map((r) => r.total)).toEqual([300]);
  });

  it("rejects an allowance that is not a positive integer", () => {
    const nodes: EnvironmentNode[] = [{ ref: "a", attributes: { kind: "button" } }];
    expect(() => renderEnvironmentView(view(nodes), testIds(nodes), { ...options, tokenAllowance: 0 })).toThrow();
  });

  it("refuses a shown node that has no id", () => {
    const nodes: EnvironmentNode[] = [{ ref: "a", attributes: { kind: "button" } }];
    expect(() => renderEnvironmentView(view(nodes), new Map(), options)).toThrow(/no id/);
  });
});
