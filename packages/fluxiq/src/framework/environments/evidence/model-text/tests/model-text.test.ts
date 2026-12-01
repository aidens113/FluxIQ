// The parts of the projection of model text, each on its own: the lens's keys
// in text, what counts as shaped like a record, which values are held, and how
// a held value withholds its container.

import type { ClientGatewayEvent } from "@fluxiq/contracts/client-gateway";
import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { fakeKioskClient } from "../../../tests/fake-client.ts";
import { kioskEnvironment, kioskNode } from "../../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../../../views/index.ts";
import { EnvironmentFoundValues, environmentModelLens, environmentProjectedValue, environmentRecordLike, environmentScreenedValue, EnvironmentSeenValues, environmentTextHoldsRecordKeys } from "../index.ts";

const lens = environmentModelLens(kioskEnvironment);
const VALUE_WITHHELD = `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment.value_withheld)`;

describe("the kiosk's lens", () => {
  it("reads which attributes are shown, and the words the kiosk itself gives the model", () => {
    expect(lens.shown).toEqual(["role", "text", "value"]);
    expect([...lens.hiddenKeys]).toEqual(["handle", "path", "area", "pin"]);
    expect(lens.ownWords.has("screen")).toBe(true);
    expect(lens.ownWords.has("tap")).toBe(true);
  });

  it("finds a record's or an attribute's key written in text in any quoting, and not a word inside a value", () => {
    for (const text of ["{\"attributes\":{}}", "{'Attributes': {}}", "{\\\"attributes\\\":{}}", "{`ATTRS`=1}", "{ attributes : 1 }", "a, attributes= b"]) expect(environmentTextHoldsRecordKeys(lens, text)).toBe(true);
    expect(environmentTextHoldsRecordKeys(lens, "{\"text\":\"Pay\",\"handle\":\"x\"}")).toBe(true);
    expect(environmentTextHoldsRecordKeys(lens, "{'TEXT': 'Pay', 'Path': 'x'}")).toBe(true);
    // One declared key, or two the model is shown, or a name inside a quoted value: not a record.
    for (const text of ["{\"handle\":\"x\"}", "{\"role\":\"button\",\"text\":\"Pay\"}", "[n1] text=\"path: x\" role=button", "the attributes of the control", "\"attributes: none\""]) expect(environmentTextHoldsRecordKeys(lens, text)).toBe(false);
  });

  it("calls an object shaped like a record when it has an attributes key in any spelling, or two declared keys with one not shown", () => {
    expect(environmentRecordLike(lens, { attrs: {} })).toBe(true);
    expect(environmentRecordLike(lens, { ATTRIBUTES: {} })).toBe(true);
    expect(environmentRecordLike(lens, { Text: "Pay", HANDLE: "x" })).toBe(true);
    expect(environmentRecordLike(lens, { role: "assistant", text: "Hello" })).toBe(false);
    expect(environmentRecordLike(lens, { $step: 1, path: "rows" })).toBe(false);
  });
});

describe("the values text is screened for", () => {
  it("holds a hidden value only when it has three letters or digits and a word the model is not shown", () => {
    const found = new EnvironmentFoundValues();
    found.show("Pay now");
    for (const value of ["on", "3", "pay", "Pay now", "ACCT-99121", 4821, true, { x: 1, y: 2 }]) found.hide(value);
    const held = found.held([]);
    const screened = environmentScreenedValue({ a: "turn on", b: "step 3", c: "Pay", d: "acct 99121 failed", e: "total 4,821.00", f: { [`k ACCT-99121`]: 1 }, g: [1, 4821] }, [held]) as JsonObject;
    expect(screened).toEqual({ a: "turn on", b: "step 3", c: "Pay", d: VALUE_WITHHELD, e: VALUE_WITHHELD, f: VALUE_WITHHELD, g: VALUE_WITHHELD });
  });

  it("keeps a client's values for as long as its session is connected, and forgets them when it leaves", () => {
    const client = fakeKioskClient();
    const listeners = new Set<(event: ClientGatewayEvent) => void>();
    const port = { ...client, onEvent: (handler: (event: ClientGatewayEvent) => void) => {
      listeners.add(handler);
      return client.onEvent(handler);
    } };
    const store = new EnvironmentViewStore(kioskEnvironment, environmentNames(kioskEnvironment), port);
    store.listen();
    const seen = new EnvironmentSeenValues(lens, store);
    client.sendView({ settled: true, nodes: [kioskNode("ref-kiosk-7781", { role: "button", text: "Pay", handle: "pay-desk-5521" }, ["pay"])] });
    const text = { ref: "about ref-kiosk-7781", handle: "about pay-desk-5521", shown: "Pay at the desk" };
    expect(environmentScreenedValue(text, seen.held())).toEqual({ ref: VALUE_WITHHELD, handle: VALUE_WITHHELD, shown: "Pay at the desk" });
    for (const handler of listeners) handler({ type: "session.disconnected", session: client.sessions()[0]! } as ClientGatewayEvent);
    expect(environmentScreenedValue(text, seen.held())).toEqual(text);
  });
});

describe("the projection by structure", () => {
  it("reads JSON inside text once, so a record encoded twice is withheld, never unwrapped", () => {
    const record = { attributes: { text: "Pay", handle: "hidden-x" } };
    const found = new EnvironmentFoundValues();
    const once = environmentProjectedValue(lens, `go ${JSON.stringify(record)} now`, found);
    expect(once).toBe("go {\"attributes\":{\"text\":\"Pay\"}} now");
    const twice = environmentProjectedValue(lens, `go ${JSON.stringify({ step: JSON.stringify(record) })} now`, found);
    expect(twice).toBe(`go ${JSON.stringify({ step: `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment.record_withheld)` })} now`);
    // JSON with nothing to withhold is left exactly as it was written.
    expect(environmentProjectedValue(lens, "keep { \"a\" : 1 } as is", found)).toBe("keep { \"a\" : 1 } as is");
  });
});
