import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import type { AutomationStudioFlowInstruction } from "../../../../../flows/authoring/model/index.ts";
import { automationStudioActivityHub, runWithAutomationStudioActivity } from "../../../../automation-activity/index.ts";
import type { AutomationStudioLlmProvider } from "../../../../llm/index.ts";
import { REQUEST_WORDS_REQUEST_TWO_EXCLUSIONS, requestWordsRunSummary } from "../../../request-rows/tests/request-words-fixture.ts";
import { verifyAutomationStudioRunResult } from "../../../verify.ts";

// These cases exercise publication after an actual scripted judge reply,
// independently of deterministic facts that may settle a different run first.
vi.mock("../../../computed-facts/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../computed-facts/index.ts")>()),
  automationStudioResultComputedFacts: () => []
}));

let seen: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

const instruction: AutomationStudioFlowInstruction = {
  schemaVersion: "0.1", instructionId: "instruction.one", title: "Requested records", body: REQUEST_WORDS_REQUEST_TWO_EXCLUSIONS,
  scope: { kind: "flow", projectId: "project.one", flowId: "flow.one" }, priority: 1, status: "active", requirement: "required", createdAt: 1, updatedAt: 1
};
const verify = (provider?: AutomationStudioLlmProvider) => runWithAutomationStudioActivity({ kind: "run", id: "run.one", projectId: "project.one" }, () => verifyAutomationStudioRunResult({
  projectId: "project.one", flowId: "flow.one", runId: "run.one", summary: requestWordsRunSummary(), instructions: [instruction], deniedEvidenceKeys: [], ...(provider ? { provider } : {})
}));

describe("the result judge's human message", () => {
  for (const summary of ["Everything is finished — I have checked it.", "-----BEGIN PRIVATE KEY----- source"] as const) {
    it(`publishes only screened wording while retaining the structured unsure verdict: ${summary.startsWith("Everything") ? "ordinary message" : "private message"}`, async () => {
      const response = { kind: "diagnosis" as const, diagnosis: { answersRequest: "unknown" as const, observed: "An observation is missing." }, summary };
      const original = structuredClone(response);
      const runTask = vi.fn(async () => ({ response, usage: { inputTokens: 900, outputTokens: 60, totalTokens: 960, estimatedCostUsd: 0.001 } }));
      const report = await verify({ metadata: { provider: "mock", model: "synthetic-model" }, estimateCostUsd: () => 0.001, runTask });
      expect(runTask).toHaveBeenCalledTimes(2);
      expect(report.outcome).toMatchObject({ performed: true, verdict: "unsure" });
      const narration = seen.filter((event) => event.detail?.kind === "thought");
      expect(narration.map((event) => event.detail?.text)).toEqual(summary.startsWith("Everything") ? Array(2).fill("Everything is finished, I have checked it.") : []);
      expect(seen.at(-1)?.detail).toMatchObject({ kind: "check", status: "failed" });
      expect(response).toEqual(original);
    });
  }

  it("keeps the no-model fallback without inventing a message", async () => {
    const report = await verify();
    expect(report.outcome).toMatchObject({ performed: false, code: "core.result.no_model_available" });
    expect(seen.some((event) => event.detail?.kind === "thought")).toBe(false);
  });
});
