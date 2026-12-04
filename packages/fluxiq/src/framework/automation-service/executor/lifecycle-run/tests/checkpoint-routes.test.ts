// Routes to checkpoints (state-aware recovery plan, C2, C5; unit D2): a route
// never repeats a confirmation -- since t411 a route back past one is taken and
// the confirmation is skipped as already done -- one the checkpoint's facts
// refuse is refused before any route is charged or any row says it worked, and
// a route to a calling frame's checkpoint unwinds the child and continues there.

import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { checkpoint, factHost, failingFirst, framedRun, lasting, recoveryRows, withRows } from "./recovery-paths-fixtures.ts";
import { AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT } from "../../../../../engine/automation/index.ts";
import { closer, fact, landedCounts, line, page, pageOptions, press } from "../../../../../engine/automation/lifecycle-run/tests/wiring-fixtures.ts";

const stop = { onFailure: "stop" };

/** start -> s1 (cp.start) -> confirm (lasting) -> cp (cp.after-confirm) -> s3 -> done, with s3's On Fail handler routing to `target`. */
function confirmFlow(target: string, cpWhen: string[] = []) {
  const s3 = press("s3", "s3", stop);
  const route = closer("h.back", { event: "fail", scope: { kind: "nodes", nodeIds: ["s3"] }, when: [fact("cleared")] }, { disposition: "route", checkpointId: target }, "Go back");
  return line("graph.main", [checkpoint("s1", "cp.start"), lasting("confirm"), checkpoint("cp", "cp.after-confirm", cpWhen.map(fact)), s3], [route]);
}

