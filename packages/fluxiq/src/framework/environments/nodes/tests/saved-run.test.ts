// A saved Flow on an environment, run with no model by Core's own engine, native
// node runtime and dispatchers: a read whose rows a For Each walks, and each
// step held to the consequences it was saved with.

import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../../engine/automation/index.ts";
import { IoRegistry } from "../../../../io/index.ts";
import { RuntimeService } from "../../../../runtime/index.ts";
import { validateAutomationStudioNodeDefinition } from "../../../../components/automation/index.ts";
import { createIoPolicyEffectDispatcher, createRuntimePolicyEffectDispatcher } from "../../../automation-service/index.ts";
import { environmentRuntimeAdapter } from "../../adapter/index.ts";
import { environmentDomainIo } from "../../domain/index.ts";
import { environmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { ticketKiosk, ticketKioskContext, ticketNode, ticketScreen } from "../../targets/tests/ticket-kiosk.ts";
import { environmentNodeDefinition, environmentNodeRuntime } from "../index.ts";

const edge = (id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });

type Step = { target: JsonValue; declared?: JsonValue };

/** The kiosk as a saved Flow meets it: its native nodes, and the dispatcher its effects go through, over Core's IO registry or its runtime commands. */
function kiosk(through: "io" | "runtime") {
  const context = ticketKioskContext();
  const nodes = environmentNodeRuntime(ticketKiosk, context.rules, context.names);
  const io = new IoRegistry();
  io.register(environmentDomainIo({ environment: ticketKiosk, rules: context.rules, names: context.names, store: context.store, dispatch: context.dispatch }));
  const service = new RuntimeService();
  service.registerAdapter(environmentRuntimeAdapter(ticketKiosk, context.names, context.dispatch));
  const effectDispatcher = through === "io" ? createIoPolicyEffectDispatcher(io, "kiosk") : createRuntimePolicyEffectDispatcher(io, "kiosk", service);
  const run = async (steps: { definitionId: string; parameterValues?: JsonObject; metadata?: JsonObject; id: string }[], edges: ReturnType<typeof edge>[]) =>
    await runAutomationStudioGraph(
      { flowId: "flow.saved", ownerId: "flow.saved", nodes: [{ id: "start", definitionId: "builtin.control.start" }, ...steps, { id: "end", definitionId: "builtin.control.end" }], edges },
      { inputs: {}, effectDispatcher, nativeNodeExecutor: async ({ node, inputs, signal, hostContext }) => await nodes.execute(node, inputs, signal, hostContext) }
    );
  const metadata = (step: Step): { metadata?: JsonObject } => (step.declared === undefined ? {} : { metadata: { declaredConsequences: step.declared } });
  return {
    context,
    tap: async (step: Step) => await run([{ id: "act", definitionId: "kiosk.tap", parameterValues: { target: step.target }, ...metadata(step) }], [edge("1", "start", "success", "act"), edge("2", "act", "success", "end")]),
    tapEach: async (step: Step) => await run(
      [{ id: "read", definitionId: "kiosk.read" }, { id: "each", definitionId: "builtin.control.for-each" }, { id: "act", definitionId: "kiosk.tap", parameterValues: { target: step.target }, ...metadata(step) }],
      [edge("1", "start", "success", "read"), edge("2", "read", "success", "each"), edge("3", "read", "rows", "each", "items"), edge("4", "each", "body", "act"), edge("5", "act", "success", "each"), edge("6", "each", "done", "end")]
    ),
    tapped: () => context.client.commands.filter((command) => command.actionType === "kiosk.tap").map((command) => command.target?.ref)
  };
}

function answering(context: ReturnType<typeof ticketKioskContext>, titles: readonly string[]): void {
  context.client.sendView(ticketScreen(titles));
  context.client.answer = (command) => (command.actionType === "kiosk.read" ? { status: "succeeded", payload: { data: titles.map((title, at) => ticketNode(title, at)) as unknown as JsonValue } } : { status: "succeeded" });
}

describe("an environment's read as a node", () => {
  it("hands its rows on at a port a repeat walks, and no other action has one", () => {
    const { names } = ticketKioskContext();
    const read = environmentNodeDefinition(names, "read", ticketKiosk.actions.read!);
    expect(read.outputs.find((port) => port.valueType === "array")).toEqual({ id: "rows", label: "Rows", valueType: "array", role: "data", resultPath: "data" });
    expect(validateAutomationStudioNodeDefinition(read)).toEqual({ ok: true, issues: [] });
    expect(environmentNodeDefinition(names, "tap", ticketKiosk.actions.tap!).outputs.map((port) => port.id)).toEqual(["success", "failed"]);
  });
});

describe.each(["io", "runtime"] as const)("a saved Flow's step, dispatched over %s", (through) => {
  it("acts on each row a read of the environment handed on", async () => {
    const { context, tapEach, tapped } = kiosk(through);
    answering(context, ["Ferry", "Night boat"]);
    expect((await tapEach({ target: { $state: { path: "item.node" } } })).status).toBe("succeeded");
    expect(tapped()).toEqual(["r-Ferry", "r-Night boat"]);
  });

  it("acts on a row for a class the person permitted the step, and stops before one it was not", async () => {
    const permitted = kiosk(through);
    answering(permitted.context, ["Ferry", "Send receipt"]);
    expect((await permitted.tapEach({ target: { $state: { path: "item.node" } }, declared: ["send_or_publish"] })).status).toBe("succeeded");
    expect(permitted.tapped()).toEqual(["r-Ferry", "r-Send receipt"]);
    for (const declared of [undefined, [], ["move_money"], "send_or_publish"]) {
      const refused = kiosk(through);
      answering(refused.context, ["Ferry", "Send receipt"]);
      const trace = await refused.tapEach({ target: { $state: { path: "item.node" } }, ...(declared === undefined ? {} : { declared }) });
      expect(trace.attempts.filter((attempt) => attempt.nodeId === "act").at(-1)).toMatchObject({ failure: { code: "environment.permission_not_recorded", effect: "unacted" } });
      expect(refused.tapped()).toEqual(["r-Ferry"]);
    }
    // A class Core does not know is refused before anything is sent, on any row.
    const unknown = kiosk(through);
    answering(unknown.context, ["Ferry", "Send receipt"]);
    const trace = await unknown.tapEach({ target: { $state: { path: "item.node" } }, declared: ["unheard_of"] });
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "act").at(-1)).toMatchObject({ failure: { code: "environment.consequences_unreadable", effect: "unacted" } });
    expect(unknown.tapped()).toEqual([]);
  });

  it("holds a step with a target of its own to what it declared, and judges one that declared nothing by the target it was saved on", async () => {
    const { rules } = ticketKioskContext();
    const send = environmentNodeIdentityRecord(rules, ticketNode("Send receipt", 0)) as unknown as JsonObject;
    for (const [declared, sent] of [[["send_or_publish"], true], [undefined, true], [[], false]] as const) {
      const saved = kiosk(through);
      answering(saved.context, ["Send receipt"]);
      const trace = await saved.tap({ target: send, ...(declared === undefined ? {} : { declared: [...declared] }) });
      expect([declared, trace.status]).toEqual([declared, sent ? "succeeded" : "failed"]);
      expect(saved.tapped()).toEqual(sent ? ["r-Send receipt"] : []);
    }
  });
});
