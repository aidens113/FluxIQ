// Lane C round 10 (`run-mv5uu9g1-9d80deea`): a run of eight looks ended a candidate build while its latest revision
// had two retests left. No count ends such a loop (t1056): a run of looks is caught as a repeat and steered, and the
// loop goes on. The caller's own move (`recoverStall`, t477) was removed with the legacy build engine (t1114).
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../index.ts";

const tools = [
  { toolId: "find", description: "Search the page for text.", inputSchema: { type: "object" }, effect: "observe" as const },
  { toolId: "press", description: "Press a control.", inputSchema: { type: "object" }, effect: "mutate" as const, perCallEffect: true },
  { toolId: "retest", description: "Test the latest revision.", inputSchema: { type: "object" }, effect: "mutate" as const }
];
const find = (index: number) => ({ kind: "tool_call", callId: `find.${index}`, toolId: "find", input: { query: `query ${index}` } });

/** A page that never moves: finds match nothing, presses are refused, and a retest answers unsure. */
function site() {
  const result = (fields: JsonObject) => ({ kind: "llm_evidence_tool_execution", stateDigests: { before: "s1", after: "s1" }, ...fields });
  return vi.fn(async ({ toolId, value }: { callId?: string; toolId: string; value: JsonObject }) => {
    if (toolId === "find") return result({ evidence: { found: `0 matches for "${String(value.query)}"` }, effectApplied: false, resultCode: "web.inspect.succeeded", draft: { actionId: "web.find", effect: "observe", proposes: false } });
    if (toolId === "retest") return { kind: "llm_evidence_tool_execution", evidence: { ok: false, verdict: "unsure", revision: value.revision ?? null }, effectApplied: true, targetsUnchanged: false, resultCode: "candidate.trial_unsure", resultReason: "retry_allowed" };
    return result({ evidence: { ok: false, code: "target_unobserved" }, effectApplied: false, resultCode: "web.action.rejected.target_unobserved", draft: { actionId: "web.click", effect: "mutate", proposes: true } });
  });
}

function loop(decide: ReturnType<typeof vi.fn>, executeTool: ReturnType<typeof site>) {
  const stalled = vi.fn((input: { issueCodes: readonly string[] }) => Object.assign(new Error("stalled"), { issueCodes: [...input.issueCodes] }));
  const ran = runAutomationStudioLlmEvidenceLoop({
    tools, decide, executeTool, dryRun: false, propagateDecisionErrors: true,
    unusableDecisions: { stalled }
  });
  return { ran, stalled };
}

describe("a stall the caller can recover from", () => {

  /** Finds, `count` of them, then the result. */
  const looks = (count: number) => {
    const decide = vi.fn().mockImplementation(async () => decide.mock.calls.length <= count ? find(decide.mock.calls.length) : { kind: "complete", result: { done: true } });
    return decide;
  };

  it("goes on through a long run of looks with no caller's move, and no count ends the loop", async () => {
    const run = loop(looks(30), site());
    await expect(run.ran).resolves.toMatchObject({ ok: true });
    expect(run.stalled).not.toHaveBeenCalled();
  });
});
