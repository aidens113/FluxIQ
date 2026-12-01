import { describe, expect, it } from "vitest";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { KIOSK_RULES } from "../../tests/kiosk-rules.ts";
import { environmentNodeRules, environmentNodeWeightedAttributes } from "../index.ts";

describe("environmentNodeRules", () => {
  it("reads the id, attributes and identity of a defined environment", () => {
    const environment = defineEnvironment({
      id: "ledger",
      title: "Ledger",
      runtime: "ledger",
      attributes: { kind: { weight: 1 }, label: { weight: 3 } },
      identity: { idFrom: ["kind", "label"], sameNodeAt: 0.7 },
      actions: {},
      guidance: { instructions: "Work through the ledger." }
    });
    const rules = environmentNodeRules(environment);
    expect(rules).toEqual({ environmentId: "ledger", attributes: environment.attributes, identity: environment.identity });
  });
});

describe("environmentNodeWeightedAttributes", () => {
  it("lists only attributes with a weight above 0, in declared order", () => {
    expect(environmentNodeWeightedAttributes(KIOSK_RULES.attributes).map((entry) => [entry.name, entry.weight])).toEqual([
      ["handle", 26], ["role", 10], ["text", 24], ["value", 6], ["path", 13], ["area", 8], ["tags", 5], ["traits", 6], ["count", 4]
    ]);
  });
});
