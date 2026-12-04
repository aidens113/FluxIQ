// A run's llmCallMs and judgeMs (W3, t899) govern the Flow-less judge: each model call's timeout and the whole check's deadline.
import { describe, expect, it } from "vitest";
import { AutomationStudioLlmProviderError, runAutomationStudioLlmHarness, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskRequest } from "../../../llm/index.ts";
import { AutomationStudioLlmModelPacing } from "../../../models/retry/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../run-overrides/index.ts";
import { automationStudioFlowLessJudge } from "../judge.ts";
import type { AutomationStudioFlowLessSummary } from "../types.ts";

const SUMMARY = { instructions: "Book the hall for the choir.", acts: [], witnesses: [] } as unknown as AutomationStudioFlowLessSummary;

function hanging(timeouts: number[] = []): AutomationStudioLlmProvider {
  return {
    metadata: { provider: "mock", model: "debug-model" },
    estimateCostUsd: () => 0.001,
    runTask: (request: AutomationStudioLlmTaskRequest) => {
      timeouts.push(request.timeoutMs);
      return new Promise(() => {});
    }
  };
}

const judge = (provider: AutomationStudioLlmProvider, extra: { timeoutMs?: number; deadlineMs?: number; signal?: AbortSignal } = {}) => automationStudioFlowLessJudge({
  summary: SUMMARY, provider, run: runAutomationStudioLlmHarness, projectId: "project-1", flowId: "flow-1", deniedEvidenceKeys: [], ...extra
});

