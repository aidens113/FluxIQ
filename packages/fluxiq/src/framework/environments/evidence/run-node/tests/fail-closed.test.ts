// Live and replayed calls of an environment whose act class Core does not know,
// and a replay whose declared consequences cannot be read: all refused, none dispatched.

import { describe, expect, it } from "vitest";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment, paymentScreen } from "../../../tests/made-up-environment.ts";

const unknownClass = (act: string): FluxNodeActClass => act as unknown as FluxNodeActClass;
const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const RUN_NODE = AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID;
const permitted = async () => ({ permitted: true as const });

function setup(environment: Environment) {
  const context = { ...kioskContext(), environment };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(environment));
  const call = async (toolId: string, value: JsonObject) => (await runtime.executeTool({ ...SCOPE, callId: toolId === "core.show_more" ? "initial.core.show_more" : "call.1", toolId, value, permission: permitted })) as AutomationStudioLlmEvidenceToolExecutionResult;
  return { context, call };
}

function idOf(view: string, words: string): string {
  const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((entry) => entry.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in ${String(view)}`);
  return id;
}

const SEND_RECORD = { attributes: { role: "button", text: "Send", handle: "send", path: "screen/actions/send", area: { x: 100, y: 400, width: 80, height: 30 } } };

describe("fail closed", () => {
  it("never dispatches a live call whose lastingAct names an unknown class", async () => {
    const { context, call } = setup({ ...kioskEnvironment, lastingAct: () => unknownClass("payment") });
    context.client.sendView(paymentScreen());
    const send = idOf(String(((await call("core.show_more", {})).evidence as JsonObject).view), '"Send"');
    const result = await call(RUN_NODE, { node: "kiosk.tap", parameters: { target: send }, consequences: [] });
    expect(result.resultCode).toBe("environment.invalid_lasting");
    expect(context.client.commands).toEqual([]);
  });

  it("refuses a replayed step with unreadable consequences, as the live path does", async () => {
    const { context, call } = setup(kioskEnvironment);
    context.client.sendView(paymentScreen());
    await call("core.show_more", {});
    const result = await call(RUN_NODE, { node: "kiosk.tap", parameters: { target: SEND_RECORD }, consequences: ["shout"], replay: "step" });
    expect(result.resultCode).toBe("core.replay.failed");
    expect(result.evidence).toMatchObject({ ok: false, code: "environment.consequences_unreadable" });
    expect(context.client.commands).toEqual([]);
  });

  it("refuses a replayed step whose lastingAct names an unknown class", async () => {
    const { context, call } = setup({ ...kioskEnvironment, lastingAct: (made) => (made.action === "tap" ? unknownClass("payment") : undefined) });
    context.client.sendView(paymentScreen());
    await call("core.show_more", {});
    const result = await call(RUN_NODE, { node: "kiosk.tap", parameters: { target: SEND_RECORD }, consequences: [], replay: "step" });
    expect(result.resultCode).toBe("core.replay.failed");
    expect(result.evidence).toMatchObject({ code: "environment.invalid_lasting" });
    expect(context.client.commands).toEqual([]);
  });
});
