// A step whose target is the node of the row a repeat is on: written, planned
// and run again by Core's test, and what it asks permission for.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionConsequence, AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { environmentNodeIdentityRecord } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, AUTOMATION_STUDIO_NODE_WRITTEN_CODE, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentRowNode } from "../../../targets/index.ts";
import { ticketKioskContext, ticketNode, ticketScreen } from "../../../targets/tests/ticket-kiosk.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const BOUND = { $state: { path: "item.node" } };
const TITLES = ["Ferry", "Night boat", "Send receipt"];

function setup() {
  const context = ticketKioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  context.client.sendView(ticketScreen(TITLES));
  const asked: AutomationStudioActionConsequence[][] = [];
  const permission: AutomationStudioActionPermissionCheck = async (declaration) => {
    asked.push([...declaration.consequences]);
    return { permitted: true };
  };
  const run = async (node: string, parameters: JsonObject, extra: JsonObject = {}) =>
    (await runtime.executeTool({ ...SCOPE, callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node, parameters, consequences: [], ...extra }, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const plan = (node: string, parameters: JsonObject, over: Record<string, unknown> = {}) =>
    runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: node, parameters, permission, writtenByModel: true, ...over } as Parameters<NonNullable<typeof runtime.resolvePlanNodeParameters>>[0]);
  const row = (title: string) => environmentRowNode(context.rules, ticketNode(title, TITLES.indexOf(title))) as unknown as JsonObject;
  return { context, run, plan, asked, row };
}

describe("a written step bound to its row's node", () => {
  it("is accepted and kept as the Flow's own binding, however the form came", async () => {
    const { context, run } = setup();
    for (const target of [BOUND, { $row: "node" }]) {
      const written = await run("kiosk.tap", { target }, { write: true });
      expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
      expect(written.draft!.ranWith).toEqual({ node: "kiosk.tap", parameters: { target: BOUND }, consequences: [] });
    }
    expect(context.client.commands).toEqual([]);
  });

  it("is refused when its target is bound to anything the model could write a node into", async () => {
    const { run } = setup();
    const record = { attributes: { role: "row", text: "Ferry" } };
    for (const target of [{ $state: { path: "item.node", fallback: record } }, { $input: "t", test: record }, { $state: { path: "t", fallback: record } }, { $step: 1, output: "rows" }, { rowNode: record }]) {
      expect((await run("kiosk.tap", { target }, { write: true })).resultCode).toBe("environment.target_unsaved");
    }
  });

  it("declares the class its action always has, and whatever the model declared", async () => {
    const { run } = setup();
    expect((await run("kiosk.pay", { target: BOUND }, { write: true })).draft!.ranWith).toMatchObject({ consequences: ["move_money"] });
    expect((await run("kiosk.tap", { target: BOUND }, { write: true, consequences: ["send_or_publish"] })).draft!.ranWith).toMatchObject({ consequences: ["send_or_publish"] });
  });

  it("takes a value bound as Core sends it, beside the target", async () => {
    const { run } = setup();
    const written = await run("kiosk.type", { target: BOUND, text: { $state: { path: "item.title" } } }, { write: true });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect((written.draft!.ranWith as JsonObject).parameters).toEqual({ target: BOUND, text: { $state: { path: "item.title" } } });
    expect((await run("kiosk.type", { target: BOUND, text: 3 }, { write: true })).resultCode).toBe("environment.invalid_params");
  });

  it("holds a row's node below the top level, beside values that do not", async () => {
    const { run } = setup();
    const written = await run("kiosk.compare", { columns: [{ name: { $state: { path: "item.title" } }, node: { $row: "node" } }] }, { write: true });
    expect((written.draft!.ranWith as JsonObject).parameters).toEqual({ columns: [{ name: { $state: { path: "item.title" } }, node: BOUND }] });
  });
});

describe("a planned step bound to its row's node", () => {
  it("keeps its binding and asks for its class before it can run", async () => {
    const { plan, asked } = setup();
    expect(await plan("kiosk.tap", { target: BOUND })).toEqual({ status: "unchanged" });
    expect(asked).toEqual([]);
    expect(await plan("kiosk.pay", { target: BOUND })).toEqual({ status: "unchanged" });
    expect(asked).toEqual([["move_money"]]);
    expect(await plan("kiosk.tap", { target: BOUND }, { declaredConsequences: ["send_or_publish"] })).toEqual({ status: "unchanged" });
    expect(asked).toEqual([["move_money"], ["send_or_publish"]]);
    expect(await plan("kiosk.tap", { target: { $row: "node" } })).toEqual({ status: "resolved", parameters: { target: BOUND } });
  });

  it("is refused with a fallback, an input, or a row node written out, whoever wrote it", async () => {
    const { plan, row } = setup();
    for (const target of [{ $state: { path: "item.node", fallback: { attributes: { text: "Ferry" } } } }, { $input: "t", test: "x" }, row("Ferry")]) {
      expect(await plan("kiosk.tap", { target })).toMatchObject({ status: "refused", issueCodes: ["environment.target_unsaved"] });
      expect(await plan("kiosk.tap", { target }, { writtenByModel: undefined })).toMatchObject({ status: "refused", issueCodes: ["environment.target_unsaved"] });
    }
  });
});

describe("a step bound to its row's node, run again by Core's test", () => {
  it("acts on that row's node where it now stands, whatever row is there now", async () => {
    const { context, run, row, asked } = setup();
    context.client.sendView(ticketScreen(["Night boat", "Island pass", "Ferry"], (title) => `moved-${title}`));
    expect((await run("kiosk.tap", { target: row("Ferry") }, { replay: "step" })).resultCode).toBe("core.replay.replayed");
    expect(context.client.commands.map((command) => command.target?.ref)).toEqual(["moved-Ferry"]);
    expect(asked).toEqual([]);
  });

  it("asks before the act when the row's node turns out to do something lasting", async () => {
    const { context, run, row, asked } = setup();
    expect((await run("kiosk.tap", { target: row("Send receipt") }, { replay: "step" })).resultCode).toBe("core.replay.replayed");
    expect(asked).toEqual([["send_or_publish"]]);
    expect(context.client.commands).toHaveLength(1);
  });

  it("says a row's node that went is gone, and checks without acting", async () => {
    const { context, run, row } = setup();
    expect((await run("kiosk.tap", { target: row("Ferry") }, { replay: "verify" })).resultCode).toBe("core.replay.verified");
    context.client.sendView(ticketScreen(["Night boat"]));
    expect((await run("kiosk.tap", { target: row("Ferry") }, { replay: "step" })).evidence).toMatchObject({ code: "environment.target_not_found" });
    expect(context.client.commands).toEqual([]);
  });

  it("still finds a target the step was saved on by its own record", async () => {
    const { context, run } = setup();
    const record = environmentNodeIdentityRecord(context.rules, ticketNode("Ferry", 0)) as unknown as JsonObject;
    expect((await run("kiosk.tap", { target: record }, { replay: "step" })).resultCode).toBe("core.replay.replayed");
  });
});
