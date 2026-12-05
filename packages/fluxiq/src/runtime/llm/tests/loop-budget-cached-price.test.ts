import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS, automationStudioLlmEvidenceLoopRemaining } from "../loop-budget.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID, runAutomationStudioLlmEvidenceLoop, type AutomationStudioLlmEvidenceTool } from "../evidence-loop.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider } from "../harness/index.ts";
import { createAutomationStudioAnthropicProvider } from "../anthropic/index.ts";
import { automationStudioAnthropicUsage, estimateAutomationStudioAnthropicCostUsd } from "../../models/providers/anthropic/index.ts";

// The count of decisions left prices coming decisions from what is cached (t1146).
//
// The live run these figures are from (owing-list, 2026-12-04, on Sonnet 5.5 with $0.25): its first two decisions each
// wrote the request's prefix to the cache (16,439 and 17,252 tokens, $0.0508 and $0.0552) and every later one read it
// ($0.0136-0.0267). At its second decision $0.1992 was left. The count reserved that decision at its worst case and
// counted the rest at the average so far, the cache write included, and said three: the wrap-up began there, when about
// ten decisions reading the cache would have fitted.

const SONNET = "claude-sonnet-5-5" as const;
/** The live run's first decision, as Anthropic reported it in `message_start`. */
const FIRST = { input_tokens: 3_927, cache_creation_input_tokens: 16_439, cache_read_input_tokens: 0, output_tokens: 182 };
/** Its first decision's whole input and its cost. */
const FIRST_INPUT = FIRST.input_tokens + FIRST.cache_creation_input_tokens;
const FIRST_COST = estimateAutomationStudioAnthropicCostUsd(FIRST_INPUT, FIRST.output_tokens, 0, SONNET, FIRST.cache_creation_input_tokens);

/** Core's own Sonnet provider, for its prices only: nothing is sent. */
const sonnet = createAutomationStudioAnthropicProvider({
  secretReference: { kind: "secret_reference", id: "secret:loop-budget-cached-price" },
  model: SONNET,
  resolveSecret: async () => { throw new Error("No call is made."); }
});

