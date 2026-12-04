// A read's complete captured rows are kept off the enumerable output fields (`engine/automation/records/capture.ts`),
// so no model or trace view copies them. The act gate still has to see them: a read that kept rows is not empty.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../llm/index.ts";
import { automationStudioAttemptActAnswerRead } from "../index.ts";

function readWith(outputs: JsonObject): AutomationStudioLlmEvidenceToolExecutionResult {
  return { kind: "llm_evidence_tool_execution", evidence: { ok: true, status: "succeeded" }, effectApplied: false, resultCode: "domain.read.ok", outputs, draft: { actionId: "domain.output.read", effect: "observe", proposes: false } } as unknown as AutomationStudioLlmEvidenceToolExecutionResult;
}

describe("the rows a read answer carries", () => {
  it("reads the captured rows kept off the enumerable fields", () => {
    const outputs: JsonObject = {};
    Object.defineProperty(outputs, "records", { value: [{ title: "Lamp" }, { title: "Desk" }], enumerable: false, configurable: true });
    expect(automationStudioAttemptActAnswerRead(readWith(outputs)).reads).toEqual([[{ title: "Lamp" }, { title: "Desk" }]]);
  });

  it("still reads rows under an ordinary output port, once each", () => {
    const outputs: JsonObject = { rows: [{ title: "Lamp" }] };
    expect(automationStudioAttemptActAnswerRead(readWith(outputs)).reads).toEqual([[{ title: "Lamp" }]]);
  });
});

describe("the classes a step states it ran with", () => {
  it("are read where it states a list, and are nothing where it states none", () => {
    const ran = (ranWith: JsonObject) => automationStudioAttemptActAnswerRead({ ...readWith({}), draft: { actionId: "domain.output.press", effect: "mutate", proposes: true, ranWith } }).consequences;
    expect(ran({ parameters: {}, consequences: ["move_money", 7] })).toEqual(["move_money"]);
    expect(ran({ parameters: {}, consequences: [] })).toEqual([]);
    expect(ran({ parameters: {} })).toBeUndefined();
  });
});
