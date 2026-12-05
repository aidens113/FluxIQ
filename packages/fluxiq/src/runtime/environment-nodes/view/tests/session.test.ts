import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentViewSession, coreShowMoreParamsSchema, CORE_SHOW_MORE_TOOL_ID } from "../index.ts";
import { TEST_ATTRIBUTES, testIds, testRows } from "./support.ts";

function collapsed() {
  const nodes = [testRows(200)];
  const ids = testIds(nodes);
  const session = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES, tokenAllowance: 1_500 });
  const rendering = session.update({ nodes, settled: true }, ids);
  return { nodes, ids, session, rendering, run: rendering.runs[0]! };
}

describe("EnvironmentViewSession", () => {
  it("names its tool and validates its params", () => {
    expect(CORE_SHOW_MORE_TOOL_ID).toBe("core.show_more");
    expect(coreShowMoreParamsSchema.safeParse({ run: "run-n2", startIndex: 0, endIndexExclusive: 5 }).success).toBe(true);
    expect(coreShowMoreParamsSchema.safeParse({ run: "run-n2", startIndex: -1, endIndexExclusive: 5 }).success).toBe(false);
    expect(coreShowMoreParamsSchema.safeParse({ run: "run-n2", startIndex: 0 }).success).toBe(false);
  });

  it("shows a valid range with ids and then resolves them", () => {
    const { session, ids, run } = collapsed();
    const lastNode = run.nodes[199]!;
    const lastId = ids.get(lastNode)!;
    expect(session.resolve(lastId, () => "current")).toMatchObject({ ok: false, code: "environment.node.not_shown" });
    const out = session.showMore({ run: run.id, startIndex: 190, endIndexExclusive: 200 });
    if (!out.ok) throw new Error(out.message);
    expect(out.range).toEqual({ startIndex: 190, endIndexExclusive: 200 });
    expect(out.total).toBe(200);
    expect(out.text).toContain("Entry number 199");
    expect(out.text).toContain(`[${lastId}] row`);
    const resolved = session.resolve(lastId, () => "current");
    expect(resolved).toMatchObject({ ok: true, node: { id: lastId, ref: "row199" } });
    expect(session.resolve("n999", () => "unknown")).toMatchObject({ ok: false, code: "environment.node.unknown" });
  });

  it("refuses an unknown run and a range outside the run", () => {
    const { session, ids, run } = collapsed();
    expect(session.showMore({ run: "run-nope", startIndex: 0, endIndexExclusive: 2 })).toMatchObject({ ok: false, code: "core.show_more.unknown_run" });
    expect(session.showMore({ run: run.id, startIndex: 0, endIndexExclusive: 201 })).toMatchObject({ ok: false, code: "core.show_more.out_of_range" });
    expect(session.showMore({ run: run.id, startIndex: 5, endIndexExclusive: 5 })).toMatchObject({ ok: false, code: "core.show_more.out_of_range" });
    expect(session.showMore({ run: run.id })).toMatchObject({ ok: false, code: "core.show_more.invalid" });
  });

  it("resolves ids in the current rendering and refuses the rest", () => {
    const { session, rendering, run, ids } = collapsed();
    expect(session.resolve("n1", () => "current")).toMatchObject({ ok: true, node: { id: "n1", ref: "list" } });
    // A node inside the collapsed part is current but was not shown.
    const hidden = ids.get(run.nodes[199]!)!;
    expect(rendering.shown.has(hidden)).toBe(false);
    expect(session.resolve(hidden, () => "current")).toMatchObject({ ok: false, code: "environment.node.not_shown" });
  });

  it("answers gone for a retired id, even one that was shown", () => {
    const { session } = collapsed();
    expect(session.resolve("n1", () => "retired")).toMatchObject({ ok: false, code: "environment.node.gone" });
  });

  it("forgets earlier ranges and runs when the view is updated", () => {
    const { session, ids, run } = collapsed();
    session.showMore({ run: run.id, startIndex: 190, endIndexExclusive: 200 });
    const next: EnvironmentNode[] = [{ ref: "x", attributes: { kind: "button" } }];
    session.update({ nodes: next, settled: true }, testIds(next));
    expect(session.showMore({ run: run.id, startIndex: 0, endIndexExclusive: 2 })).toMatchObject({ ok: false, code: "core.show_more.unknown_run" });
    expect(session.resolve(ids.get(run.nodes[199]!)!, () => "current")).toMatchObject({ ok: false, code: "environment.node.not_shown" });
  });
});

