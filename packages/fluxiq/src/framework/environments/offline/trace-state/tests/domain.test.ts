// The kiosk's half of the state engine, made from what it declares (`../domain.ts`), where no view says what the client showed..
import { describe, expect, it } from "vitest";
import { readClientGatewayTraceOperation } from "../../../../../client-gateway/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { kioskEnvironment, paymentScreen } from "../../../tests/made-up-environment.ts";
import { environmentViewDigest } from "../../../views/index.ts";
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

  it("takes two commands as one call when their action, refs and values are equal", () => {
    const first = command("kiosk.tap", { target: "r-pay" }, { target: { ref: "r-pay" } });
    const again = command("kiosk.tap", { target: "r-pay" }, { target: { ref: "r-pay" } });
    const other = command("kiosk.tap", { target: "r-send" }, { target: { ref: "r-send" } });
    expect(domain.canonicalKey(first)).toBe(domain.canonicalKey(again));
    expect(domain.canonicalKey(first)).not.toBe(domain.canonicalKey(other));
    expect(domain.normalisations.map(({ id }) => id)).toEqual(["target_identity"]);
  });

  it("places an answer by the view it carries, and reads a read's data as rows", () => {
    const view = paymentScreen();
    expect(domain.readAnswer({ commandId: "c1", status: "succeeded", payload: { view } })).toEqual({ outcome: "succeeded", position: environmentViewDigest(view), rows: null, timedOut: false, lost: false });
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: [{ title: "Night ferry", price: 18 }, { price: 9, title: "Harbour tour" }] } })).toEqual({
      outcome: "succeeded", position: null, rows: ['{"price":18,"title":"Night ferry"}', '{"price":9,"title":"Harbour tour"}'], timedOut: false, lost: false
    });
    const typed = { columns: [{ key: "title" }, { key: "price" }], rows: [{ title: "Night ferry", price: 18 }, { price: 9, title: "Harbour tour" }], coverage: { complete: true } };
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: typed } }).rows).toEqual(['{"price":18,"title":"Night ferry"}', '{"price":9,"title":"Harbour tour"}']);
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: { ...typed, rows: [] } } }).rows).toEqual([]);
    const { rows: _rows, ...streamed } = typed;
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: { ...streamed, recordsCapture: { version: 1, captureId: "c", datasetId: "d" } } } }).rows).toBeNull();
    expect(domain.readAnswer({ commandId: "c2", status: "succeeded", payload: { data: { total: 4 } } }).rows).toEqual(['{"total":4}']);
    expect(domain.readAnswer({ commandId: "c3", status: "timed_out", payload: {} })).toMatchObject({ outcome: "failed", timedOut: true, lost: true });
    expect(domain.readAnswer({ commandId: "c4", status: "interrupted", payload: {} })).toMatchObject({ outcome: "failed", timedOut: false, lost: true });
    expect(domain.readAnswer({ commandId: "c5", status: "unknown", payload: {} })).toMatchObject({ outcome: "failed", timedOut: false, lost: true });
    expect(domain.readAnswer({ commandId: "c6", status: "failed", payload: { status: "interrupted" } })).toMatchObject({ outcome: "failed", timedOut: false, lost: true });
    expect(domain.readAnswer({ commandId: "c7", status: "failed", payload: {} })).toMatchObject({ outcome: "failed", timedOut: false, lost: false });
    expect(domain.readAnswer(null)).toEqual({ outcome: "failed", position: null, rows: null, timedOut: false, lost: false });
  });

  it("tells a read the recording cannot answer that nothing was read, and never tells an act it landed", () => {
    expect(domain.unansweredCall(command("kiosk.read", {}))).toEqual({ status: "succeeded", payload: {} });
    expect(domain.unansweredCall(command("kiosk.tap", { target: "r-pay" }))).toBeNull();
  });
});
