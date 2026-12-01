import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes } from "../../../../runtime/environment-nodes/index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskNode, paymentScreen } from "../../tests/made-up-environment.ts";

/** The Pay control's identity as a saved step holds it, taken from the first screen. */
function savedPay(context: ReturnType<typeof kioskContext>): JsonObject {
  const pay = environmentViewNodes(paymentScreen()).find((node) => node.attributes.text === "Pay")!;
  return environmentNodeIdentityRecord(context.rules, pay) as unknown as JsonObject;
}

describe("the environment's dispatcher (a saved step's replay)", () => {
  it("finds a moved target by identity and sends the client its new ref, with no model", async () => {
    const context = kioskContext();
    const saved = savedPay(context);
    context.client.sendView(paymentScreen({ payRef: "r-pay-moved", payAt: { x: 40, y: 520 }, payPath: "screen/footer/pay", payFirst: false }));
    const outcome = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 12.5 } });
    expect(outcome.status).toBe("succeeded");
    expect(context.client.commands).toEqual([{ actionType: "kiosk.pay", parameters: { target: "r-pay-moved", amount: 12.5 }, target: { ref: "r-pay-moved" } }]);
  });

  it("refuses an ambiguous or missing target as unacted, so Core's recovery takes it", async () => {
    const context = kioskContext();
    const saved = savedPay(context);
    const twin = (ref: string, x: number) => kioskNode(ref, { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay", area: { x, y: 400, width: 80, height: 30 } }, ["tap", "pay"]);
    context.client.sendView({ settled: true, nodes: [twin("r-a", 10), twin("r-b", 10)] });
    const ambiguous = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 1 } });
    expect(ambiguous).toMatchObject({ status: "failed", failure: { category: "target_ambiguous", code: "environment.target_ambiguous", stage: "target_resolution", effect: "unacted" } });
    context.client.sendView({ settled: true, nodes: [kioskNode("r-x", { role: "heading", text: "Closed", path: "screen/heading" })] });
    const missing = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 1 } });
    expect(missing).toMatchObject({ status: "failed", failure: { category: "target_not_found", code: "environment.target_not_found" } });
    expect(context.client.commands).toEqual([]);
  });

  it("refuses a view the client has not reported settled, without waiting", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen({ settled: false }));
    const outcome = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: savedPay(context), amount: 1 } });
    expect(outcome).toMatchObject({ status: "failed", failure: { code: "environment.view_not_settled", retryable: true, transient: true } });
    expect(context.client.commands).toEqual([]);
  });

  it("refuses with no client view, and a raw id where a saved target belongs", async () => {
    const context = kioskContext();
    expect(await context.dispatch({ outputId: "kiosk.tap", parameters: { target: savedPay(context) } })).toMatchObject({ error: "environment.no_client" });
    context.client.sendView(paymentScreen());
    expect(await context.dispatch({ outputId: "kiosk.tap", parameters: { target: "n1234" } })).toMatchObject({ status: "rejected", error: "environment.target_unsaved" });
    expect(await context.dispatch({ outputId: "kiosk.fly", parameters: {} })).toMatchObject({ status: "rejected", error: "environment.unknown_action" });
  });

  it("keeps the view a reply carries and hands back only the action's data", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    context.client.answer = () => ({ status: "succeeded", payload: { data: { tickets: 3 }, view: paymentScreen({ payFirst: false }) as unknown as JsonObject } });
    const outcome = await context.dispatch({ outputId: "kiosk.read", parameters: {} });
    expect(outcome.payload).toEqual({ data: { tickets: 3 } });
    expect(context.store.latest("session.kiosk")?.nodes[3]?.children?.[0]?.ref).toBe("r-send");
  });
});