describe("the judge under a run's deadlines", () => {
  it("is cut off at the run's judgeMs, saying it was not judged", async () => {
    const started = Date.now();
    const result = await runWithAutomationStudioRunOverrides({ deadlines: { judgeMs: 60 } }, () => judge(hanging()));
    expect(result.verdict).toBe("not_judged");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("asks its model call under the run's llmCallMs", async () => {
    const timeouts: number[] = [];
    await runWithAutomationStudioRunOverrides({ deadlines: { llmCallMs: 9_000, judgeMs: 60 } }, () => judge(hanging(timeouts), { timeoutMs: 20_000 }));
    expect(timeouts).toEqual([9_000]);
  });

  it("lets a caller's own deadlineMs win over the run's judgeMs", async () => {
    const started = Date.now();
    await runWithAutomationStudioRunOverrides({ deadlines: { judgeMs: 600_000 } }, () => judge(hanging(), { deadlineMs: 50 }));
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("ends a judge whose provider keeps turning it away for now at the check's deadline (t1131: no count of attempts does)", async () => {
    let asked = 0;
    const busy: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "debug-model" },
      estimateCostUsd: () => 0.001,
      runTask: async () => {
        asked += 1;
        throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429);
      }
    };
    const started = Date.now();
    const result = await judge(busy, { deadlineMs: 200 });
    expect(result.verdict).toBe("not_judged");
    expect(asked).toBe(1);
    expect(Date.now() - started).toBeLessThan(900);
  });

  // A wait is not the check's time where a Stop can end it (t1131): a busy service must not turn a right result into a paid decision to check it again.
  it("leaves its waits for the model service out of its deadline where a Stop can end them", async () => {
    let asked = 0;
    const waits: number[] = [];
    const busy: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "debug-model" },
      estimateCostUsd: () => 0.001,
      runTask: async () => {
        asked += 1;
        if (asked <= 4) throw new AutomationStudioLlmProviderError("llm.provider_rate_limited", "busy", true, 429);
        return { response: { kind: "diagnosis", summary: "Judged.", diagnosis: { answersRequest: "unknown", observed: "Could not tell.", defects: [] } }, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 } };
      }
    };
    const sleep = async (ms: number): Promise<void> => {
      waits.push(ms);
      await new Promise((resolve) => { setTimeout(resolve, 120); });
    };
    const result = await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ sleep }), () => judge(busy, { deadlineMs: 200, signal: new AbortController().signal }));
    expect(result.verdict).toBe("unsure");
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it("ends at once on a Stop while it waits", async () => {
    const controller = new AbortController();
    let asked = 0;
    const silent: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "debug-model" },
      estimateCostUsd: () => 0.001,
      runTask: async () => {
        asked += 1;
        setTimeout(() => controller.abort(new Error("stopped by the person")), 20);
        throw new AutomationStudioLlmProviderError("llm.provider_timeout", "slow", true);
      }
    };
    const started = Date.now();
    await expect(judge(silent, { signal: controller.signal })).rejects.toThrow("stopped by the person");
    expect(asked).toBe(1);
    expect(Date.now() - started).toBeLessThan(900);
  });

  it("is today's call timeout without a frame", async () => {
    const timeouts: number[] = [];
    await judge(hanging(timeouts), { timeoutMs: 15_000, deadlineMs: 40 });
    expect(timeouts).toEqual([15_000]);
  });

  const DIAGNOSIS = { response: { kind: "diagnosis", summary: "Judged.", diagnosis: { answersRequest: "unknown", observed: "Could not tell.", defects: [] } }, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 } };
  const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

  /** A judge that shows its reply is on its way for `pieces` pieces of 40 ms, and then answers `last`, or says nothing more. */
  function arriving(pieces: number, last: unknown) {
    const asked = { times: 0 };
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "debug-model" },
      estimateCostUsd: () => 0.001,
      runTask: async (_request, execution) => {
        asked.times += 1;
        for (let piece = 0; piece < pieces; piece += 1) {
          execution?.progress?.();
          await pause(40);
        }
        return last === undefined ? await new Promise(() => undefined) : last;
      }
    };
    return { asked, provider };
  }

  it("t1131 finding 5: never cuts off a reply that is still arriving at its deadline, and reads it", async () => {
    const { asked, provider } = arriving(10, DIAGNOSIS);
    const result = await judge(provider, { deadlineMs: 100 });
    expect(result.verdict).toBe("unsure");
    expect(asked.times).toBe(1);
  });

  it("t1131 finding 5: asks nothing more once its deadline has passed, however the reply that was arriving came out", async () => {
    const { asked, provider } = arriving(10, { response: { kind: "diagnosis", nothing: "readable" }, usage: DIAGNOSIS.usage });
    const result = await judge(provider, { deadlineMs: 100 });
    expect(result.verdict).toBe("not_judged");
    expect(asked.times).toBe(1);
  });

  it("t1131 finding 5: a reply that falls silent past the deadline is ended by its own silence, and asked nothing more", async () => {
    const { asked, provider } = arriving(4, undefined);
    const started = Date.now();
    const result = await judge(provider, { deadlineMs: 100, timeoutMs: 600 });
    expect(result.verdict).toBe("not_judged");
    expect(asked.times).toBe(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("t1131 finding 5: one that runs out the same way at check after check is not asked for ever: the person is needed", async () => {
    const timeouts: number[] = [];
    const provider = hanging(timeouts);
    await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ sleep: async () => {} }), async () => {
      for (let check = 0; check < 5; check += 1) {
        expect((await judge(provider, { deadlineMs: 40 })).verdict).toBe("not_judged");
        await pause(20);
      }
      const told = await judge(provider, { deadlineMs: 5_000 });
      expect(told.verdict).toBe("not_judged");
      expect(told.failedCall?.diagnostics?.map((diagnostic) => diagnostic.code) ?? []).toContain("llm.provider_timed_out_the_same");
    });
    expect(timeouts).toHaveLength(5);
  });

  it("t1131 finding 5: a check that ended while it waited asked nothing, so it is not one that ran out of time", async () => {
    const timeouts: number[] = [];
    const provider = hanging(timeouts);
    const untilEnded = async (_milliseconds: number, signal?: AbortSignal): Promise<void> => await new Promise((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
    await AutomationStudioLlmModelPacing.within(new AutomationStudioLlmModelPacing({ sleep: untilEnded }), async () => {
      for (let check = 0; check < 8; check += 1) {
        const told = await judge(provider, { deadlineMs: 40 });
        expect(told.verdict).toBe("not_judged");
        expect(told.failedCall?.diagnostics?.map((diagnostic) => diagnostic.code) ?? []).not.toContain("llm.provider_timed_out_the_same");
        await pause(20);
      }
    });
    expect(timeouts).toHaveLength(1);
  });

  it("gives two concurrent runs their own judgeMs", async () => {
    const order: string[] = [];
    const slow = runWithAutomationStudioRunOverrides({ deadlines: { judgeMs: 400 } }, () => judge(hanging())).then(() => order.push("slow"));
    const quick = runWithAutomationStudioRunOverrides({ deadlines: { judgeMs: 30 } }, () => judge(hanging())).then(() => order.push("quick"));
    await Promise.all([slow, quick]);
    expect(order).toEqual(["quick", "slow"]);
  });
});
