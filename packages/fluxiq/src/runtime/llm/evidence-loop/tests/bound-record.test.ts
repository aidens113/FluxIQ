// The step of a call that ran with its bindings resolved keeps the bindings, in what it shows and what the Flow is written from (t1144).
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioLlmEvidenceBoundRecord as boundRecord } from "../bound-record.ts";

const code = { $state: { path: "$step.d3.rows.0.code" } };
const units = { $state: { path: "units", fallback: 7 } };

describe("a call record of a call that ran with values its bindings resolved to", () => {
  it("has each binding put back where the model wrote it, in its input and in what it ran with", () => {
    const record = {
      actionId: "store.take",
      input: { node: "store.take", parameters: { code: "S-4406", count: 7, where: { shelf: "C" } }, consequences: ["modify_existing"] },
      ranWith: { node: "store.take", parameters: { code: "S-4406", count: 7, where: { shelf: "C" }, target: { attributes: { name: "S-4406" } } }, consequences: ["modify_existing"] }
    };
    const bound: JsonObject = { node: "store.take", parameters: { code, count: units, where: { shelf: "C" } }, consequences: ["modify_existing"] };
    const kept = boundRecord(record, bound);
    expect(kept.input.parameters).toEqual({ code, count: units, where: { shelf: "C" } });
    // What the host resolved on its own side stays as it answered it.
    expect(kept.ranWith?.parameters).toEqual({ code, count: units, where: { shelf: "C" }, target: { attributes: { name: "S-4406" } } });
    expect(kept.actionId).toBe("store.take");
  });

  it("puts a binding back inside a list and a record, and leaves a parameter the host's call does not hold as it is", () => {
    const record = { input: { parameters: { rows: [{ v: "a" }, { v: "b" }] } } };
    const kept = boundRecord(record, { parameters: { rows: [{ v: "a" }, { v: units }], gone: units } });
    expect(kept.input.parameters).toEqual({ rows: [{ v: "a" }, { v: units }] });
  });

  it("is the record as it was where the call held no binding", () => {
    const record = { input: { parameters: { count: 7 } } };
    expect(boundRecord(record, { parameters: { count: 7 } })).toBe(record);
  });
});
