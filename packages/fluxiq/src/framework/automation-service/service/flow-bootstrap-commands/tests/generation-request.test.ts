// What a build request must carry: the caller it is made for, and nothing that
// authorizes the model calls themselves.
import { describe, expect, it } from "vitest";
import { readAutomationStudioFlowBootstrapGenerationRequest } from "../generation/index.ts";

const CALLER = { actorUserId: "user.1", actorSessionId: "session.1" };

function input(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { projectId: "project-1", flowId: "flow-1", mode: "extend", evidenceGuided: true, caller: CALLER, ...extra };
}

describe("a Flow Bootstrap generation request", () => {
  it("reads the caller and the consequences the person allowed", () => {
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ permittedConsequences: ["send_or_publish"] }))).toMatchObject({
      mode: "extend",
      caller: CALLER,
      permittedConsequences: ["send_or_publish"]
    });
  });

  it("permits no consequence when none is named", () => {
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ mode: "create" }))).toMatchObject({ mode: "create", permittedConsequences: [] });
  });

  it("refuses a request with no caller", () => {
    expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ caller: undefined }))).toThrow(/caller/);
  });

  it("refuses the fields a grant used to carry", () => {
    expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ executionGrant: {} }))).toThrow(/unsupported fields: executionGrant/);
    expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ caller: { ...CALLER, purpose: "build_and_adapt" } }))).toThrow(/unsupported fields: purpose/);
  });

  it("reads what the chat's reading of the message cost, and refuses anything but a finite, non-negative amount", () => {
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ interpretationCostUsd: 0.0003 }))).toMatchObject({ interpretationCostUsd: 0.0003 });
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ interpretationCostUsd: 0 }))).toMatchObject({ interpretationCostUsd: 0 });
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input())).not.toHaveProperty("interpretationCostUsd");
    for (const bad of [-0.0001, Number.NaN, Number.POSITIVE_INFINITY, "0.0003", null]) {
      expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ interpretationCostUsd: bad }))).toThrow(/interpretation cost/);
    }
  });

  it("reads how many priced calls that reading was, and refuses anything but a whole, non-negative number", () => {
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ interpretationCostUsd: 0.0003, interpretationCalls: 2 }))).toMatchObject({ interpretationCostUsd: 0.0003, interpretationCalls: 2 });
    expect(readAutomationStudioFlowBootstrapGenerationRequest(input())).not.toHaveProperty("interpretationCalls");
    for (const bad of [-1, 1.5, "2", null]) {
      expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ interpretationCalls: bad }))).toThrow(/interpretation call count/);
    }
  });
});

it("answer-first is the only mode, requires evidence-guided generation, and never extends a Flow (t1114)", () => {
  expect(readAutomationStudioFlowBootstrapGenerationRequest(input())).not.toHaveProperty("authoringMode");
  expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ mode: "create", authoringMode: "answer-first" }))).toMatchObject({ mode: "create", authoringMode: "answer-first" });
  expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ mode: "create", authoringMode: "answer-first", evidenceGuided: undefined }))).toThrow(/Answer-first authoring requires/);
  expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ authoringMode: "answer-first" }))).toThrow(/does not extend a Flow/);
  for (const removed of ["candidate", "project", "legacy", "other"]) {
    expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ mode: "create", authoringMode: removed }))).toThrow(/Answer-first authoring requires/);
  }
});

it("reads humanness as a whole number from 0 to 100, 0 included, and leaves it absent when not sent", () => {
  for (const ok of [0, 1, 60, 100]) expect(readAutomationStudioFlowBootstrapGenerationRequest(input({ humanness: ok }))).toMatchObject({ humanness: ok });
  expect(readAutomationStudioFlowBootstrapGenerationRequest(input())).not.toHaveProperty("humanness");
  for (const bad of [101, -1, 1.5, "x", null, Number.NaN]) {
    expect(() => readAutomationStudioFlowBootstrapGenerationRequest(input({ humanness: bad }))).toThrow(/humanness/);
  }
});
