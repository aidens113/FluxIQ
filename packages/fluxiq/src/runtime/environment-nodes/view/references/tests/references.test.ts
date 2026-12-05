import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentViewSession, renderEnvironmentView } from "../../index.ts";
import { testIds } from "../../tests/support.ts";

const ATTRIBUTES: EnvironmentNodeAttributes = {
  label: { showToModel: true, modelFormat: "quoted" },
  "covered-by": { showToModel: true, modelFormat: "node" },
  owner: { showToModel: false, modelFormat: "node" },
  key: { weight: 1, showToModel: false }
};
const render = (nodes: EnvironmentNode[]) => renderEnvironmentView({ nodes, settled: true }, testIds(nodes), { attributes: ATTRIBUTES });
const cover: EnvironmentNode = { ref: "ref-cover-marker", attributes: { label: "Notice" }, actions: ["close"] };
const pay = (coveredBy?: string | readonly string[], extra: EnvironmentNode["attributes"] = {}): EnvironmentNode => ({ ref: "ref-pay-marker", attributes: { label: "Pay", ...(coveredBy === undefined ? {} : { "covered-by": coveredBy }), ...extra }, actions: ["press"] });

describe("an attribute that refers to another node", () => {
  it("is written as its name and that node's id, never the ref", () => {
    const out = render([pay("ref-cover-marker"), cover]);
    expect(out.text).toBe('[n1] "Pay" covered-by [n2] · press\n[n2] "Notice" · close');
    expect(out.text).not.toContain("ref-");
  });

  it("names every node of a list, once each, and writes nothing for a ref no node of the view has", () => {
    expect(render([pay(["ref-cover-marker", "ref-gone-marker", "ref-cover-marker", "ref-other"]), cover, { ref: "ref-other", attributes: { label: "Banner" } }]).lines[0]!.text).toBe('[n1] "Pay" covered-by [n2] [n3] · press');
    for (const unknown of ["ref-gone-marker", ["ref-gone-marker"], "", []]) expect(render([pay(unknown), cover]).lines[0]!.text).toBe('[n1] "Pay" · press');
  });

  it("writes nothing for a value that is not a ref, for a ref two nodes share, when it is not shown, or when the node marks it secret", () => {
    const odd = { ref: "a", attributes: { label: "Pay", "covered-by": { x: 1, y: 1, width: 1, height: 1 } } } as EnvironmentNode;
    expect(render([odd, cover]).lines[0]!.text).toBe('[n1] "Pay"');
    expect(render([pay("ref-cover-marker"), cover, { ...cover }]).lines[0]!.text).toBe('[n1] "Pay" · press');
    expect(render([pay(undefined, { owner: "ref-cover-marker" }), cover]).lines[0]!.text).toBe('[n1] "Pay" · press');
    expect(render([{ ...pay("ref-cover-marker"), secret: ["covered-by"] }, cover]).lines[0]!.text).toBe('[n1] "Pay" · press');
  });

  it("earns a node a line when it names one, and folds it when it names none", () => {
    expect(render([{ ref: "w", attributes: { "covered-by": "ref-cover-marker" } }, cover]).text).toBe('[n1] covered-by [n2]\n[n2] "Notice" · close');
    expect(render([{ ref: "w", attributes: { "covered-by": "ref-gone-marker" } }, cover]).text).toBe('[n2] "Notice" · close');
  });

  it("gives environment code no ref of another node, and keeps the ids its line named", () => {
    const shown = render([pay("ref-cover-marker", { owner: "ref-owner-marker", key: "k" }), cover]).shown.get("n1")!;
    expect(shown.attributes).toEqual({ label: "Pay", key: "k" });
    expect(shown.references).toEqual({ "covered-by": ["n2"] });
  });

  it("is laid out in a range of a collapsed run as in the view", () => {
    const nodes: EnvironmentNode[] = [cover, ...Array.from({ length: 80 }, (_, i): EnvironmentNode => ({ ref: `r${i}`, attributes: { label: `Entry number ${i}`, "covered-by": "ref-cover-marker" } }))];
    const session = new EnvironmentViewSession({ attributes: ATTRIBUTES, tokenAllowance: 200 });
    const run = session.update({ nodes, settled: true }, testIds(nodes)).runs[0]!;
    const more = session.showMore({ run: run.id, startIndex: 79, endIndexExclusive: 80 });
    expect(more).toMatchObject({ ok: true });
    if (more.ok) expect(more.text).toContain('[n81] "Entry number 79" covered-by [n1]');
  });
});

describe("a node held against what it read as when shown, by what it says of other nodes", () => {
  const before = [pay("ref-cover-marker"), cover];
  const shownFirst = () => {
    const session = new EnvironmentViewSession({ attributes: ATTRIBUTES });
    session.update({ nodes: before, settled: true }, testIds(before));
    return session;
  };
  const refs = (map: Record<string, string>) => (ref: string) => map[ref];

  it("reads the same when the client gave the other node a new ref and it is still the same node", () => {
    expect(shownFirst().readsDifferently("n1", pay("ref-cover-again"), refs({ "ref-cover-again": "n2" }))).toBe(false);
  });

  it("reads differently when it names another node, names one no more, or names one it did not", () => {
    const session = shownFirst();
    expect(session.readsDifferently("n1", pay("ref-cover-again"), refs({ "ref-cover-again": "n9" }))).toBe(true);
    expect(session.readsDifferently("n1", pay(), refs({}))).toBe(true);
    expect(session.readsDifferently("n1", pay("ref-gone"), refs({}))).toBe(true);
    expect(session.readsDifferently("n2", { ...cover, attributes: { label: "Notice", "covered-by": "ref-pay-marker" } }, refs({ "ref-pay-marker": "n1" }))).toBe(true);
    expect(session.readsDifferently("n2", cover, refs({}))).toBe(false);
  });
});
