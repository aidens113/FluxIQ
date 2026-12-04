// Node ids below the top level of a call's parameters: run now, written, saved
// and run again, each by its path.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { environmentNodeIdentityRecord } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, AUTOMATION_STUDIO_NODE_WRITTEN_CODE, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { ticketKioskContext, ticketNode, ticketScreen } from "../../../targets/tests/ticket-kiosk.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const TITLES = ["Ferry", "Night boat", "Send receipt"];

async function setup() {
  const context = ticketKioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, permission = permitted, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
  context.client.sendView(ticketScreen(TITLES));
  const view = String(((await call("core.show_more", {}, permitted, "initial.core.show_more")).evidence as JsonObject).view);
  const id = (title: string): string => /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(`"${title}"`)) ?? "")![1]!;
  const run = (parameters: JsonObject, extra: JsonObject = {}, permission = permitted) => call(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "kiosk.compare", parameters, consequences: [], ...extra }, permission);
  const record = (title: string) => environmentNodeIdentityRecord(context.rules, ticketNode(title, TITLES.indexOf(title))) as unknown as JsonObject;
  return { context, runtime, id, run, record };
}

describe("a live call", () => {
  it("sends the client its own refs wherever an id stood, and keeps each target as its identity record there", async () => {
    const { context, id, run, record } = await setup();
    const result = await run({ columns: [{ name: "a", node: id("Ferry") }, { name: "b", node: id("Night boat") }], next: { control: id("Ferry") } });
    expect(result.resultCode).toBe("kiosk.compare.done");
    expect(context.client.commands).toEqual([{ actionType: "kiosk.compare", lasting: false, parameters: { columns: [{ name: "a", node: "r-Ferry" }, { name: "b", node: "r-Night boat" }], next: { control: "r-Ferry" } }, target: { ref: "r-Ferry" } }]);
    expect((result.draft!.ranWith as JsonObject).parameters).toEqual({ columns: [{ name: "a", node: record("Ferry") }, { name: "b", node: record("Night boat") }], next: { control: record("Ferry") } });
    expect(JSON.stringify(result.draft!.ranWith)).not.toContain(id("Ferry"));
  });

  it("asks for what a nested target would lastingly do, by its attributes", async () => {
    const { context, id, run } = await setup();
    const asked: string[][] = [];
    const refuse: AutomationStudioActionPermissionCheck = async (declaration) => {
      asked.push([...declaration.consequences]);
      return { permitted: false, missing: [...declaration.consequences], requestId: null };
    };
    const result = await run({ columns: [], next: { control: id("Send receipt") } }, {}, refuse);
    expect(asked).toEqual([["send_or_publish"]]);
    expect(result.resultCode).toBe("permission_required");
    expect(context.client.commands).toEqual([]);
  });

  it("refuses by path an id never shown, and a nested target that went during the permission wait", async () => {
    const { context, id, run } = await setup();
    const unknown = await run({ columns: [{ name: "a", node: "nffff" }] });
    expect(unknown).toMatchObject({ resultCode: "environment.node.unknown" });
    expect((unknown.evidence as JsonObject).parameter).toBe("columns.0.node");
    const went: AutomationStudioActionPermissionCheck = async () => {
      context.client.sendView(ticketScreen(["Ferry", "Send receipt"]));
      return { permitted: true };
    };
    const gone = await run({ columns: [{ name: "a", node: id("Night boat") }], next: { control: id("Send receipt") } }, {}, went);
    expect(gone.resultCode).toBe("environment.node.gone");
    expect(context.client.commands).toEqual([]);
  });

  it("acts after a permission wait on the refs as they stand then", async () => {
    const { context, id, run } = await setup();
    const meanwhile: AutomationStudioActionPermissionCheck = async () => {
      context.client.sendView(ticketScreen(TITLES, (title) => `later-${title}`));
      return { permitted: true };
    };
    await run({ columns: [{ name: "a", node: id("Ferry") }], next: { control: id("Send receipt") } }, {}, meanwhile);
    expect(context.client.commands.map((command) => command.parameters)).toEqual([{ columns: [{ name: "a", node: "later-Ferry" }], next: { control: "later-Send receipt" } }]);
  });
});

