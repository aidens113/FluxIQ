import { describe, expect, it, vi } from "vitest";
import { parseAutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { defineEnvironment, environmentNodeId, type Environment, type EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import { parseRuntimeFailureRecord } from "@fluxiq/contracts/runtime";
import { z } from "@fluxiq/sdk";
import { ClientGatewayRequiredCommandContext, type ClientGatewayCommandContext } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules, environmentViewNodes } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { fakeKioskClient } from "../../tests/fake-client.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import { kioskNode, paymentScreen } from "../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../../views/index.ts";
import { createEnvironmentDispatcher, environmentDeclaredConsequences, environmentStepMetadata } from "../index.ts";

/**
 * A thin definition: a target is found by its handle alone, and a tap is a send
 * when the target reads "Send". Identity can then land on a node the step was
 * not saved on, which is what the dispatcher's own lastingAct check is for.
 */
function thinContext() {
  const environment = defineEnvironment({
    id: "kiosk",
    title: "Ticket kiosk",
    runtime: "kiosk",
    attributes: { role: { weight: 10, showToModel: true }, text: { showToModel: true }, handle: { weight: 40, compare: "exact", showToModel: false } },
    identity: { idFrom: ["handle"] },
    actions: { tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) } },
    lastingAct: (call) => (call.nodes.target?.text === "Send" ? "send" : undefined),
    guidance: { instructions: "Tap a control by its id." }
  });
  const client = fakeKioskClient();
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  return { client, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }) };
}

/** The Pay control's identity as a saved step holds it, taken from the first screen. */
function savedPay(context: ReturnType<typeof kioskContext>): JsonObject {
  const pay = environmentViewNodes(paymentScreen()).find((node) => node.attributes.text === "Pay")!;
  return environmentNodeIdentityRecord(context.rules, pay) as unknown as JsonObject;
}

