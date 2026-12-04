// What a call of an environment's action names: the control in a person's words,
// the words it gives, and the parameters it would run with.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioActivityToolCall } from "../../../../../../runtime/automation-activity/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { kioskContext } from "../../../../tests/kiosk-context.ts";
import { kioskNode, paymentScreen, receiptScreen } from "../../../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

function setup() {
  const context = kioskContext();
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  const call = async (toolId: string, value: JsonObject, callId = "call.1") => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: async () => ({ permitted: true }) })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const value = (node: string, parameters: JsonObject): JsonObject => ({ node, parameters, consequences: [] });
  return {
    context,
    call,
    value,
    open: async () => String(((await call("core.show_more", {}, "initial.core.show_more")).evidence as JsonObject).view),
    said: (node: string, parameters: JsonObject) => runtime.describeCall!({ ...SCOPE, toolId: "core.run_node", value: value(node, parameters) })
  };
}

const idOf = (view: string, words: string): string => /\[(n[a-z2-7]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")![1]!;

describe("what a call of an environment's action names", () => {
  it("is the control in the words the model is shown of it, which the chat says", async () => {
    const { context, open, said, value } = setup();
    context.client.sendView(paymentScreen());
    const pay = idOf(await open(), '"Pay"');
    expect(said("kiosk.tap", { target: pay })?.target).toBe("Pay");
    expect(said("kiosk.tap", { target: { handle: pay } })?.target).toBe("Pay");
    const call = { callId: "call.1", toolId: "core.run_node", value: value("kiosk.tap", { target: pay }) };
    expect(automationStudioActivityToolCall(call, said("kiosk.tap", { target: pay })).title).toBe("Clicking “Pay”");
  });

  it("is the words it types, into a control it can name and nothing secret", async () => {
    const { context, open, said } = setup();
    context.client.sendView(paymentScreen());
    const view = await open();
    expect(said("kiosk.type", { target: idOf(view, '"Amount"'), text: "14.00" })).toMatchObject({ target: "Amount", text: "14.00" });
    expect(said("kiosk.type", { target: idOf(view, '"PIN"'), text: "4321" })).toMatchObject({ target: "PIN" });
    expect(said("kiosk.type", { target: idOf(view, '"PIN"'), text: "4321" })).not.toHaveProperty("text");
    expect(said("kiosk.type", { target: "nzzzz", text: "14.00" })).toBeUndefined();
    expect(said("kiosk.type", { target: idOf(view, '"Amount"'), text: "4111 1111 1111 1111" })).not.toHaveProperty("text");
  });

  it("is the parameters its own answer says it ran with, before it is sent", async () => {
    const { context, call, open, said, value } = setup();
    context.client.sendView(paymentScreen());
    const pay = idOf(await open(), '"Pay"');
    const foreseen = said("kiosk.pay", { target: pay, amount: 12.5 })?.wouldRunWith;
    const ran = (await call("core.run_node", { ...value("kiosk.pay", { target: pay, amount: 12.5 }), consequences: ["move_money"] })).draft?.ranWith as JsonObject;
    expect(foreseen).toEqual(ran.parameters);
    expect(JSON.stringify(foreseen)).not.toMatch(/r-pay|\[|"n[a-z2-7]{4,}"/u);
  });

  it("is nothing for a control the model was not shown, one that is gone, or a call of no action", async () => {
    const { context, open, said } = setup();
    context.client.sendView(paymentScreen());
    expect(said("kiosk.tap", { target: "nabcd" })).toBeUndefined();
    const pay = idOf(await open(), '"Pay"');
    expect(said("builtin.timing.wait", { target: pay })).toBeUndefined();
    expect(said("kiosk.read", {})).toBeUndefined();
    context.client.sendView(receiptScreen());
    expect(said("kiosk.tap", { target: pay })).toBeUndefined();
  });

  it("keeps a control's words once a call named it and took it away, and nothing it could run with", async () => {
    const { context, open, said } = setup();
    context.client.sendView(paymentScreen());
    const view = await open();
    expect(said("kiosk.type", { target: idOf(view, '"Amount"'), text: "1" })?.target).toBe("Amount");
    expect(said("kiosk.pay", { target: idOf(view, '"Pay"'), amount: 1 })).toHaveProperty("wouldRunWith");
    context.client.sendView(receiptScreen());
    expect(said("kiosk.pay", { target: idOf(view, '"Pay"'), amount: 1 })).toEqual({ target: "Pay" });
    // Nothing of a control that is gone says what it holds, so nothing typed into it is said.
    expect(said("kiosk.type", { target: idOf(view, '"Amount"'), text: "1" })).toEqual({ target: "Amount" });
  });

  it("names a saved step's control from its identity, never by a value the model is not shown", async () => {
    const { context, open, said } = setup();
    context.client.sendView(paymentScreen());
    await open();
    expect(said("kiosk.tap", { target: { attributes: { role: "button", text: "Send", handle: "send" } } })).toEqual({ target: "Send" });
    expect(said("kiosk.tap", { target: { attributes: { role: "button", handle: "send" } } })).toEqual({ target: "button" });
    expect(said("kiosk.tap", { target: { attributes: { handle: "send" } } })).toBeUndefined();
  });

  it("says no text shaped like a credential and no value of a state, and shows the model nothing", async () => {
    const { context, call, open, said, value } = setup();
    const screen = paymentScreen();
    screen.nodes.push(kioskNode("r-key", { value: "on" }, ["tap"]), kioskNode("r-card", { role: "field", text: "Card 4111 1111 1111 1111" }, ["tap"]));
    context.client.sendView(screen);
    const view = await open();
    expect(said("kiosk.tap", { target: idOf(view, 'value="on"') })?.target).toBeUndefined();
    expect(said("kiosk.tap", { target: idOf(view, "withheld") })?.target).toBe("field");
    // Asking what a call names is not being shown anything: a control that comes after has no id to name.
    screen.nodes.push(kioskNode("r-new", { role: "button", text: "Later" }, ["tap"]));
    context.client.sendView({ ...screen });
    said("kiosk.tap", { target: idOf(view, '"Pay"') });
    expect((await call("core.run_node", value("kiosk.tap", { target: idOf(view, '"Pay"') }))).resultCode).toBe("kiosk.tap.done");
  });
});
