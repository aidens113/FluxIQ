// Every request a call sends is charged, in the run's budget and in the build's purse alike, so either ends a call that keeps
// paying (t1131 finding 5). Until then a call was charged once, by how its last request ended, and a request that was sent,
// billed and lost cost nothing: a stream that kept dropping after it started was paid for without end inside one call.

import { describe, expect, it } from "vitest";
import { createAutomationStudioAnthropicProvider } from "../../anthropic/index.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmHarnessInput, type AutomationStudioLlmProvider, type AutomationStudioLlmTaskResult } from "../../harness/index.ts";
import { AutomationStudioLlmRunBudgetLedger } from "../../run-budget.ts";
import { AutomationStudioLlmBuildPurse, automationStudioLlmBuildPurseScope } from "../index.ts";

const RUN = "run.charged";
const MODEL = "claude-sonnet-5-5";
/** What one reply that starts and drops costs: 90,000 input tokens, nearly all cached, and what little arrived. */
const DROPPED_USD = (400 * 2 + 89_600 * 0.1 + 10 * 10) / 1_000_000;

/** The real adapter over a stream that begins a reply and drops it, or whatever `send` does instead. */
function anthropic(send: (ask: number) => Promise<Response>): { provider: AutomationStudioLlmProvider; asked(): number } {
  let asked = 0;
  const provider = createAutomationStudioAnthropicProvider({
    secretReference: { kind: "secret_reference", id: "secret:anthropic" }, resolveSecret: async () => "test-secret", model: MODEL,
    fetchImpl: async (_url, init) => {
      asked += 1;
      return await Promise.race([send(asked), new Promise<never>((_resolve, reject) => { init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))); })]);
    }
  });
  return { provider, asked: () => asked };
}

async function dropped(): Promise<Response> {
  const events = [
    { type: "message_start", message: { type: "message", role: "assistant", model: MODEL, content: [], stop_reason: null, usage: { input_tokens: 400, output_tokens: 1, cache_read_input_tokens: 89_600, cache_creation_input_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "z".repeat(30) } }
  ];
  return new Response(new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
      setTimeout(() => controller.error(new TypeError("terminated")), 1);
    }
  }), { headers: { "content-type": "text/event-stream" } });
}

function ledgerOf(maxUsd: number): AutomationStudioLlmRunBudgetLedger {
  return new AutomationStudioLlmRunBudgetLedger({ maxTotalTokensPerRun: 100_000_000, maxOutputTokensPerRun: 100_000_000, maxEstimatedCostUsdPerRun: maxUsd });
}

function harness(requestId: string, provider: AutomationStudioLlmProvider, input: Partial<AutomationStudioLlmHarnessInput> = {}): Promise<AutomationStudioLlmTaskResult> {
  return runAutomationStudioLlmHarness({
    taskKind: "runtime_diagnosis", projectId: "project.llm", flowId: "flow.checkout", runId: RUN, requestId, instructions: [], provider,
    tokenLimits: { maxInputTokens: 8_000, maxOutputTokens: 500, maxTotalTokens: 8_500 }, maxEstimatedCostUsd: 0.1,
    providerRetry: { wait: async () => undefined },
    ...input
  });
}

const errorsOf = (result: AutomationStudioLlmTaskResult): string[] => result.diagnostics.filter((diagnostic) => diagnostic.severity === "error").map((diagnostic) => diagnostic.code);