describe("the environment's dispatcher (a saved step's replay)", () => {
  it("finds a moved target by identity and sends the client its new ref, with no model", async () => {
    const context = kioskContext();
    const saved = savedPay(context);
    const moved = paymentScreen({ payRef: "r-pay-moved", payAt: { x: 40, y: 520 }, payPath: "screen/footer/pay", payFirst: false });
    context.client.sendView(moved);
    const outcome = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 12.5 } });
    expect(outcome.status).toBe("succeeded");
    // The command holds the client's ref and nothing else: the screen it was found in is in the recording another way.
    expect(context.client.commands).toEqual([{ actionType: "kiosk.pay", lasting: true, parameters: { target: "r-pay-moved", amount: 12.5 }, target: { ref: "r-pay-moved" } }]);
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
    const away = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: savedPay(context) } });
    // A client that is not there may come back: the record is one Core's retries read, and they ask again.
    expect(away).toMatchObject({ status: "failed", error: "environment.no_client", failure: { category: "unexpected_state", retryable: true, effect: "unacted", certainNoEffect: true, transient: true } });
    expect(parseRuntimeFailureRecord(away.failure)).toEqual({ category: "unexpected_state", code: "environment.no_client", retryable: true, transient: true, stage: "dispatch", effect: "unacted", certainNoEffect: true });
    expect(parseAutomationStudioFailureRecord(away.failure)).toEqual(away.failure);
    context.client.sendView(paymentScreen());
    expect(await context.dispatch({ outputId: "kiosk.tap", parameters: { target: "n1234" } })).toMatchObject({ status: "rejected", error: "environment.target_unsaved" });
    expect(await context.dispatch({ outputId: "kiosk.fly", parameters: {} })).toMatchObject({ status: "rejected", error: "environment.unknown_action" });
  });

  it("refuses a step whose target needs a permission its recorded consequences do not cover", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const send = environmentNodeIdentityRecord(context.rules, environmentViewNodes(paymentScreen()).find((node) => node.attributes.text === "Send")!) as unknown as JsonObject;
    const outcome = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: send }, consequences: [] });
    expect(outcome).toMatchObject({ status: "rejected", error: "environment.permission_not_recorded", failure: { effect: "unacted", retryable: false } });
    expect(context.client.commands).toEqual([]);
    const recorded = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: send }, consequences: ["send_or_publish"] });
    expect(recorded.status).toBe("succeeded");
    expect(context.client.commands).toHaveLength(1);
  });

  it("refuses a re-found target that lastingAct classes as more than the target the step was saved on", async () => {
    const context = thinContext();
    context.client.sendView({ settled: true, nodes: [kioskNode("r-go", { role: "button", text: "Send", handle: "go" }, ["tap"])] });
    const outcome = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: { attributes: { role: "button", text: "Next", handle: "go" } } } });
    expect(outcome).toMatchObject({ status: "rejected", error: "environment.permission_not_recorded" });
    expect(context.client.commands).toEqual([]);
  });

  it("refuses a step whose lastingAct names a class Core does not know, and reads null as nothing lasting", async () => {
    for (const [answer, sent] of [["payment", 0], [null, 1]] as const) {
      const context = kioskContext();
      // A host bridge's answer, unchecked: the unknown class and the null are the point.
      const environment: Environment = { ...context.environment, lastingAct: (() => answer) as unknown as NonNullable<Environment["lastingAct"]> };
      const dispatch = createEnvironmentDispatcher({ ...context, environment });
      context.client.sendView(paymentScreen());
      const outcome = await dispatch({ outputId: "kiosk.tap", parameters: { target: savedPay(context) } });
      if (sent === 0) expect(outcome).toMatchObject({ status: "rejected", error: "environment.invalid_lasting", failure: { effect: "unacted" } });
      else expect(outcome.status).toBe("succeeded");
      expect(context.client.commands).toHaveLength(sent);
    }
  });

  it("refuses when the target found is not the one a person approved", async () => {
    const context = kioskContext();
    const saved = savedPay(context);
    context.client.sendView(paymentScreen({ payAt: { x: 40, y: 520 } }));
    const approved = { sessionId: "session.kiosk", targets: { target: (saved as { attributes: EnvironmentNodeAttributeMap }).attributes } };
    const outcome = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 1 }, consequences: ["move_money"], approved });
    expect(outcome).toMatchObject({ status: "rejected", error: "environment.node.changed" });
    expect(context.client.commands).toEqual([]);
    context.client.sendView(paymentScreen({ payRef: "r-pay-2" }));
    expect((await context.dispatch({ outputId: "kiosk.pay", parameters: { target: saved, amount: 1 }, consequences: ["move_money"], approved })).status).toBe("succeeded");
    expect(context.client.commands.map((command) => command.target?.ref)).toEqual(["r-pay-2"]);
  });

  it("refuses a step whose declared consequences cannot be read, or whose parameters no live call could be made with", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const unreadable = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: savedPay(context) }, consequences: environmentDeclaredConsequences(environmentStepMetadata(["send_or_publish", "a word Core does not know"])) });
    expect(unreadable).toMatchObject({ status: "rejected", error: "environment.consequences_unreadable", failure: { effect: "unacted", retryable: false } });
    const unfit = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: savedPay(context), amount: "much" }, consequences: ["move_money"] });
    expect(unfit).toMatchObject({ status: "rejected", failure: { effect: "unacted", retryable: false } });
    expect(context.client.commands).toEqual([]);
  });

  it("says a command its gateway did not take did nothing, may be made again, and holds no command open", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    context.client.execute = async () => ({ status: "refused_unsent", code: "environment.command_not_sent", unclaimed: true });
    const stop = vi.spyOn(ClientGatewayRequiredCommandContext, "stop").mockResolvedValue(undefined);
    const commandContext = {} as ClientGatewayCommandContext;
    const outcome = await context.dispatch({ outputId: "kiosk.pay", parameters: { target: savedPay(context), amount: 1 }, commandContext });
    expect(outcome).toMatchObject({ status: "failed", did: "nothing", error: "environment.command_not_sent", failure: { effect: "unacted", retryable: true } });
    expect(stop).toHaveBeenCalledWith(commandContext, "environment.command_not_sent");
    // One Core's own ledger refused before sending is there as that already.
    stop.mockClear();
    context.client.execute = async () => ({ status: "refused_unsent", code: "timeout_before_send" });
    await context.dispatch({ outputId: "kiosk.pay", parameters: { target: savedPay(context), amount: 1 }, commandContext });
    expect(stop).not.toHaveBeenCalled();
    stop.mockRestore();
  });

  it("never sends a value the run was to supply and did not, such as text recorded as withheld", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const amount = environmentNodeIdentityRecord(context.rules, environmentViewNodes(paymentScreen()).find((node) => node.attributes.text === "Amount")!) as unknown as JsonObject;
    const outcome = await context.dispatch({ outputId: "kiosk.type", parameters: { target: amount, text: { $state: { path: "pin" } } } });
    expect(outcome).toMatchObject({ status: "rejected", error: "environment.parameter_unbound" });
    expect(context.client.commands).toEqual([]);
  });

  it("hands on what the client says in its own words and its data, whatever they repeat of the screen", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const data = { note: "kept at screen/heading", title: "Harbour tour" };
    context.client.answer = () => ({ status: "failed", error: "failed.r-pay", message: "Timed out on screen/actions/pay", payload: { data }, failure: { category: "unexpected_state", code: "r-pay.gone", retryable: false, actual: "r-pay was gone" } });
    expect(await context.dispatch({ outputId: "kiosk.pay", parameters: { target: savedPay(context), amount: 1 } })).toMatchObject({ error: "failed.r-pay", message: "Timed out on screen/actions/pay", payload: { data }, failure: { code: "r-pay.gone", actual: "r-pay was gone" } });
  });

  it("screens what the client says for what a person gave a control that keeps a secret: the span of its words, and its code", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    context.client.answer = () => ({ status: "failed", error: "failed.open-4417", message: "open-4417 refused at screen/pin", failure: { category: "unexpected_state", code: "open-4417", retryable: false, actual: "open-4417 was wrong" } });
    const target = { attributes: { role: "field", text: "PIN", handle: "pin", path: "screen/pin" } };
    expect(await context.dispatch({ outputId: "kiosk.type", parameters: { target, text: "open-4417" } })).toMatchObject({ error: "kiosk.type.failed", message: "[withheld] refused at screen/pin", failure: { code: "kiosk.type.failed", actual: "[withheld] was wrong" } });
  });

  it("says a lost answer to a call that cannot last is not known, whatever record its client put beside it", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const unacted = { category: "timeout", code: "kiosk.lost", retryable: true, stage: "execution", effect: "unacted" } as const;
    for (const status of ["timed_out", "unknown"] as const) {
      context.client.answer = () => ({ status, failure: unacted });
      const outcome = await context.dispatch({ outputId: "kiosk.tap", parameters: { target: savedPay(context) } });
      expect(context.client.commands.at(-1)).toMatchObject({ actionType: "kiosk.tap", lasting: false });
      expect(outcome).toMatchObject({ did: "unknown", lost: true, failure: { category: "ambiguous_or_unknown", code: "kiosk.lost", retryable: false, effect: "ambiguous" } });
    }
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