describe("EnvironmentViewSession action check", () => {
  const nodes: EnvironmentNode[] = [
    { ref: "f", attributes: { kind: "field" }, actions: ["type", "tap"] },
    { ref: "t", attributes: { kind: "text" } }
  ];
  const session = () => {
    const s = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES });
    s.update({ nodes, settled: true }, testIds(nodes));
    return s;
  };

  it("accepts an action the node lists, and any call without an action", () => {
    expect(session().resolve("n1", () => "current", "tap")).toMatchObject({ ok: true, node: { id: "n1", actions: ["type", "tap"] } });
    expect(session().resolve("n2", () => "current")).toMatchObject({ ok: true });
  });

  it("refuses an action the node does not list and says what it offers", () => {
    const out = session().resolve("n1", () => "current", "erase");
    expect(out).toMatchObject({ ok: false, code: "environment.action_not_offered" });
    if (!out.ok) expect(out.message).toBe('Node n1 does not offer "erase". It offers: type, tap.');
  });

  it("refuses any action on a node with none", () => {
    const out = session().resolve("n2", () => "current", "tap");
    expect(out).toMatchObject({ ok: false, code: "environment.action_not_offered" });
    if (!out.ok) expect(out.message).toContain("offers no actions");
  });

  it("keeps the gone, unknown and not-shown refusals ahead of the action check", () => {
    expect(session().resolve("n1", () => "retired", "tap")).toMatchObject({ code: "environment.node.gone" });
    expect(session().resolve("n9", () => "unknown", "tap")).toMatchObject({ code: "environment.node.unknown" });
    expect(session().resolve("n9", () => "current", "tap")).toMatchObject({ code: "environment.node.not_shown" });
  });
});

describe("EnvironmentViewSession, a node against what was shown under its id", () => {
  const shownNodes: EnvironmentNode[] = [{ ref: "f", attributes: { kind: "field", label: "Code", value: "12", key: "k-1" }, actions: ["type"], secret: ["value"] }];
  const session = () => {
    const s = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES });
    s.update({ nodes: shownNodes, settled: true }, testIds(shownNodes));
    return s;
  };

  it("reads the same when only its ref, an attribute never shown, or a secret value changed", () => {
    expect(session().readsDifferently("n1", { ref: "f-2", attributes: { kind: "field", label: "Code", value: "99", key: "k-2", bounds: { x: 1, y: 2, width: 3, height: 4 } }, actions: ["type"], secret: ["value"] })).toBe(false);
  });

  it("reads differently when a shown attribute changed, appeared or went, and for an id never shown", () => {
    expect(session().readsDifferently("n1", { ref: "f", attributes: { kind: "field", label: "Pin" }, secret: ["value"] })).toBe(true);
    expect(session().readsDifferently("n1", { ref: "f", attributes: { kind: "field", label: "Code", value: "12" } })).toBe(true);
    expect(session().readsDifferently("n1", { ref: "f", attributes: { kind: "field" } })).toBe(true);
    expect(session().readsDifferently("n9", { ref: "f", attributes: { kind: "field", label: "Code" } })).toBe(true);
  });

  it("lays a range out with the ids its view was rendered with", () => {
    const nodes = [testRows(200)];
    const s = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES, tokenAllowance: 1_500 });
    const run = s.update({ nodes, settled: true }, testIds(nodes)).runs[0]!;
    const out = s.showMore({ run: run.id, startIndex: 0, endIndexExclusive: 1 });
    expect(out).toMatchObject({ ok: true });
  });
});

describe("EnvironmentViewSession, identity the model was never shown", () => {
  // `entry` and `count` are weighted and compared exactly (one declared, one a number); `handle` makes the id and has no weight.
  const attributes: EnvironmentNodeAttributes = { label: { showToModel: true, modelFormat: "quoted" }, entry: { weight: 30, compare: "exact", showToModel: false }, count: { weight: 2, showToModel: false }, handle: { compare: "exact", showToModel: false }, note: { weight: 3, showToModel: false } };
  const node = (ref: string, extra: EnvironmentNodeAttributeMap): EnvironmentNode => ({ ref, attributes: { label: "Remove", ...extra }, actions: ["remove"] });
  const shown = node("r", { entry: "A-1", count: 3, handle: "h-1", note: "first" });
  const session = () => {
    const s = new EnvironmentViewSession({ attributes, identity: { idFrom: ["handle"] } });
    s.update({ nodes: [shown], settled: true }, testIds([shown]));
    return s;
  };

  it("reads differently when a hidden attribute compared exactly holds another value", () => {
    expect(session().readsDifferently("n1", node("r-2", { entry: "B-2", count: 3, handle: "h-1" }))).toBe(true);
    expect(session().readsDifferently("n1", node("r-2", { entry: "A-1", count: 4, handle: "h-1" }))).toBe(true);
  });

  it("reads differently when an idFrom attribute with no weight holds another value", () => {
    expect(session().readsDifferently("n1", node("r-2", { entry: "A-1", count: 3, handle: "h-2" }))).toBe(true);
  });

  it("reads the same when those values agree as compared, are missing on one side, or only a hidden inexact attribute changed", () => {
    expect(session().readsDifferently("n1", node("r-2", { entry: " a-1 ", count: 3, handle: "h-1", note: "second" }))).toBe(false);
    expect(session().readsDifferently("n1", node("r-2", {}))).toBe(false);
  });
});
