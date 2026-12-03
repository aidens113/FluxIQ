// A saved Flow's For Each over the rows of a read: each pass acts on its own
// row's node, found again in the view as it stands, and never on what nobody
// was asked about.

import { describe, expect, it } from "vitest";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../../engine/automation/index.ts";
import { environmentModelLens, environmentModelProjection, EnvironmentSeenValues } from "../../evidence/model-text/index.ts";
import { environmentRowNode } from "../../targets/index.ts";
import { ticketKiosk, ticketKioskContext, ticketNode, ticketScreen } from "../../targets/tests/ticket-kiosk.ts";

type Context = ReturnType<typeof ticketKioskContext>;
const row = (context: Context, title: string) => environmentRowNode(context.rules, ticketNode(title, 0)) as unknown as JsonObject;
const edge = (id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId });

/** A refusal as it is, told once: the engine would otherwise wait and ask again, which is not what is tested here. */
function onceOnly(given: AutomationStudioFailureRecord): AutomationStudioFailureRecord {
  if (!given.retryable) return given;
  const { certainNoEffect: _certain, ...failure } = given;
  return { ...failure, retryable: false };
}

/** Read the tickets, then for each row tap `target` of it: Core's engine, For Each and binding resolver over the environment's dispatcher. */
async function forEachRow(context: Context, target: JsonValue, action = "kiosk.tap") {
  const flow = {
    schemaVersion: "0.1" as const, flowId: "flow.rows", ownerKind: "routine" as const, ownerId: "flow.rows", name: "rows", createdAt: 1, updatedAt: 1,
    nodes: [
      { id: "start", definitionId: "builtin.control.start" },
      { id: "read", definitionId: "kiosk.read" },
      { id: "each", definitionId: "builtin.control.for-each" },
      { id: "act", definitionId: action, parameterValues: { target } },
      { id: "end", definitionId: "builtin.control.end" }
    ],
    edges: [edge("1", "start", "success", "read"), edge("2", "read", "success", "each"), edge("3", "read", "rows", "each", "items"), edge("4", "each", "body", "act"), edge("5", "act", "success", "each"), edge("6", "each", "done", "end")]
  };
  return await runAutomationStudioGraph(flow, {
    inputs: {},
    nativeNodeExecutor: async ({ node }) => {
      const outcome = await context.dispatch({ outputId: node.definitionId, parameters: (node.parameterValues ?? {}) as JsonObject });
      if (outcome.status !== "succeeded") return { result: { status: "failed", route: "failed", outputs: {}, message: outcome.error ?? "", failure: onceOnly(outcome.failure!) } };
      return { result: { status: "success", route: "success", outputs: node.id === "read" ? { rows: outcome.payload.data ?? null } : {} } };
    }
  });
}

/** The client answers a read with its rows as nodes, in the given column shape, and any act by leaving the screen as `after` gives it. */
function answering(context: Context, titles: readonly string[], cells: (node: EnvironmentNode) => JsonValue, after?: (act: number) => void): void {
  let acts = 0;
  context.client.answer = (command) => {
    if (command.actionType === "kiosk.read") return { status: "succeeded", payload: { data: titles.map((title, at) => cells(ticketNode(title, at))) } };
    acts += 1;
    after?.(acts);
    return { status: "succeeded" };
  };
}
const acted = (context: Context) => context.client.commands.filter((command) => command.actionType !== "kiosk.read").map((command) => command.target?.ref);

