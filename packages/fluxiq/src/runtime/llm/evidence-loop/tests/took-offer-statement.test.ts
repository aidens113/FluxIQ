// The host's statement that a press took what was offered rather than closing it (t1125 item 6). Only `true`
// travels, and a press that took an offer did not answer an interruption: an interruption is answered through its
// way out, never its offer, so a statement saying both is read as the offer alone. Core never makes such a step
// optional when the test from the start does not find it (`../../../flow-authoring/draft/sometimes-present.ts`).
import { describe, expect, it, vi } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../index.ts";
import { automationStudioLlmEvidenceParseToolExecutionResult, automationStudioLlmEvidenceToolResultInvalidCode } from "../../evidence-loop-decision.ts";
import { automationStudioLlmEvidenceCallRecord } from "../call-record.ts";

const pressTool = { toolId: "press", description: "Press a control.", inputSchema: { type: "object" }, effect: "mutate" as const };

const offerTaking = (tookOffer: unknown, interruption?: unknown): JsonValue => ({
  kind: "llm_evidence_tool_execution",
  evidence: { ok: true },
  effectApplied: true,
  draft: { actionId: "library.press", input: { target: { handle: "t1082" } }, effect: "mutate", proposes: true, tookOffer, ...(interruption === undefined ? {} : { interruption }) }
}) as JsonValue;

describe("a call's statement that its press took what was offered", () => {
  it("is carried on the parse path when it is true", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(offerTaking(true), "mutate")?.draft?.tookOffer).toBe(true);
  });

  it("is withheld, never refused, when it is anything but true", () => {
    for (const tookOffer of ["yes", 1, false, "true", { offer: "subscribe" }]) {
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(offerTaking(tookOffer), "mutate");
      expect(parsed?.effectApplied, JSON.stringify(tookOffer)).toBe(true);
      expect(parsed?.draft, JSON.stringify(tookOffer)).toBeDefined();
      expect(parsed?.draft, JSON.stringify(tookOffer)).not.toHaveProperty("tookOffer");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(offerTaking(tookOffer), "mutate"), JSON.stringify(tookOffer)).toBeUndefined();
    }
  });

  it("outweighs a statement on the same call that it answered an interruption", () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(offerTaking(true, true), "mutate");
    expect(parsed?.draft?.tookOffer).toBe(true);
    expect(parsed?.draft).not.toHaveProperty("interruption");
  });

  it("is copied onto the call's record, and onto the step the loop appends", async () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(offerTaking(true), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).tookOffer).toBe(true);
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("tookOffer");
    // A record handed both, past the parse path, still keeps only the offer.
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, { draft: { tookOffer: true, interruption: true } })).not.toHaveProperty("interruption");
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.1", toolId: "press", input: { target: "t1082" } })
      .mockResolvedValueOnce({ kind: "complete", result: { flow: "ready" } });
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [pressTool], decide, executeTool: vi.fn().mockResolvedValue(offerTaking(true)), dryRun: false, unusableDecisions: { stalled: () => new Error("stalled") } });
    expect(result.steps[0]?.tookOffer).toBe(true);
    expect(result.steps[0]).not.toHaveProperty("interruption");
  });
});