describe("routes to a checkpoint", () => {
  it("does not repeat a confirmation: the route goes back only as far as the checkpoint after it", async () => {
    const current = page();
    const options = pageOptions(current);
    failingFirst(options, "s3", 1);
    const { trace, invocation } = await framedRun(confirmFlow("cp.after-confirm"), options);

    expect(trace.status).toBe("succeeded");
    expect(current.landed).toEqual(["s1", "confirm", "cp", "dismiss", "cp", "s3"]);
    expect(landedCounts(current).confirm).toBe(1);
    expect(invocation.run.lifecycle.ledger.routesForRun).toBe(1);
    expect(trace.incidents?.map((incident) => [incident.origin.nodeId, incident.ending, incident.routes])).toEqual([["s3", "planned_fail", [{ checkpointId: "cp.after-confirm", handlerId: "graph.main/h.back" }]]]);
  });

  // t411 changed this case: it was refused before any route (`routesForRun` 0, one `unhandled` row). The guard no longer
  // refuses a route back past a completed act; the completed-act ledger skips the confirm as already done instead.
  // t1131: no count of routes ends it. Routes back to one checkpoint with nothing done in between are held to the state-route
  // guard's tolerance (user, 2026-10-02: "if it keeps looping back to the same step and not progressing ENOUGH TIMES, it should
  // count as failed"): the first route and three returns are taken, and the fourth return fails the step for repair.
  it("goes back across the completed confirm act without repeating it, allows three returns with nothing done since and refuses the fourth, and refuses one whose checkpoint does not hold before charging or saying it worked", async () => {
    const across = page({ failing: { s3: { retryable: false } } });
    const { result, rows } = await withRows(() => framedRun(confirmFlow("cp.start"), pageOptions(across)));
    const taken = AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT + 1;
    const times = <T>(value: T): T[] => Array.from({ length: taken }, () => value);
    expect(taken).toBe(4);
    expect(result.trace.status).toBe("failed");
    expect(landedCounts(across).confirm).toBe(1);
    expect(across.landed).toEqual(["s1", "confirm", "cp", "dismiss", ...times(["s1", "cp", "dismiss"]).flat()]);
    expect(result.trace.attempts.filter((attempt) => attempt.nodeId === "confirm").map((attempt) => attempt.skipped?.reason ?? attempt.status)).toEqual(["succeeded", ...times("already_done")]);
    expect(result.invocation.run.lifecycle.ledger.routesForRun).toBe(taken);
    const route = { kind: "route", checkpointId: "cp.start" };
    const refused = { kind: "unhandled", reason: "route_refused", guard: "unreachable" };
    expect(result.trace.handlerExecutions?.map((record) => [record.outcome, record.disposition])).toEqual([...times(["succeeded", route]), ["succeeded", refused]]);
    // The handler's last run was not taken: the run had done nothing across three returns, which its record keeps.
    expect(result.trace.attempts.filter((attempt) => attempt.nodeId === "s3").map((attempt) => attempt.lifecycle?.disposition)).toEqual([...times(route), refused]);
    expect(recoveryRows(rows)).toEqual([...times(["handler", "succeeded", "cp.start"]), ["handler", "failed", undefined]]);
    expect(result.trace.attempts.filter((attempt) => attempt.nodeId === "s3").at(-1)?.failureClass).toBe("true_failure");

    // The checkpoint after the confirmation, but its facts do not hold.
    const unheld = page({ failing: { s3: { retryable: false } } });
    const held = await withRows(() => framedRun(confirmFlow("cp.after-confirm", ["at-checkout"]), pageOptions(unheld, { hostRuntime: factHost(unheld, () => "false") })));
    expect(held.result.trace.status).toBe("failed");
    expect(unheld.landed).toEqual(["s1", "confirm", "cp", "dismiss"]);
    expect(held.result.invocation.run.lifecycle.ledger.routesForRun).toBe(0);
    expect(recoveryRows(held.rows)).toEqual([["handler", "failed", undefined]]);
  });

  it("unwinds the child and continues at the calling frame's checkpoint, charging the route once", async () => {
    const current = page();
    const child = line("graph.child", [press("c1"), press("c2", "c2", stop)], [closer("h.out", { event: "fail", scope: { kind: "subflow" }, when: [fact("cleared")] }, { disposition: "route", checkpointId: "cp.p1" })]);
    const call: AutomationStudioFlowNode = { id: "call", definitionId: "builtin.control.call-subflow", parameterValues: { subflowId: "child" }, metadata: stop };
    const parent = line("graph.main", [checkpoint("p1", "cp.p1"), call, press("p3")]);
    const options = pageOptions(current, { subflowGraphs: { load: async (subflowId) => (subflowId === "child" ? { subflowId: "child", graph: child, graphRevision: 1 } : undefined) } });
    failingFirst(options, "c2", 1);
    const { trace, invocation } = await framedRun(parent, options);

    expect(trace.status).toBe("succeeded");
    expect(current.landed).toEqual(["p1", "c1", "dismiss", "p1", "c1", "c2", "p3"]);
    const calls = trace.attempts.filter((attempt) => attempt.nodeId === "call");
    const marker = { checkpointId: "cp.p1", invocationId: invocation.frame.invocationId, graphFlowId: "graph.main", nodeId: "p1" };
    expect(calls.map((attempt) => attempt.status)).toEqual(["failed", "succeeded"]);
    expect(calls[0]).toMatchObject({ checkpointRoute: marker, childTrace: { checkpointRoute: marker } });
    expect(calls[0]?.failureClass).toBeUndefined();
    expect(invocation.run.lifecycle.ledger.routesForRun).toBe(1);
    expect(trace.incidents?.map((incident) => [incident.origin.nodeId, incident.ending])).toEqual([["c2", "planned_fail"]]);
    expect(trace.checkpointRoute).toBeUndefined();
  });

  // t411 changed this case: the route back past the parent's completed `buy` was refused (`routesForRun` 0). It is now taken,
  // and `buy` is skipped as already done each time the parent passes it again.
  it("judges the path in the calling frame before anything unwinds, goes back past its completed act without repeating it, and a refusal of a handler already tried says nothing in the chat", async () => {
    const current = page({ failing: { c1: { retryable: false } } });
    const child = line("graph.child", [press("c1", "c1", stop)]);
    const recovery = line("graph.recovery", [], [closer("h.any", { event: "fail", scope: { kind: "automation" }, when: [fact("cleared")] }, { disposition: "route", checkpointId: "cp.p1" })]);
    const call: AutomationStudioFlowNode = { id: "call", definitionId: "builtin.control.call-subflow", parameterValues: { subflowId: "child" }, metadata: stop };
    const parent = line("graph.main", [checkpoint("p1", "cp.p1"), lasting("buy"), call, press("p3")]);
    const subflowGraphs = {
      load: async (subflowId: string) => (subflowId === "child" ? { subflowId: "child", graph: child, graphRevision: 1 } : undefined),
      recovery: async () => ({ subflowId: "recovery", graph: recovery, graphRevision: 1 })
    };
    const { result, rows } = await withRows(() => framedRun(parent, pageOptions(current, { subflowGraphs })));

    expect(result.trace.status).toBe("failed");
    expect(landedCounts(current).buy).toBe(1);
    // t1131: as in the same frame, the first route and three returns with nothing done in the calling frame are taken, and the fourth is refused.
    const taken = AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT + 1;
    const times = <T>(value: T): T[] => Array.from({ length: taken }, () => value);
    expect(current.landed).toEqual(["p1", "buy", "dismiss", ...times(["p1", "dismiss"]).flat()]);
    expect(result.trace.attempts.filter((attempt) => attempt.nodeId === "buy").map((attempt) => attempt.skipped?.reason ?? attempt.status)).toEqual(["succeeded", ...times("already_done")]);
    expect(result.invocation.run.lifecycle.ledger.routesForRun).toBe(taken);
    // The parent's refusal is kept on the trace, and only the runs that happened are said in the chat.
    expect(result.trace.handlerExecutions?.map((record) => [record.nodeId, record.outcome])).toEqual([...times(["c1", "succeeded"]), ["c1", "succeeded"], ["call", "refused"]]);
    expect(recoveryRows(rows)).toEqual([...times(["handler", "succeeded", "cp.p1"]), ["handler", "failed", undefined]]);
    expect(result.trace.incidents?.map((incident) => incident.ending)).toEqual([...times("planned_fail"), "true_failure"]);
  });
});
