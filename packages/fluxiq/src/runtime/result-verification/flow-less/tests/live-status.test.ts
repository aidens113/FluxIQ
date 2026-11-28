import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub, runWithAutomationStudioActivity } from "../../../automation-activity/index.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider } from "../../../llm/index.ts";
import { automationStudioFlowLessJudge } from "../judge.ts";

// The Flow-less judge says what it waits on before its call and ends the wait after it (t1099).
let seen: ClientGatewayActivity[] = [];
let calls = 0;
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  seen = [];
  calls = 0;
  unsubscribe = automationStudioActivityHub.subscribe((event) => seen.push(event));
});
afterEach(() => unsubscribe());

const USAGE = { inputTokens: 900, outputTokens: 60, totalTokens: 960, estimatedCostUsd: 0.001 };
const provider: AutomationStudioLlmProvider = {
  metadata: { provider: "mock", model: "debug-model" },
  estimateCostUsd: () => 0.001,
  runTask: async () => {
    calls += 1;
    return { response: { kind: "diagnosis", summary: "The result needs another check — one observation is missing.", diagnosis: { answersRequest: "unknown", observed: "No view shows it." } }, usage: USAGE } as Awaited<ReturnType<AutomationStudioLlmProvider["runTask"]>>;
  }
};

describe("the Flow-less judge's live status", () => {
  it("ends the real wait and publishes the returned message once without changing its verdict", async () => {
    const result = await runWithAutomationStudioActivity({ kind: "run", id: "r1", projectId: "p1" }, () => automationStudioFlowLessJudge({
      summary: { instructions: "List the open bookings.", rows: { totalRows: 0, truncated: false, columns: [], rows: [] }, acts: [], answerText: "None.", endView: { after: "end", view: { lines: [] } }, witnesses: {} },
      provider, run: runAutomationStudioLlmHarness, projectId: "p1", flowId: "f1", deniedEvidenceKeys: ["rawMarkup"]
    }));
    const status = seen.filter((event) => event.detail === undefined);
    expect(status.map((event) => event.status?.role ?? null)).toEqual(["result_check", null]);
    expect(status.every((event) => event.phase === "verifying")).toBe(true);
    expect(seen.filter((event) => event.detail?.kind === "thought").map((event) => event.detail?.text)).toEqual(["The result needs another check, one observation is missing."]);
    expect(result.verdict).toBe("unsure");
    expect(calls).toBe(1);
  });
});
