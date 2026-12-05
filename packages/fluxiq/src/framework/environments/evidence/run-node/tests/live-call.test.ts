import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { busyKiosk, busyScreen, idOn, reads } from "./busy-kiosk.ts";

function answerWith(payload: JsonObject, status: "succeeded" | "failed" = "succeeded"): () => EnvironmentClientOutcome {
  return () => ({ status: "answered", result: { commandId: "command", status, payload } });
}

describe("confirmation facts in live-call evidence", () => {
  it("surfaces non-empty facts from a succeeded client reply when the view resets or drops the target", async () => {
    const kiosk = busyKiosk();
    const paged: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "r-list", attributes: { role: "list", text: "Readings" }, children: [{ ref: "r-old", attributes: { role: "row", text: "Reading 1", value: "0 AU" }, actions: ["tap"] }] }
      ]
    };
    const reset: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "r-list", attributes: { role: "list", text: "Readings" }, children: [{ ref: "r-new", attributes: { role: "row", text: "Reading 30", value: "0 AU" }, actions: ["tap"] }] }
      ]
    };
    kiosk.client.sendView(paged);
    const oldId = idOn(await kiosk.open(), '"Reading 1"');
    kiosk.answers(answerWith({ view: reset as unknown as JsonObject, facts: { reading: 1, offset: 0.015, settled: true, cleared: null } }));
    const res = await kiosk.run("kiosk.tap", { target: oldId });
    expect(res.resultCode).toBe("kiosk.tap.done");
    expect(res.evidence.view).not.toContain("Reading 1");
    expect(res.evidence.facts).toEqual({ reading: 1, offset: 0.015, settled: true, cleared: null });
  });

  it("omits empty facts and facts on failed replies", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    const empties: JsonValue[] = [{}, [], "", "   ", null, { ref: "r-only" }];
    for (const [index, empty] of empties.entries()) {
      kiosk.answers(answerWith({
        view: busyScreen({ change: { "r-pay": reads({ text: `Pay ${index}` }) } }) as unknown as JsonObject,
        facts: empty
      }));
      const res = await kiosk.run("kiosk.tap", { target: amount });
      expect(res.evidence).not.toHaveProperty("facts");
    }
    kiosk.answers(() => ({
      status: "answered",
      result: {
        commandId: "command",
        status: "failed",
        error: "kiosk.rejected",
        failure: { category: "action_failed", code: "kiosk.rejected", retryable: false, stage: "execution" },
        payload: { view: busyScreen() as unknown as JsonObject, facts: { reading: 1 } }
      }
    }));
    const failed = await kiosk.run("kiosk.tap", { target: amount });
    expect(failed.evidence).not.toHaveProperty("facts");
  });

  it("screens held secrets, secret inputs, card/credential shapes, refs and unshown node attributes out of facts", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pin = idOn(await kiosk.open(), '"PIN"');
    const hiddenNode: EnvironmentNode = {
      ref: "r-secret-row",
      attributes: { role: "row", text: "Reading 1", handle: "secret-handle", path: "screen/secret", pin: "secret-pin-99" },
      secret: ["pin"]
    };
    const replyView: EnvironmentView = {
      settled: true,
      nodes: [
        ...busyScreen({ seconds: 58 }).nodes,
        { ref: "r-pin-num", attributes: { role: "field", text: "Code", pin: 987654 }, secret: ["pin"] }
      ]
    };
    kiosk.answers(answerWith({
      view: replyView as unknown as JsonObject,
      facts: {
        ref: "r-dropped",
        entered: "typed-secret-42",
        repeatedPin: "secret-pin-99",
        numericSecret: 987654,
        card: "Card 4532 0151 1283 0366 ok",
        token: "sk-4f9c2e7b1a6d3058e2c4b7a9d1f6e3c0",
        node: hiddenNode as unknown as JsonValue,
        safe: { reading: 1, offset: 0.015 }
      }
    }));
    const res = await kiosk.run("kiosk.type", { target: pin, text: "typed-secret-42" });
    const facts = res.evidence.facts as JsonObject;
    expect(facts).toBeDefined();
    expect(facts).not.toHaveProperty("ref");
    expect(facts.entered).toBe("[withheld]");
    expect(facts.repeatedPin).toBe("[withheld]");
    expect(facts.numericSecret).toBe("[withheld]");
    expect(String(facts.card)).not.toContain("4532");
    expect(String(facts.token)).not.toContain("sk-4f9c");
    expect(facts.safe).toEqual({ reading: 1, offset: 0.015 });
    const serialized = JSON.stringify(facts);
    expect(serialized).not.toContain("secret-pin-99");
    expect(serialized).not.toContain("typed-secret-42");
    expect(serialized).not.toContain("secret-handle");
    expect(serialized).not.toContain("screen/secret");
    expect(serialized).not.toContain("r-secret-row");
    expect(serialized).toContain("Reading 1");
  });
});
