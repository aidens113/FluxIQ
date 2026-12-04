// A model provider that stops answering is asked again, with a wait between
// asks for a fault that came back fast, until it answers or the person stops the
// loop: no count of unanswered calls ends it (t1131; it was three, as
// `llm_evidence_loop.provider_unavailable`). Nothing is said to the model about
// any of it: it made no decision to correct.
//
// Live run `run-muq05kas-058193f0` (2026-10-01, a DeepSeek outage): eight
// decisions in a row waited out their 45-second deadline, each answered to the
// model as its own unusable decision, then the round stalled and the build
// began a second one.
import { describe, expect, it, vi } from "vitest";
import { AutomationStudioLlmModelPacing } from "../../../models/retry/index.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID,
  AutomationStudioLlmUnusableDecisionError,
  runAutomationStudioLlmEvidenceLoop
} from "../../index.ts";

const tools = [{ toolId: "inspect", description: "Collect bounded evidence.", inputSchema: { type: "object" } }];
const complete = { kind: "complete", result: { done: true } };
const look = (callId: string) => ({ kind: "tool_call", callId, toolId: "inspect", input: { area: callId } });
const unanswered = (code = "llm.provider_timeout") => new AutomationStudioLlmUnusableDecisionError([code]);
/** A reply that arrived, billed, and could not be read: the model's, not the provider failing. One the provider billed nothing for joins the unanswered run (t1056). */
const malformed = () => new AutomationStudioLlmUnusableDecisionError(["llm.provider_malformed_response"], { case: "content_mismatched", finishReason: "stop", contentChars: 2100, usage: { inputTokens: 900, outputTokens: 60, totalTokens: 960, estimatedCostUsd: 0.001 } });

type Shown = { evidence: ReadonlyArray<{ toolId: string; value: unknown }> };
const toldTheModel = (calls: Array<[Shown]>) => calls.some(([request]) => request.evidence.some((entry) => entry.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_FEEDBACK_TOOL_ID));

async function run(decide: ReturnType<typeof vi.fn>, signal?: AbortSignal) {
  const stalled = vi.fn(() => new Error("stalled"));
  const waits: number[] = [];
  const result = await runAutomationStudioLlmEvidenceLoop({
    tools, decide, executeTool: async () => ({ seen: true }), propagateDecisionErrors: true,
    unusableDecisions: { stalled },
    waitForProvider: async (ms) => { waits.push(ms); },
    ...(signal ? { signal } : {})
  });
  return { result, stalled, waits };
}

// t1131: a model that answers garbage for ever, billing nothing, was asked as fast as it answered.
describe("decisions that cannot be used, one after another", () => {
  const unusable = () => new AutomationStudioLlmUnusableDecisionError(["llm_output.invalid_evidence_decision"]);

  it("are asked again at once the first time, then after waits that grow, and a usable one starts over", async () => {
    const decide = vi.fn()
      .mockRejectedValueOnce(malformed()).mockRejectedValueOnce(unusable()).mockRejectedValueOnce(malformed()).mockRejectedValueOnce(unusable())
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.0", toolId: "not.offered", input: {} })
      .mockResolvedValueOnce(look("call.1"))
      .mockRejectedValueOnce(malformed())
      .mockRejectedValueOnce(unusable())
      .mockResolvedValueOnce(complete);
    const { result, waits } = await run(decide);
    expect(result).toMatchObject({ ok: true });
    expect(decide).toHaveBeenCalledTimes(9);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 1_000]);
  });

  it("keep their waits across rounds of one run: a fresh loop does not start over", async () => {
    const pacing = new AutomationStudioLlmModelPacing();
    const waits = await AutomationStudioLlmModelPacing.within(pacing, async () => {
      const first = new AbortController();
      const stopped = async (): Promise<never> => {
        first.abort();
        throw unusable();
      };
      const one = await run(vi.fn().mockRejectedValueOnce(malformed()).mockRejectedValueOnce(unusable()).mockImplementationOnce(stopped), first.signal);
      const two = await run(vi.fn().mockRejectedValueOnce(malformed()).mockResolvedValueOnce(look("call.1")).mockResolvedValueOnce(complete));
      return [...one.waits, ...two.waits];
    });
    expect(waits).toEqual([1_000, 2_000]);
    expect(pacing.unusableInARow).toBe(0);
    expect(pacing.answers).toBeGreaterThan(0);
  });

  it("end on the person's Stop in a wait, with no count reached", async () => {
    const controller = new AbortController();
    const decide = vi.fn().mockImplementation(async () => { throw malformed(); });
    const waits: number[] = [];
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools, decide, executeTool: async () => ({ seen: true }), propagateDecisionErrors: true, unusableDecisions: { stalled: () => new Error("stalled") }, signal: controller.signal,
      waitForProvider: async (ms) => {
        waits.push(ms);
        if (waits.length === 9) controller.abort();
      }
    });
    expect(result).toMatchObject({ ok: false, code: "llm_evidence_loop.cancelled" });
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    expect(decide).toHaveBeenCalledTimes(10);
  });
});