describe("a For Each over the rows of a read", () => {
  it("acts on each row's own node, though every act moves the others and gives them new refs", async () => {
    const context = ticketKioskContext();
    const titles = ["Ferry", "Night boat", "Island pass"];
    context.client.sendView(ticketScreen(titles));
    answering(context, titles, (node) => node as unknown as JsonValue, (act) => context.client.sendView(ticketScreen([...titles].reverse(), (title) => `${act}-${title}`)));
    const trace = await forEachRow(context, { $state: { path: "item.node" } });
    expect(trace.status).toBe("succeeded");
    expect(acted(context)).toEqual(["r-Ferry", "1-Night boat", "2-Island pass"]);
  });

  it("acts on the node a row's own column names", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Ferry", "Night boat"]));
    answering(context, ["Ferry", "Night boat"], (node) => ({ title: node.attributes.text as string, control: { attributes: node.attributes } as unknown as JsonObject }));
    expect((await forEachRow(context, { $state: { path: "item.control" } })).status).toBe("succeeded");
    expect(acted(context)).toEqual(["r-Ferry", "r-Night boat"]);
  });

  it("stops at a row whose node is gone, and never takes another in its place", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Ferry", "Night boat"]));
    answering(context, ["Ferry", "Night boat"], (node) => node as unknown as JsonValue, () => context.client.sendView(ticketScreen(["Ferry", "Night ferry"])));
    const trace = await forEachRow(context, { $state: { path: "item.node" } });
    expect(trace.status).toBe("failed");
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "act").at(-1)).toMatchObject({ failure: { category: "target_not_found", code: "environment.target_not_found", effect: "unacted" } });
    expect(acted(context)).toEqual(["r-Ferry"]);
  });

  it("stops before a row whose node would do something lasting nobody was asked about", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Ferry", "Send receipt"]));
    answering(context, ["Ferry", "Send receipt"], (node) => node as unknown as JsonValue);
    const trace = await forEachRow(context, { $state: { path: "item.node" } });
    expect(trace.attempts.filter((attempt) => attempt.nodeId === "act").at(-1)).toMatchObject({ failure: { code: "environment.permission_not_recorded", effect: "unacted" } });
    expect(acted(context)).toEqual(["r-Ferry"]);
  });

  it("refuses a row's plain value, or a bare record, as a target", async () => {
    for (const path of ["item.title", "item.gone.rowNode"]) {
      const context = ticketKioskContext();
      context.client.sendView(ticketScreen(["Ferry"]));
      answering(context, ["Ferry"], (node) => ({ title: "Ferry", node: node as unknown as JsonObject }));
      expect((await forEachRow(context, { $state: { path } })).status).toBe("failed");
      expect(acted(context)).toEqual([]);
    }
  });
});

describe("a secret value", () => {
  it("never enters a row's record, and what the model reads of a row holds only what it is shown", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Ferry"]));
    const secret = { ...ticketNode("Ferry", 0), attributes: { ...ticketNode("Ferry", 0).attributes, pin: "4321" }, secret: ["pin"] };
    context.client.answer = () => ({ status: "succeeded", payload: { data: [secret, { title: "pin 4321", control: secret }] as unknown as JsonValue } });
    const outcome = await context.dispatch({ outputId: "kiosk.read", parameters: {} });
    const data = JSON.stringify(outcome.payload.data);
    expect(data).not.toContain("4321");
    expect(data).not.toContain("r-Ferry");
    expect(data).toContain("ticket-Ferry");
    const lens = environmentModelLens(ticketKiosk);
    const read = JSON.stringify(environmentModelProjection(lens, new EnvironmentSeenValues(lens, context.store))({ rows: outcome.payload.data ?? null }));
    for (const hidden of ["4321", "ticket-Ferry", "screen/tickets", "r-Ferry"]) expect(read).not.toContain(hidden);
    expect(read).toContain("Ferry");
  });
});

describe("the dispatcher, of a target a row gave", () => {
  it("counts only what the step itself was recorded with, never what the row's own record would need", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Send receipt", "Ferry"]));
    const send = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: row(context, "Send receipt") } });
    expect(send).toMatchObject({ status: "rejected", error: "environment.permission_not_recorded" });
    expect((await context.dispatch({ outputId: "kiosk.tap", parameters: { target: row(context, "Send receipt") }, consequences: ["send_or_publish"] })).status).toBe("succeeded");
    expect((await context.dispatch({ outputId: "kiosk.pay", parameters: { target: row(context, "Ferry") } })).status).toBe("succeeded");
  });

  it("refuses a nested value the run did not supply", async () => {
    const context = ticketKioskContext();
    context.client.sendView(ticketScreen(["Ferry"]));
    const unbound = await context.dispatch({ outputId: "kiosk.compare", parameters: { columns: [{ name: { $state: { path: "item.name" } }, node: row(context, "Ferry") }] } });
    expect(unbound).toMatchObject({ status: "rejected", error: "environment.parameter_unbound" });
    expect(context.client.commands).toEqual([]);
  });
});
