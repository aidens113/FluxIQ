// A lasting act whose answer never came, in the Flow the evidence loop drafts (t1142, `../effect.ts`): one of its
// steps, not one that did not work; and one made again after it is a copy, so the Flow does it once.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../../index.ts";
import { automationStudioLlmEvidenceDraftEffect } from "../effect.ts";

const pay = { toolId: "pay", description: "Pay back part of an order.", inputSchema: { type: "object" }, effect: "mutate" as const };
const read = { toolId: "read", description: "Read a list.", inputSchema: { type: "object" }, effect: "observe" as const };
const stalled = () => new Error("stalled");
const complete = { kind: "complete", result: { summary: "Paid back." } };
const call = (id: string, toolId: string, input: JsonObject) => ({ kind: "tool_call", callId: id, toolId, input });
/** What a host answers an act whose answer it never heard: it cannot say the act worked, nor that it did not. */
// The state either side of each call, as a host's digests say it: the act whose answer was lost left none that shows.
const lost = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "client.interrupted" }, effectApplied: false, resultReason: "outcome_uncertain", stateDigests: { before: "s0", after: "s0" }, draft: { actionId: "shop.pay", proposes: false } };
const worked = { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true, stateDigests: { before: "s0", after: "s1" }, draft: { actionId: "shop.pay", proposes: true } };
const refused = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "shop.pay.refused" }, effectApplied: false, draft: { actionId: "shop.pay", proposes: false } };
const looked = { kind: "llm_evidence_tool_execution", evidence: { ok: true, rows: [] }, effectApplied: true, stateDigests: { before: "s0", after: "s0" }, draft: { actionId: "shop.list", effect: "observe", proposes: false } };

describe("a lasting act whose answer never came, in the drafted Flow", () => {
  it("is a step of the Flow, with no word on whether it applied", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call("p1", "pay", { order: "B-7", amount: 4 }))
      .mockResolvedValueOnce(call("l1", "read", { list: "refunds" }))
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValueOnce(lost).mockResolvedValueOnce(looked);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [pay, read], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    const step = result.steps.find((each) => each.callId === "p1")!;
    expect(step).toMatchObject({ disposition: "kept", drafted: "in", proposes: true });
    expect(step.effectApplied).toBeUndefined();
  });

  it("is in once where it was made again after a read showed it had not landed", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call("p1", "pay", { order: "B-7", amount: 4 }))
      .mockResolvedValueOnce(call("l1", "read", { list: "refunds" }))
      .mockResolvedValueOnce(call("p2", "pay", { order: "B-7", amount: 4 }))
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValueOnce(lost).mockResolvedValueOnce(looked).mockResolvedValueOnce(worked);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [pay, read], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.filter((each) => each.actionId === "shop.pay" && each.disposition === "kept")).toHaveLength(1);
  });
});

describe("what the draft keeps of a call's effect", () => {
  it("is the call's own word, but for an act whose outcome was not learned", () => {
    expect(automationStudioLlmEvidenceDraftEffect("mutate", { effectApplied: true })).toEqual({ effectApplied: true });
    expect(automationStudioLlmEvidenceDraftEffect("mutate", refused)).toEqual({ effectApplied: false });
    expect(automationStudioLlmEvidenceDraftEffect("mutate", lost)).toEqual({ proposes: true });
    // A read whose answer was lost is made again (`framework/environments/evidence/run-node/`), and reads take no part here.
    expect(automationStudioLlmEvidenceDraftEffect("observe", lost)).toEqual({ effectApplied: false });
  });
});