describe("a model provider that does not answer", () => {
  it("asks again past the old three unanswered calls in a row until the provider answers, and tells the model nothing", async () => {
    const decide = vi.fn().mockResolvedValueOnce(look("call.1"));
    for (let index = 0; index < 8; index += 1) decide.mockRejectedValueOnce(unanswered());
    decide.mockResolvedValueOnce(complete);
    const { result, stalled, waits } = await run(decide);

    expect(decide).toHaveBeenCalledTimes(10);
    expect(stalled).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, result: { done: true } });
    expect(toldTheModel(decide.mock.calls as Array<[Shown]>)).toBe(false);
    expect(result.trace.filter((row) => row.decision === "unusable")).toHaveLength(8);
    // Never at once: a timeout the adapter raised early must not be a tight loop.
    expect(waits).toHaveLength(8);
    expect(waits.every((ms) => ms >= 1_000)).toBe(true);
  });

  it("waits a widening backoff before asking again after an unreachable network, a server error or a rate limit", async () => {
    const decide = vi.fn()
      .mockRejectedValueOnce(unanswered("llm.provider_network_error"))
      .mockRejectedValueOnce(unanswered("llm.provider_http_error"))
      .mockRejectedValueOnce(unanswered("llm.provider_rate_limited"))
      .mockRejectedValueOnce(unanswered("llm.provider_network_error"))
      .mockResolvedValueOnce(complete);
    const { result, waits } = await run(decide);
    expect(result).toMatchObject({ ok: true });
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it("stops when the person does, not by a count", async () => {
    const controller = new AbortController();
    const decide = vi.fn().mockImplementation(async () => {
      if (decide.mock.calls.length === 20) controller.abort();
      throw unanswered("llm.provider_network_error");
    });
    const { result } = await run(decide, controller.signal);
    expect(decide).toHaveBeenCalledTimes(20);
    expect(result).toMatchObject({ ok: false, code: "llm_evidence_loop.cancelled" });
  });

  it("carries on after an unanswered call that an answer follows", async () => {
    const decide = vi.fn()
      .mockRejectedValueOnce(unanswered())
      .mockResolvedValueOnce(look("call.1"))
      .mockRejectedValueOnce(unanswered())
      .mockRejectedValueOnce(unanswered())
      .mockResolvedValueOnce(look("call.2"))
      .mockRejectedValueOnce(unanswered())
      .mockResolvedValueOnce(complete);
    const { result } = await run(decide);
    expect(result).toMatchObject({ ok: true, result: { done: true } });
    expect(decide).toHaveBeenCalledTimes(7);
  });

  it("is broken by a reply that arrived, even one that could not be read", async () => {
    const decide = vi.fn()
      .mockRejectedValueOnce(unanswered())
      .mockRejectedValueOnce(unanswered())
      .mockRejectedValueOnce(malformed())
      .mockRejectedValueOnce(unanswered())
      .mockRejectedValueOnce(unanswered())
      .mockResolvedValueOnce(look("call.1"))
      .mockResolvedValueOnce(complete);
    const { result } = await run(decide);
    expect(result).toMatchObject({ ok: true, result: { done: true } });
  });
});
