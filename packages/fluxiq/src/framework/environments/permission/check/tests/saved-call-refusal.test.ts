// A saved step's parameters, with what a row or a run fills in already there,
// are ones a live call could be made with, or the step is refused before it is
// sent. The parcel lockers and a ticket kiosk; synthetic values.

import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentRecordOutput } from "../../../data/index.ts";
import { ticketData, ticketResult } from "../../../data/tests/ticket-data.ts";
import { environmentRowNode } from "../../../targets/index.ts";
import { kioskEnvironment, kioskNode } from "../../../tests/made-up-environment.ts";
import { environmentSavedCallRefusal } from "../index.ts";

const desk = defineEnvironment({
  ...kioskEnvironment,
  actions: {
    ...kioskEnvironment.actions,
    set: {
      description: "Set a ticket.",
      params: z.object({
        target: environmentNodeId(), size: z.enum(["small", "large"]), seats: z.number().int().min(1).max(8), note: z.string().optional(), rush: z.boolean().optional(),
        each: z.array(z.object({ name: z.string(), node: environmentNodeId() })).optional()
      }),
      consequences: { declaredWhen: "rush" }
    }
  }
});
const rules = environmentNodeRules(desk);
const row = kioskNode("r-1", { role: "row", text: "Harbour tour", path: "screen/1" });
const target = environmentNodeIdentityRecord(rules, row) as unknown as JsonObject;
const rowNode = environmentRowNode(rules, row) as unknown as JsonObject;
const given = (over: JsonObject = {}): JsonObject => ({ target, size: "small", seats: 2, ...over });
const refusal = (over: JsonObject = {}, step?: { declared: unknown }) => environmentSavedCallRefusal(desk, "set", given(over), step);

describe("environmentSavedCallRefusal", () => {
  it("lets by what a live call could be made with, a target saved or given by its row as a live call's id", () => {
    for (const over of [{}, { target: rowNode }, { note: "by the window", each: [{ name: "a", node: target }, { name: "b", node: rowNode }] }, { seats: 8, size: "large", rush: false }]) expect([over, refusal(over as JsonObject)]).toEqual([over, undefined]);
  });

  it("refuses every value the action's own schema refuses of a live call, whatever the node's published type would let by", () => {
    for (const [over, where] of [
      [{ size: "medium" }, "size"], [{ seats: 0 }, "seats"], [{ seats: 9 }, "seats"], [{ seats: 2.5 }, "seats"], [{ seats: "2" }, "seats"], [{ note: 4 }, "note"], [{ note: null }, "note"],
      [{ each: [{ name: 4, node: target }] }, "each.0.name"], [{ each: [{ name: "a" }] }, "each.0.node"], [{ each: { name: "a", node: target } }, "each"], [{ rush: "yes" }, "rush"],
      [{ target: "Harbour tour" , seats: 0 }, "seats"], [{ target: 4 }, "target"], [{ target: null }, "target"], [{ target: { text: "Harbour tour" } }, "target"]
    ] as [JsonObject, string][]) {
      const refused = refusal(over);
      expect([over, refused?.code]).toEqual([over, "environment.invalid_params"]);
      expect(refused!.message).toContain(where);
    }
  });

  it("refuses a step with a parameter missing, or one the action does not have", () => {
    const { size: _size, ...without } = given();
    expect(environmentSavedCallRefusal(desk, "set", without)).toMatchObject({ code: "environment.invalid_params", message: expect.stringContaining("size") });
    expect(refusal({ extra: 4 })).toMatchObject({ code: "environment.invalid_params", message: expect.stringContaining("extra: not a parameter") });
  });

  it("holds a step to what its action must declare, where what it declares is given", () => {
    expect(refusal({ rush: true }, { declared: undefined })).toMatchObject({ code: "environment.consequences_undeclared" });
    expect(refusal({ rush: true }, { declared: [] })).toBeUndefined();
    expect(refusal({ rush: true })).toBeUndefined();
    expect(refusal({ rush: "true" }, { declared: [] })).toMatchObject({ code: "environment.invalid_params" });
  });

  it("takes the record output Core keeps on a read for no parameter of it, and refuses an action the environment does not have", () => {
    const recordOutput = environmentRecordOutput("kiosk.read", ticketData(ticketResult(2))) as unknown as JsonObject;
    expect(environmentSavedCallRefusal(desk, "read", { recordOutput })).toBeUndefined();
    expect(environmentSavedCallRefusal(desk, "read", {})).toBeUndefined();
    for (const name of ["shout", "constructor"]) expect(environmentSavedCallRefusal(desk, name, {})).toMatchObject({ code: "environment.unknown_action" });
  });

  it("says which parameter is wrong and never what it held", () => {
    const refused = JSON.stringify(refusal({ size: "hidden-4471", note: { hidden: "hidden-4471" }, each: ["hidden-4471"] }));
    expect(refused).not.toContain("hidden-4471");
  });
});