describe("the decisions a run has left, priced from what is cached", () => {
  it("counts the live run's second decision as about ten, not three, while the next is still reserved at its worst case", () => {
    expect(FIRST_COST).toBeCloseTo(0.0507715, 7);
    // Its worst case, as the purse holds a decision: every input token written to the cache, the reply at its reserve
    // (here the reply so far, which reproduces the count the run was shown).
    const worstUsd = sonnet.estimateCostUsd!({ inputTokens: FIRST_INPUT, outputTokens: FIRST.output_tokens });
    // What a decision costs now: the prefix the first one wrote read from the cache, the rest new input, the reply as seen.
    const decisionUsd = sonnet.estimateCostUsd!({ inputTokens: FIRST_INPUT, outputTokens: FIRST.output_tokens, cacheHitInputTokens: FIRST.cache_creation_input_tokens });
    expect(decisionUsd).toBeCloseTo((3_927 * 2 + 16_439 * 0.1 + 182 * 10) / 1_000_000, 9);
    const spent = { decisions: 1, reportedDecisions: 1, totalTokens: FIRST_INPUT + FIRST.output_tokens, estimatedCostUsd: FIRST_COST, elapsedMs: 0, nextDecisionCostUsd: worstUsd };
    const purse = { ceilingUsd: 0.25, spentUsd: FIRST_COST, pendingUsd: 0, keptBackUsd: 0 };

    // Without the cached price, the count the run was shown.
    expect(automationStudioLlmEvidenceLoopRemaining({ maxCostUsd: 0.25 }, { ...spent, purse })).toMatchObject({ decisionsLeft: 3, costLeftUsd: 0.1992 });

    const left = automationStudioLlmEvidenceLoopRemaining({ maxCostUsd: 0.25 }, { ...spent, purse: { ...purse, decisionUsd } });
    // The next at its worst case, every one after it at what reading the cache costs.
    expect(left.decisionsLeft).toBe(1 + Math.floor((0.25 - FIRST_COST - worstUsd + 1e-9) / decisionUsd));
    expect(left.decisionsLeft).toBeGreaterThanOrEqual(10);
    expect(left.decisionsLeft).toBeGreaterThan(AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS);
  });

  it("still reserves the next decision at its worst case: money short of it counts one, and the purse decides", () => {
    const worstUsd = 0.09;
    const left = automationStudioLlmEvidenceLoopRemaining({ maxCostUsd: 0.25 }, {
      decisions: 1, reportedDecisions: 1, totalTokens: 1, estimatedCostUsd: 0.17, elapsedMs: 0, nextDecisionCostUsd: worstUsd,
      purse: { ceilingUsd: 0.25, spentUsd: 0.17, pendingUsd: 0, keptBackUsd: 0, decisionUsd: 0.001 }
    });
    expect(left.decisionsLeft).toBe(1);
  });

  it("tells a loop run through the real harness, on the live run's usage, that it has room to work", async () => {
    // A provider at Sonnet's own prices, answering with the live run's reported usage: the first decision looks, writing
    // the cache; the second completes.
    const answers = [{ kind: "tool_call", callId: "call.1", toolId: "inspect", input: {} }, { kind: "complete", result: {} }];
    let asked = 0;
    const llm: AutomationStudioLlmProvider = {
      metadata: { provider: "anthropic", model: SONNET },
      estimateCostUsd: (tokens) => sonnet.estimateCostUsd!(tokens),
      runTask: async () => {
        const decision = answers[asked]!;
        asked += 1;
        return { response: { kind: "evidence_tool_decision", summary: "Next.", decision }, usage: automationStudioAnthropicUsage(FIRST, SONNET)! };
      }
    };
    const told: Array<Record<string, unknown>> = [];
    const look: AutomationStudioLlmEvidenceTool = { toolId: "inspect", description: "Look.", inputSchema: { type: "object" }, effect: "observe" };
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [look], completionSchema: { type: "object" }, propagateDecisionErrors: true,
      budget: { maxCostUsd: 0.25 },
      executeTool: async () => ({ text: "seen" }),
      decide: async ({ iteration, tools, evidence, decisionSchema, canComplete }) => {
        const budget = evidence.find((entry) => entry.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_BUDGET_TOOL_ID);
        if (budget) told.push(budget.value as Record<string, unknown>);
        const decision = await runAutomationStudioLlmHarness({
          taskKind: "evidence_tool_decision", projectId: "project.one", flowId: "flow.one", instructions: [],
          evidenceLoop: { iteration, tools, evidence: evidence.map((item) => ({ ...item })), decisionSchema, completionSchema: { type: "object" }, canComplete },
          provider: llm, tokenLimits: { maxInputTokens: 992_000, maxOutputTokens: 8_000, maxTotalTokens: 1_000_000 }, expectedOutput: "evidence_tool_decision", deniedEvidenceKeys: []
        });
        if (!decision.ok || decision.response?.kind !== "evidence_tool_decision") throw new Error(`decision failed: ${decision.diagnostics.map((item) => item.code).join(",")}`);
        return { ...decision.response.decision, ...(decision.usage ? { usage: decision.usage } : {}) };
      }
    });

    expect(result.ok).toBe(true);
    expect(asked).toBe(2);
    // The usage carried what the first decision wrote to the cache, all the way into the loop's accounting.
    expect(result.accounting.cacheWriteInputTokens).toBe(2 * FIRST.cache_creation_input_tokens);
    // The second decision was told what $0.1992 buys when the cache is read, not three decisions and the wrap-up.
    const second = told.at(-1)!;
    expect(second.costLeftUsd).toBe(0.1992);
    expect(second.decisionsLeft as number).toBeGreaterThan(AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_WRAP_UP_DECISIONS);
    expect(second.decisionsLeft as number).toBeGreaterThanOrEqual(8);
  });
});
