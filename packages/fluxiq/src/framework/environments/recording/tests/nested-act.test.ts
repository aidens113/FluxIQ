// A recorded act whose nodes stand below the top level of its parameters: each is
// saved as its identity record there, and nothing put into a secret one is kept.

import { defineEnvironment, environmentNodeId, z, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentRecordedAct } from "../index.ts";

const filling = defineEnvironment({
  ...kioskEnvironment,
  actions: {
    ...kioskEnvironment.actions,
    fill: {
      description: "Fill fields, then press the control beside them.",
      params: z.object({
        fields: z.array(z.object({ node: environmentNodeId(), text: z.string(), keys: z.array(z.string()).optional(), clear: z.boolean().optional() })),
        next: z.object({ control: environmentNodeId(), times: z.number().optional() }).optional(),
        note: z.string().optional(),
        "a.b": z.string().optional()
      })
    }
  },
  recording: { filled: (event) => ({ action: "fill", params: event.payload ?? {} }) }
});
const rules = environmentNodeRules(filling);
const pin = kioskNode("r-pin", { role: "field", text: "PIN", handle: "pin" }, ["type"], { secret: ["pin"] });
const amount = kioskNode("r-amount", { role: "field", text: "Amount", handle: "amount" }, ["type"]);
const pay = kioskNode("r-pay", { role: "button", text: "Pay", handle: "pay" }, ["tap"]);
const json = (node: EnvironmentNode) => node as unknown as JsonObject;
const recorded = (payload: JsonObject) => environmentRecordedAct(filling, rules, { eventType: "filled", payload });
const record = (node: EnvironmentNode) => ({ attributes: node.attributes });

describe("a recorded act with nodes below its top level", () => {
  it("is saved with each as its identity record there, and what was typed into plain ones kept", () => {
    const act = recorded({ fields: [{ node: json(amount), text: "12.50" }], next: { control: json(pay), times: 2 }, note: "twice" });
    expect(act).toEqual({ action: "fill", parameters: { fields: [{ node: record(amount), text: "12.50" }], next: { control: record(pay), times: 2 }, note: "twice" } });
    expect(JSON.stringify(act)).not.toContain("r-amount");
  });

  it("keeps no value beside a secret target, wherever either stands, each withheld in its place", () => {
    const act = recorded({ fields: [{ node: json(amount), text: "12.50" }, { node: json(pin), text: "4821", keys: ["4821"], clear: true }], next: { control: json(pay), times: 4821 }, note: "pin 4821", "a.b": "4821" });
    expect(JSON.stringify(act)).not.toMatch(/4821|12\.50/u);
    expect(act?.parameters).toEqual({
      fields: [{ node: record(amount), text: { $state: { path: "fields_0_text" } } }, { node: record(pin), text: { $state: { path: "fields_1_text" } }, keys: { $state: { path: "fields_1_keys" } }, clear: true }],
      next: { control: record(pay), times: { $state: { path: "next_times" } } },
      note: { $state: { path: "note" } },
      "a.b": { $state: { path: "a_b" } }
    });
  });

  it("names the one value put into a target with one secret for that secret", () => {
    expect(recorded({ fields: [{ node: json(pin), text: "4821" }] })?.parameters).toEqual({ fields: [{ node: record(pin), text: { $state: { path: "pin" } } }] });
  });

  it("is no act where a node belongs and none stands, or where what holds them is another kind", () => {
    for (const payload of [{ fields: [{ node: "n1", text: "x" }] }, { fields: { node: json(pin) } }, { fields: "n1" }, { fields: [], next: { handle: "n1" } }] as JsonObject[]) expect(recorded(payload)).toBeNull();
  });
});
