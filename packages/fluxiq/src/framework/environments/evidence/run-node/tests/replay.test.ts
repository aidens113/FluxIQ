// A drafted step run again by Core's test: after a permission wait it acts only
// on the target the person approved, and what the client says reaches the model
// screened, as on the live path.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { paymentScreen } from "../../../tests/made-up-environment.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const replay = async (node: string, parameters: JsonObject, permission = permitted) =>
    (await runtime.executeTool({ ...SCOPE, callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node, parameters, consequences: [], replay: "step" }, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
  return { context, replay };
}

/** A control of the first payment screen as a saved step holds it. */
function saved(context: ReturnType<typeof kioskContext>, text: string): JsonObject {
  return environmentNodeIdentityRecord(context.rules, environmentViewNodes(paymentScreen()).find((node) => node.attributes.text === text)!) as unknown as JsonObject;
}

describe("a replayed step", () => {
  it("refuses rather than acts when the target found after the permission wait is not the one approved", async () => {
    const { context, replay } = setup();
    context.client.sendView(paymentScreen());
    const meanwhile: AutomationStudioActionPermissionCheck = async () => {
      context.client.sendView(paymentScreen({ payAt: { x: 40, y: 520 } }));
      return { permitted: true };
    };
    const result = await replay("kiosk.pay", { target: saved(context, "Pay"), amount: 12.5 }, meanwhile);
    expect(result.resultCode).toBe("core.replay.failed");
    expect(result.evidence).toMatchObject({ ok: false, code: "environment.node.changed" });
    expect(result.effectApplied).toBe(false);
    expect(context.client.commands).toEqual([]);
  });

  it("acts on the approved target's ref as it stands after the wait", async () => {
    const { context, replay } = setup();
    context.client.sendView(paymentScreen());
    const meanwhile: AutomationStudioActionPermissionCheck = async () => {
      context.client.sendView(paymentScreen({ payRef: "r-pay-2" }));
      return { permitted: true };
    };
    const result = await replay("kiosk.pay", { target: saved(context, "Pay"), amount: 12.5 }, meanwhile);
    expect(result.resultCode).toBe("core.replay.replayed");
    expect(context.client.commands.map((command) => command.target?.ref)).toEqual(["r-pay-2"]);
  });

  it("withholds a secret from what the client says before the model reads it, and nothing else", async () => {
    const { context, replay } = setup();
    context.client.sendView(paymentScreen());
    const keeps = { settled: true, nodes: [{ ref: "r-pin", attributes: { role: "field", text: "PIN", pin: "4321" }, secret: ["pin"] }] };
    context.client.answer = () => ({ status: "failed", error: "failed.r-pay", message: "Could not finish on r-pay at 4321", payload: { view: keeps as unknown as JsonObject } });
    const result = await replay("kiosk.tap", { target: saved(context, "Pay") }, permitted);
    const evidence = result.evidence as JsonObject;
    expect(JSON.stringify(evidence)).not.toContain("4321");
    expect(evidence.message).toBe("Could not finish on r-pay at [withheld]");
    expect(evidence.code).toBe("failed.r-pay");
  });
});
