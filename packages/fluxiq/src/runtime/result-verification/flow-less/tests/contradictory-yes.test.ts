import { afterEach, describe, expect, it, vi } from "vitest";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../llm/index.ts";
import { automationStudioFlowLessJudge } from "../judge.ts";
import type { AutomationStudioFlowLessSummary } from "../types.ts";

const SUMMARY: AutomationStudioFlowLessSummary = {
  instructions: "List every catalogue title with its shelf.",
  rows: {
    totalRows: 2,
    truncated: false,
    columns: [{ id: "title", label: "title" }, { id: "shelf", label: "shelf" }],
    rows: [{ title: "Persuasion", shelf: "North 4" }, { title: "Emma", shelf: "North 4" }]
  },
  acts: []
};

const USAGE = { inputTokens: 400, outputTokens: 50, totalTokens: 450, estimatedCostUsd: 0.001 };

function scriptedJudge(diagnosis: Record<string, unknown>) {
  const seen: AutomationStudioLlmTaskRequest[] = [];
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "mock", model: "claude-haiku-5-5" },
    estimateCostUsd: () => 0.001,
    runTask: async (request) => {
      seen.push(request);
      return { response: { kind: "diagnosis", summary: "Judged.", diagnosis }, usage: USAGE } as Awaited<ReturnType<AutomationStudioLlmProvider["runTask"]>>;
    }
  };
  return { provider, seen };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("contradictory judge verdict with patchNeeded: true and answersRequest: 'yes'", () => {
  it("normalizes answersRequest 'yes' + patchNeeded: true + defects: [] to unsure instead of yes", async () => {
    const { provider, seen } = scriptedJudge({
      answersRequest: "yes",
      observed: "All two titles were returned.",
      expected: "Every matching title with shelf.",
      changed: "Re-read second section.",
      patchNeeded: true,
      defects: [],
      checked: [{ row: "Persuasion", column: "title", value: "Persuasion" }],
      answerRecords: { asked: true, siteShows: 2 }
    });
    const judged = await automationStudioFlowLessJudge({
      summary: SUMMARY,
      provider,
      run: runAutomationStudioLlmHarness,
      projectId: "project.contradiction",
      flowId: "flow.contradiction",
      deniedEvidenceKeys: []
    });
    expect(seen).toHaveLength(1);
    expect(judged.verdict).toBe("unsure");
    expect(judged.verdict).not.toBe("yes");
    expect(judged.reason).toContain("Re-read second section.");
  });
});
