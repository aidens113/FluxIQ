// A plan's node parameters: an identity record stands only where the host
// wrote the parameter (a draft step's or a saved Flow's), never where the model did.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { paymentScreen } from "../../tests/made-up-environment.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });
const SEND_RECORD = { attributes: { role: "button", text: "Send", handle: "send", path: "screen/actions/send", area: { x: 100, y: 400, width: 80, height: 30 } } };

describe("resolveEnvironmentPlanParameters", () => {
  it("asks a person of a lasting step with the values it is planned with", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    const asked: unknown[] = [];
    const pay = { attributes: { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay", area: { x: 10, y: 400, width: 80, height: 30 } } };
    await runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.pay", parameters: { target: pay, amount: 12.5 }, permission: async (declaration) => {
      asked.push(declaration.values);
      return { permitted: true };
    } });
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked)).toContain("12.5");
  });

  it("accepts an identity record only where the host wrote the parameter, never where the model did", async () => {
    const context = kioskContext();
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    const plan = (extra: JsonObject) => runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: "kiosk.tap", parameters: { target: SEND_RECORD }, permission: permitted, ...extra });
    expect(await plan({ writtenByModel: true })).toMatchObject({ status: "refused", issueCodes: ["environment.target_unsaved"] });
    expect(await plan({ modelWrittenParameters: ["target"] })).toMatchObject({ status: "refused", issueCodes: ["environment.target_unsaved"] });
    expect(await plan({})).toEqual({ status: "unchanged" });
    expect(await plan({ modelWrittenParameters: ["note"] })).toEqual({ status: "unchanged" });
  });
});
