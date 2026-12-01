import { describe, expect, it } from "vitest";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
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
    const out = session.showMore({ run: run.id, startIndex: 190, endIndexExclusive: 200 }, ids);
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
    expect(session.showMore({ run: "run-nope", startIndex: 0, endIndexExclusive: 2 }, ids)).toMatchObject({ ok: false, code: "core.show_more.unknown_run" });
    expect(session.showMore({ run: run.id, startIndex: 0, endIndexExclusive: 201 }, ids)).toMatchObject({ ok: false, code: "core.show_more.out_of_range" });
    expect(session.showMore({ run: run.id, startIndex: 5, endIndexExclusive: 5 }, ids)).toMatchObject({ ok: false, code: "core.show_more.out_of_range" });
    expect(session.showMore({ run: run.id }, ids)).toMatchObject({ ok: false, code: "core.show_more.invalid" });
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
    session.showMore({ run: run.id, startIndex: 190, endIndexExclusive: 200 }, ids);
    const next: EnvironmentNode[] = [{ ref: "x", attributes: { kind: "button" } }];
    session.update({ nodes: next, settled: true }, testIds(next));
    expect(session.showMore({ run: run.id, startIndex: 0, endIndexExclusive: 2 }, ids)).toMatchObject({ ok: false, code: "core.show_more.unknown_run" });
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