describe("a call whose replies keep starting and dropping", () => {
  it("t1131 finding 5: is ended by the build's purse, each reply charged what it was measured at", async () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 0.06 });
    const { provider, asked } = anthropic(dropped);
    const result = await automationStudioLlmBuildPurseScope(purse, () => harness("request.dropped", provider));

    expect(asked()).toBeGreaterThan(3);
    expect(asked()).toBeLessThan(7);
    expect(purse.spentUsd()).toBeCloseTo(DROPPED_USD * asked(), 9);
    expect(purse.pendingUsd()).toBe(0);
    expect(purse.refusal).toMatchObject({ code: "llm_budget.run_cost_limit" });
    // It ends as the budget it is, with the fault it met beside it and never in its place.
    expect(errorsOf(result)).toEqual(["llm_budget.run_cost_limit"]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain("llm.provider_network_error");
    expect(result.providerRetry).toMatchObject({ stop: "budget" });
  });

  it("t1131 finding 5: is ended by the run's budget the same way, with a line for each", async () => {
    const ledger = ledgerOf(0.06);
    const { provider, asked } = anthropic(dropped);
    const result = await harness("request.dropped", provider, { runBudget: ledger });

    expect(asked()).toBeGreaterThan(3);
    expect(asked()).toBeLessThan(7);
    expect(errorsOf(result)).toEqual(["llm_budget.run_cost_limit"]);
    expect(ledger.snapshot(RUN)).toMatchObject({ calls: asked(), pendingCalls: 0 });
    expect(ledger.snapshot(RUN).estimatedCostUsd).toBeCloseTo(DROPPED_USD * asked(), 9);
    expect(ledger.callRecords(RUN).calls.map((call) => call.requestId)).toEqual(Array.from({ length: asked() }, (_each, at) => (at === 0 ? "request.dropped" : `request.dropped.ask${at + 1}`)));
    // The receipt is one a later ledger takes back whole.
    const again = ledgerOf(1);
    expect(again.restore(RUN, { costAccounting: ledger.snapshot(RUN), providerCalls: ledger.callRecords(RUN).calls, providerCallsOmitted: 0 })).toBe(true);
  });

  it("t1131 finding 5: charges the ones it lost and the one that answered", async () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const ledger = ledgerOf(1);
    const answer = { response: { kind: "diagnosis", summary: "ok" }, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, estimatedCostUsd: 0.002 } };
    let asked = 0;
    const { provider } = anthropic(dropped);
    const recovering: AutomationStudioLlmProvider = {
      ...provider,
      runTask: async (request, execution) => {
        asked += 1;
        return asked <= 2 ? await provider.runTask(request, execution) : answer;
      }
    };
    const result = await automationStudioLlmBuildPurseScope(purse, () => harness("request.recovered", recovering, { runBudget: ledger }));
    expect(result.ok).toBe(true);
    expect(result.usage).toEqual(answer.usage);
    for (const spent of [purse.spentUsd(), ledger.snapshot(RUN).estimatedCostUsd]) expect(spent).toBeCloseTo(DROPPED_USD * 2 + 0.002, 9);
  });

  it("t1131 finding 5: charges the one it lost once when a Stop ends its wait, and gives back what was held for the next", async () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const ledger = ledgerOf(1);
    const stop = new AbortController();
    const { provider, asked } = anthropic(dropped);
    await automationStudioLlmBuildPurseScope(purse, () => harness("request.stopped", provider, { runBudget: ledger, signal: stop.signal, providerRetry: { wait: async () => stop.abort() } }));
    expect(asked()).toBe(1);
    expect(purse.pendingUsd()).toBe(0);
    expect(ledger.snapshot(RUN)).toMatchObject({ calls: 1, pendingCalls: 0 });
    for (const spent of [purse.spentUsd(), ledger.snapshot(RUN).estimatedCostUsd]) expect(spent).toBeCloseTo(DROPPED_USD, 9);
  });
});

describe("a call that is sent and never answered", () => {
  it("t1131 finding 5: is charged what was sent each time, so the purse ends whoever keeps asking", async () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 0.02 });
    const { provider, asked } = anthropic(async () => await new Promise<Response>(() => undefined));
    let refused = 0;
    for (let call = 1; call <= 60 && refused === 0; call += 1) {
      const result = await automationStudioLlmBuildPurseScope(purse, () => harness(`request.silent.${call}`, provider, { timeoutMs: 5 }));
      if (errorsOf(result).includes("llm_budget.run_cost_limit")) refused = call;
      else expect(errorsOf(result)).toEqual(["llm.provider_timeout"]);
    }
    expect(refused).toBeGreaterThan(1);
    expect(asked()).toBe(refused - 1);
    expect(purse.spentUsd()).toBeGreaterThan(0);
  });

  it("t1131 finding 5: is charged its hold where its adapter measured nothing, whichever way it failed", async () => {
    const failures = [new Error("the custom model broke"), new TypeError("terminated")];
    for (const thrown of failures) {
      const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
      const ledger = ledgerOf(1);
      const custom: AutomationStudioLlmProvider = { metadata: { provider: "custom", model: "custom" }, estimateCostUsd: () => 0.05, runTask: async () => { throw thrown; } };
      await automationStudioLlmBuildPurseScope(purse, () => harness("request.custom", custom, { runBudget: ledger, providerRetry: { maxAttempts: 1 } }));
      expect(purse.spentUsd()).toBeCloseTo(0.05, 9);
      expect(ledger.snapshot(RUN).estimatedCostUsd).toBeCloseTo(0.05, 9);
      expect(ledger.callRecords(RUN).calls[0]?.charged).toMatchObject({ cost: "reserved" });
    }
  });
});

describe("a call that never goes out", () => {
  it("holds nothing once a wait to be ready has thrown", async () => {
    const purse = new AutomationStudioLlmBuildPurse({ ceilingUsd: 1 });
    const ledger = ledgerOf(1);
    const held: AutomationStudioLlmProvider = { metadata: { provider: "custom", model: "custom" }, estimateCostUsd: () => 0.05, whenReady: async () => { throw new Error("stopped"); }, runTask: async () => ({}) };
    await expect(automationStudioLlmBuildPurseScope(purse, () => harness("request.held", held, { runBudget: ledger }))).rejects.toThrow("stopped");
    expect(purse.pendingUsd()).toBe(0);
    expect(ledger.snapshot(RUN)).toMatchObject({ calls: 0, pendingCalls: 0 });
  });

  it("t1131 finding 12: says in its step and its wait what was thrown, and waits for a person once it is always the same", async () => {
    const custom: AutomationStudioLlmProvider = { metadata: { provider: "custom", model: "custom" }, estimateCostUsd: () => 0.001, runTask: async () => { throw new TypeError("this model is not a function"); } };
    const result = await harness("request.broken", custom);
    expect(errorsOf(result)).toEqual(["llm.provider_threw_the_same"]);
    expect(result.diagnostics.find((diagnostic) => diagnostic.code === "llm.provider_threw_the_same")?.metadata).toMatchObject({ retryable: false, providerThrow: { errorClass: "TypeError", message: "this model is not a function" } });
    expect(result.providerRetry).toMatchObject({ stop: "same_throw" });
  });
});
