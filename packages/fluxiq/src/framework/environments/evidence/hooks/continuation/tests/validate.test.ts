// Whether the rest of an ordered batch still stands on the view it was written
// on, through the binding Core's batch asks.

import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { kioskContext } from "../../../../tests/kiosk-context.ts";
import { paymentScreen, receiptScreen } from "../../../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../../index.ts";
import { environmentLineOfNode } from "../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

/** The kiosk's payment screen as the model read it, a type into Amount that leaves `after`, and what Core asks then. */
async function afterTyping(after: (screen: EnvironmentView) => EnvironmentView) {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: async () => ({ permitted: true }) })) as AutomationStudioLlmEvidenceToolExecutionResult;
  context.client.sendView(paymentScreen());
  const before = (await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject;
  const id = (words: string): string => /\[(n[a-z2-7]+)\]/u.exec(String(before.view).split("\n").find((line) => line.includes(words)) ?? "")![1]!;
  context.client.answer = () => {
    const screen = paymentScreen();
    screen.nodes[1]!.attributes.value = "14.00";
    context.client.sendView(after(screen));
    return { status: "succeeded" };
  };
  const typed = (await call("core.run_node", { node: "kiosk.type", parameters: { target: id('"Amount"'), text: "14.00" }, consequences: [] })).evidence as JsonObject;
  const asked = (remaining: { node: string; parameters: JsonObject }[], views: { before?: JsonValue; after?: JsonValue } = {}) => runtime.validateActionContinuation!({
    ...SCOPE, before, after: typed, ...views, remaining: remaining.map(({ node, parameters }) => ({ toolId: "core.run_node", input: { node, parameters, consequences: [] } }))
  });
  return { id, asked, context };
}

describe("the rest of a batch", () => {
  it("goes on while every control it names stands as the model read it", async () => {
    const { id, asked } = await afterTyping((screen) => screen);
    expect(asked([{ node: "kiosk.tap", parameters: { target: id('"Pay"') } }, { node: "kiosk.tap", parameters: { target: { handle: id('"Send"') } } }, { node: "kiosk.read", parameters: {} }])).toEqual({ ok: true });
  });

  it("stops where a control it names reads differently after the call, its value among it", async () => {
    const { id, asked } = await afterTyping((screen) => screen);
    expect(asked([{ node: "kiosk.type", parameters: { target: id('"Amount"'), text: "15" } }])).toEqual({ ok: false, reason: "target_changed" });
  });

  it("stops where a control it names is gone, or was never shown", async () => {
    const { id, asked } = await afterTyping(() => receiptScreen());
    expect(asked([{ node: "kiosk.tap", parameters: { target: id('"Pay"') } }])).toEqual({ ok: false, reason: "target_unavailable" });
    expect(asked([{ node: "kiosk.tap", parameters: { target: "nabcd" } }])).toEqual({ ok: false, reason: "target_unavailable" });
    expect(asked([{ node: "kiosk.tap", parameters: { target: { attributes: { text: "Pay" } } } }])).toEqual({ ok: false, reason: "target_unavailable" });
    expect(asked([{ node: "kiosk.unknown", parameters: {} }])).toEqual({ ok: false, reason: "target_unavailable" });
  });

  it("stops where the client showed another view since the answer", async () => {
    const { id, asked, context } = await afterTyping((screen) => screen);
    context.client.sendView(receiptScreen());
    expect(asked([{ node: "kiosk.tap", parameters: { target: id('"Pay"') } }])).toEqual({ ok: false, reason: "target_unavailable" });
  });

  it("stops where either answer carries no view to hold it to", async () => {
    const { id, asked } = await afterTyping((screen) => screen);
    const remaining = [{ node: "kiosk.tap", parameters: { target: id('"Pay"') } }];
    expect(asked(remaining, { before: { ok: false } })).toEqual({ ok: false, reason: "source_unavailable" });
    expect(asked(remaining, { after: null })).toEqual({ ok: false, reason: "source_unavailable" });
  });
});

describe("the line a view shows a node on", () => {
  it("is the node's own, never one that only refers to it", () => {
    const view = '[nabcd] button "Pay" covered-by [nefgh] · tap\n  [nefgh] dialog "Wait"';
    expect(environmentLineOfNode(view, "nefgh")).toBe('[nefgh] dialog "Wait"');
    expect(environmentLineOfNode(view, "nab")).toBeUndefined();
  });
});
