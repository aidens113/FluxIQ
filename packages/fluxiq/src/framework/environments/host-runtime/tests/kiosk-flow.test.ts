// Saved Flows on the kiosk through Core's own engine, with the environment's
// host runtime: Core's retries, its re-find from the source step, its For Each
// and its routing by state are real; the client is the fake kiosk.

import { afterEach, describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../../engine/automation/index.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import type { AutomationStudioHostRuntimeBoundary } from "../../../../runtime/automation-host/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { environmentNodeRuntime } from "../../nodes/index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskNode, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { createEnvironmentHostRuntime } from "../index.ts";

type Context = ReturnType<typeof kioskContext>;
const edge = (id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const TITLES = ["Harbour tour", "Night ferry", "Island day pass"];

/** The payment screen with the given tickets, in order, each with a ref of its own. */
function tickets(titles: readonly string[], refOf: (title: string) => string = (title) => `r-${title}`): EnvironmentView {
  const view = paymentScreen();
  view.nodes[4] = { ...view.nodes[4]!, children: titles.map((title, at) => kioskNode(refOf(title), { role: "row", text: title, path: `screen/tickets/${at}` }, ["tap"])) };
  return view;
}

const rowsOf = (context: Context, view: EnvironmentView): JsonValue => (view.nodes[4]!.children ?? []).map((node) => ({ title: String(node.attributes.text), control: environmentNodeIdentityRecord(context.rules, node) })) as unknown as JsonValue;

async function runFlow(context: Context, nodes: AutomationStudioFlowNode[], edges: ReturnType<typeof edge>[], hostRuntime: AutomationStudioHostRuntimeBoundary = createEnvironmentHostRuntime(context)) {
  const native = environmentNodeRuntime(context.environment, context.rules, context.names);
  const flow = { schemaVersion: "0.1" as const, flowId: "flow.kiosk", ownerKind: "routine" as const, ownerId: "flow.kiosk", name: "kiosk", createdAt: 1, updatedAt: 1, metadata: { projectId: "project.kiosk" }, nodes, edges };
  return await runWithAutomationStudioRunOverrides({}, () => runAutomationStudioGraph(flow, {
    inputs: {}, hostRuntime, delay: async () => undefined,
    resolveActionEffect: (node, values) => native.resolveActionEffect(node, values),
    nativeNodeExecutor: async ({ node }) => {
      const outcome = await context.dispatch({ outputId: node.definitionId, parameters: (node.parameterValues ?? {}) as JsonObject });
      if (outcome.status === "succeeded") return { result: { status: "success", route: "success", outputs: node.definitionId === "kiosk.read" ? { rows: outcome.payload.data ?? null } : {} } };
      return { result: { status: "failed", route: "failed", outputs: {}, message: outcome.error ?? "", ...(outcome.failure ? { failure: outcome.failure } : {}) } };
    }
  }));
}

/** Read the tickets, then tap each row's own control. */
const forEachTicket = (context: Context, host?: AutomationStudioHostRuntimeBoundary) => runFlow(context, [
  { id: "start", definitionId: "builtin.control.start" },
  { id: "read", definitionId: "kiosk.read" },
  { id: "each", definitionId: "builtin.control.for-each" },
  { id: "tap", definitionId: "kiosk.tap", parameterValues: { target: { $state: { path: "item.control" } } } },
  { id: "end", definitionId: "builtin.control.end" }
], [edge("1", "start", "success", "read"), edge("2", "read", "success", "each"), edge("3", "read", "rows", "each", "items"), edge("4", "each", "body", "tap"), edge("5", "tap", "success", "each"), edge("6", "each", "done", "end")], host);

const sent = (context: Context) => context.client.commands.map((command) => (command.actionType === "kiosk.read" ? "read" : String(command.target?.ref)));

/** The first tap leaves the screen at `after`; the second read answers `again`, the rows and the screen it found them on. */
function kiosk(after: EnvironmentView, again: { rows: EnvironmentView; view: EnvironmentView }): Context {
  const context = kioskContext();
  const first = tickets(TITLES);
  context.client.sendView(first);
  let reads = 0;
  context.client.answer = (command) => {
    if (command.actionType === "kiosk.read") {
      reads += 1;
      return { status: "succeeded", payload: reads === 1 ? { data: rowsOf(context, first) } : { data: rowsOf(context, again.rows), view: again.view as unknown as JsonObject } };
    }
    return context.client.commands.filter((sentBefore) => sentBefore.actionType === "kiosk.tap").length === 1 ? { status: "succeeded", payload: { view: after as unknown as JsonObject } } : { status: "succeeded" };
  };
  return context;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("a step whose item went stale", () => {
  const without = tickets(["Harbour tour", "Island day pass"]);
  const back = tickets(["Island day pass", "Harbour tour", "Night ferry"], (title) => `new-${title}`);

  it("re-runs the step that found it after the second failed retry, and acts on the same item where it stands now", async () => {
    const context = kiosk(without, { rows: back, view: back });
    const trace = await forEachTicket(context);
    expect(trace.status).toBe("succeeded");
    expect(sent(context)).toEqual(["read", "r-Harbour tour", "read", "new-Night ferry", "new-Island day pass"]);
    const ferry = trace.attempts.filter((attempt) => attempt.nodeId === "tap").slice(1, 5);
    expect(ferry.map((attempt) => attempt.failure?.code ?? attempt.status)).toEqual(["environment.target_not_found", "environment.target_not_found", "environment.target_not_found", "succeeded"]);
    expect(ferry[3]!.reacquire).toMatchObject({ kind: "row", sourceNodeId: "read", outcome: "found" });
  });

  it("would end failed without the environment's re-find, so it is the re-find that carried it", async () => {
    const context = kiosk(without, { rows: back, view: back });
    const { reacquireTarget: _left, ...host } = createEnvironmentHostRuntime(context);
    const trace = await forEachTicket(context, host);
    expect(trace.status).toBe("failed");
    expect(sent(context)).toEqual(["read", "r-Harbour tour"]);
  });

  it("is reported gone when the fresh read does not hold it, and nothing is acted on in its place", async () => {
    const context = kiosk(without, { rows: without, view: without });
    const trace = await forEachTicket(context);
    expect(trace.status).toBe("failed");
    expect(sent(context)).toEqual(["read", "r-Harbour tour", "read"]);
    expect(trace.attempts.at(-1)).toMatchObject({ nodeId: "tap", failure: { code: "executor.target.gone" }, reacquire: { outcome: "gone" } });
  });

  it("is not looked for where its source did not run: another screen's rows would make it look gone", async () => {
    const context = kiosk(receiptScreen(), { rows: without, view: receiptScreen() });
    const trace = await forEachTicket(context);
    expect(trace.status).toBe("failed");
    expect(sent(context), "no second read").toEqual(["read", "r-Harbour tour"]);
    expect(trace.attempts.filter((attempt) => attempt.reacquire).map((attempt) => attempt.reacquire)).toMatchObject([{ outcome: "unavailable", reason: "place_unreachable" }]);
  });
});

describe("a step that cannot run", () => {
  it("is passed over when the screen already shows what it does, and the run goes on from there", async () => {
    const context = kioskContext();
    const host = createEnvironmentHostRuntime(context);
    context.client.sendView(paymentScreen());
    const before = await host.observeRouteState!({ projectId: "project.kiosk", flowId: "flow.kiosk" });
    context.client.sendView(receiptScreen());
    const after = await host.observeRouteState!({ projectId: "project.kiosk", flowId: "flow.kiosk" });
    const saved = (text: string, handle: string) => ({ attributes: { role: "button", text, handle } });
    const trace = await runFlow(context, [
      { id: "start", definitionId: "builtin.control.start" },
      { id: "open", definitionId: "kiosk.tap", parameterValues: { target: saved("Pay", "pay") }, metadata: { routeSignatures: { before: host.signRouteState!(before), after: host.signRouteState!(after), effect: host.signRouteEffect!(before, after) } } },
      { id: "done", definitionId: "kiosk.tap", parameterValues: { target: saved("Done", "done") }, metadata: { routeSignatures: { before: host.signRouteState!(after) } } },
      { id: "end", definitionId: "builtin.control.end" }
    ], [edge("1", "start", "success", "open"), edge("2", "open", "success", "done"), edge("3", "done", "success", "end")], host);
    expect(trace.status).toBe("succeeded");
    expect(sent(context)).toEqual(["r-done"]);
    expect(trace.attempts.find((attempt) => attempt.nodeId === "open")?.stateRouting).toMatchObject({ outcome: "effect_holds", toNodeId: "done" });
  });
});
