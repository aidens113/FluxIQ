// What the model reads of a node that refers to another (`modelFormat: "node"`),
// and the view's one way to it: no tool looks, and the retired ones are unknown.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { automationStudioHarnessOptionRegistry, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { coveredKioskContext, coveredScreen } from "./covered-kiosk.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

function setup() {
  const context = coveredKioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const open = async () => String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view);
  return { context, runtime, call, open };
}

describe("the view's way to the model", () => {
  it("is `view`, which the loop carries whole, with no tool to look", () => {
    const { runtime } = setup();
    const loop = automationStudioHarnessOptionRegistry({ binding: runtime, nodeIds: ["kiosk.tap"] }).evidenceLoopBinding(SCOPE, { scope: { kind: "domain", domainId: "kiosk" }, allowSideEffectsWithoutPolicy: true });
    expect(loop.observedStateKeys).toEqual(["view"]);
    expect(runtime.tools.map((tool) => tool.toolId)).toEqual(["core.show_more"]);
    for (const toolId of ["core.full_page", "core.full_view"]) expect(loop.tools.map((tool) => tool.toolId)).not.toContain(toolId);
  });

  it("refuses the retired full tools as any unknown tool", async () => {
    const { call } = setup();
    for (const toolId of ["core.full_page", "core.full_view"]) expect((await call(toolId, {})).resultCode).toBe("environment.unknown_tool");
  });
});

describe("what the model reads of a node that refers to another", () => {
  it("is the other node's id, in the view and in the answer of a call, whatever ref the client gives it", async () => {
    const { context, call, open } = setup();
    context.client.sendView(coveredScreen());
    const first = await open();
    const notice = /\[(n[a-z2-7]+)\] dialog/u.exec(first)![1]!;
    expect(first).toMatch(new RegExp(`^\\[n[a-z2-7]+\\] button "Pay" covered-by \\[${notice}\\] · tap, pay$`, "mu"));
    context.client.sendView(coveredScreen({ generation: "2" }));
    const pay = /\[(n[a-z2-7]+)\] button "Pay"/u.exec(first)![1]!;
    const done = await call("core.run_node", { node: "kiosk.tap", parameters: { target: pay }, consequences: [] });
    expect(done.resultCode).toBe("kiosk.tap.done");
    expect(String((done.evidence as JsonObject).view)).toContain(`covered-by [${notice}]`);
    expect(JSON.stringify(done.evidence)).not.toContain("ref-");
  });

  it("is part of how the node reads: a call naming it after its cover went is refused with the view as it stands", async () => {
    const { context, call, open } = setup();
    context.client.sendView(coveredScreen());
    const pay = /\[(n[a-z2-7]+)\] button "Pay"/u.exec(await open())![1]!;
    context.client.sendView(coveredScreen({ covered: false }));
    const refused = await call("core.run_node", { node: "kiosk.tap", parameters: { target: pay }, consequences: [] });
    expect(refused.resultCode).toBe("environment.node.changed");
    expect(String((refused.evidence as JsonObject).view)).toContain(`[${pay}] button "Pay" · tap, pay`);
    expect(context.client.commands).toEqual([]);
  });
});
