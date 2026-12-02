// The kiosk's half of the state engine, made from what it declares (`../trace-state-domain.ts`).
import { describe, expect, it } from "vitest";
import { readClientGatewayTraceOperation } from "../../../../client-gateway/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentViewDigest } from "../../views/index.ts";
import { environmentTraceStateDomain } from "../index.ts";

const domain = environmentTraceStateDomain(kioskEnvironment, environmentNames(kioskEnvironment));
const command = (actionType: string, parameters: Record<string, unknown>, extra: Record<string, unknown> = {}) => readClientGatewayTraceOperation({ actionType, parameters, ...extra });

describe("an environment's half of the state engine", () => {
  it("reads with an action that returns data, and acts with every other", () => {
    expect(domain.labelCall(command("kiosk.read", {}))).toBe("read");
    expect(domain.labelCall(command("kiosk.tap", { target: "r-pay" }))).toBe("act");
    expect(domain.labelCall(command("kiosk.pay", { target: "r-pay", amount: 12.5 }))).toBe("act");
    expect(domain.labelCall(command("elsewhere.tap", {}))).toBe("act");
  });

  it("takes two commands as one call when their action, refs and values are equal, whatever view rides with them", () => {
    const first = command("kiosk.tap", { target: "r-pay" }, { target: { ref: "r-pay" }, metadata: { environmentView: paymentScreen() } });
    const again = command("kiosk.tap", { target: "r-pay" }, { target: { ref: "r-pay" }, metadata: { environmentView: paymentScreen({ payAt: { x: 1, y: 2 } }) } });
    const other = command("kiosk.tap", { target: "r-send" }, { target: { ref: "r-send" } });
    expect(domain.canonicalKey(first)).toBe(domain.canonicalKey(again));
    expect(domain.canonicalKey(first)).not.toBe(domain.canonicalKey(other));
    expect(domain.normalisations).toEqual([]);
  });

  it("places an answer by the view it carries, and reads a read's data as rows", () => {
    const view = paymentScreen();
    expect(domain.readAnswer({ commandId: "c1", status: "succeeded", payload: { view } })).toEqual({ outcome: "succeeded", position: environmentViewDigest(view), rows: null, timedOut: false });
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: [{ title: "Night ferry", price: 18 }, { price: 9, title: "Harbour tour" }] } })).toEqual({
      outcome: "succeeded", position: null, rows: ['{"price":18,"title":"Night ferry"}', '{"price":9,"title":"Harbour tour"}'], timedOut: false
    });
    expect(domain.readAnswer({ commandId: "c3", status: "timed_out", payload: {} })).toMatchObject({ outcome: "failed", timedOut: true });
    expect(domain.readAnswer(null)).toEqual({ outcome: "failed", position: null, rows: null, timedOut: false });
  });

  it("tells a read the recording cannot answer that nothing was read, and never tells an act it landed", () => {
    expect(domain.unansweredCall(command("kiosk.read", {}))).toEqual({ status: "succeeded", payload: {} });
    expect(domain.unansweredCall(command("kiosk.tap", { target: "r-pay" }))).toBeNull();
  });
});