describe("a written step", () => {
  it("saves each nested id as its identity record and asks by it", async () => {
    const { context, id, run, record } = await setup();
    const written = await run({ columns: [{ name: "a", node: id("Ferry") }], next: { control: id("Send receipt") } }, { write: true });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect(written.draft!.ranWith).toEqual({ node: "kiosk.compare", parameters: { columns: [{ name: "a", node: record("Ferry") }], next: { control: record("Send receipt") } }, consequences: ["send_or_publish"] });
    expect(context.client.commands).toEqual([]);
  });

  it("refuses a nested record the model wrote, and a value that does not fit beside an id", async () => {
    const { id, run, record } = await setup();
    expect(await run({ columns: [{ name: "a", node: record("Ferry") }] }, { write: true })).toMatchObject({ resultCode: "environment.target_unsaved", evidence: { parameter: "columns.0.node" } });
    const unfit = await run({ columns: [{ name: 3, node: id("Ferry") }] }, { write: true });
    expect(unfit.resultCode).toBe("environment.invalid_params");
    expect((unfit.evidence as JsonObject).issues).toEqual([expect.stringContaining("columns.0.name")]);
  });

  it("refuses ids bound as a whole, whose nodes nobody could have been shown", async () => {
    const { run, record } = await setup();
    for (const columns of [{ $state: { path: "item.columns" } }, { $input: "c", test: [{ name: "a", node: record("Ferry") }] }, [{ $row: "column" }]]) {
      expect((await run({ columns }, { write: true })).resultCode).toBe("environment.target_unsaved");
    }
  });
});

describe("a replayed step", () => {
  it("finds every nested target where it now stands", async () => {
    const { context, run, record } = await setup();
    context.client.sendView(ticketScreen(["Night boat", "Ferry"], (title) => `moved-${title}`));
    const result = await run({ columns: [{ name: "a", node: record("Ferry") }], next: { control: record("Night boat") } }, { replay: "step" });
    expect(result.resultCode).toBe("core.replay.replayed");
    expect(context.client.commands.map((command) => command.parameters)).toEqual([{ columns: [{ name: "a", node: "moved-Ferry" }], next: { control: "moved-Night boat" } }]);
  });

  it("acts only on the nested targets approved", async () => {
    const { context, run, record } = await setup();
    const meanwhile: AutomationStudioActionPermissionCheck = async () => {
      const screen = ticketScreen(TITLES);
      context.client.sendView({ ...screen, nodes: screen.nodes.map((node) => (node.attributes.text === "Ferry" ? { ...node, attributes: { ...node.attributes, path: "screen/elsewhere" } } : node)) });
      return { permitted: true };
    };
    const result = await run({ columns: [{ name: "a", node: record("Ferry") }], next: { control: record("Send receipt") } }, { replay: "step" }, meanwhile);
    expect(result.evidence).toMatchObject({ ok: false, code: "environment.node.changed" });
    expect(context.client.commands).toEqual([]);
  });
});

describe("a planned step", () => {
  it("makes every nested id the model wrote its identity record, and refuses a record it wrote", async () => {
    const { runtime, id, record } = await setup();
    const plan = (parameters: JsonObject, over: { writtenByModel?: true } = { writtenByModel: true }) => runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.compare", parameters, permission: permitted, ...over });
    expect(await plan({ columns: [{ name: "a", node: id("Ferry") }], next: { control: id("Night boat") } })).toEqual({ status: "resolved", parameters: { columns: [{ name: "a", node: record("Ferry") }], next: { control: record("Night boat") } } });
    expect(await plan({ columns: [{ name: "a", node: record("Ferry") }] })).toMatchObject({ status: "refused", issues: [{ code: "environment.target_unsaved", field: "columns.0.node" }] });
    expect(await plan({ columns: [{ name: "a", node: record("Ferry") }] }, {})).toEqual({ status: "unchanged" });
    expect(await plan({ columns: { $state: { path: "item.columns" } } }, {})).toMatchObject({ status: "refused", issues: [{ code: "environment.target_unsaved", field: "columns" }] });
  });
});
