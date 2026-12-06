import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import { automationStudioLlmTaskOutputSchema } from "../../provider-task/index.ts";
import { createAutomationStudioAnthropicProvider } from "../provider.ts";
import { automationStudioAnthropicRequest } from "../request.ts";
import { automationStudioAnthropicReplyDiagnosisKeys } from "../reply-diagnosis-keys.ts";
import { decisionCall, decisionRequest, request, toolUseStreamReply } from "./fixtures.ts";

const DECISION = { kind: "evidence_tool_decision", summary: "Inspect shelf.", decision: { kind: "tool_call", callId: "call.4", toolId: "core.inspect_values", input: { parameters: { shelf: { name: "north" } } } } };
const ATTEMPT = "attempt.flat-diag";

function decider(): AutomationStudioLlmTaskRequest {
  const task = decisionRequest();
  task.metadata = { ...task.metadata, attemptKey: ATTEMPT };
  task.deniedEvidenceKeys = [];
  task.context.evidenceLoop!.evidence = [{ callId: "call.1", toolId: "core.run_node", value: { ok: true } }];
  return task;
}

function judge(): AutomationStudioLlmTaskRequest {
  const base = request({ taskKind: "loop_verification", promptVersion: "automation-studio.loop-verification.v3", expectedOutput: "diagnosis", deniedEvidenceKeys: [], metadata: { source: "test", attemptKey: ATTEMPT, continuesDecider: true } });
  const resultSummary = { schemaVersion: "automation-studio.run-result-summary.v1", question: "Was it read?", trail: { note: "how to read it", entries: [{ n: 1, callId: "call.1", did: "core.run_node", outcome: "answered" }] }, totalRecordCount: 1, totalRefusedCount: 0, totalRowsMissingRequired: 0, recordSetCount: 1, recordSets: [{ datasetId: "result", recordCount: 1, refusedCount: 0, truncated: false, columns: ["title"], columnsWithheld: false, rowsChecked: 0, rowsMissingRequired: 0, missingRequiredColumns: [], sampleRows: [{ title: "Emma" }] }], flowShape: [], withheld: false };
  return { ...base, context: { ...base.context, taskKind: "loop_verification", promptVersion: base.promptVersion, resultSummary: resultSummary as unknown as NonNullable<AutomationStudioLlmTaskRequest["context"]["resultSummary"]> } };
}

describe("continuation judge core_check_answer diagnosis key normalization", () => {
  it("moves misplaced top-level diagnosis fields down into diagnosis without altering conflicts or non-object diagnosis", async () => {
    const flatJudgeReply = {
      kind: "diagnosis",
      diagnosis: {
        answersRequest: "yes",
        defects: [],
        checked: [{ row: "Emma", column: "title", value: "Emma" }],
        answerRecords: { asked: true, siteShows: 1 }
      },
      expected: "List matching titles.",
      observed: "Emma was returned cleanly.",
      changed: "Read completed without errors.",
      stillAchievable: "yes",
      deterministicRecoveryPossible: "yes",
      explorationNeeded: false,
      patchNeeded: false
    };

    const fetchImpl = vi.fn()
      .mockImplementationOnce(async () => toolUseStreamReply([decisionCall(DECISION)]))
      .mockImplementationOnce(async () => toolUseStreamReply([{ name: "core_check_answer", input: flatJudgeReply }], "tool_use", undefined, "The title matches the request."));
    const provider = createAutomationStudioAnthropicProvider({
      secretReference: { kind: "secret_reference", id: "secret:claude" },
      resolveSecret: async () => "dummy-provider-key",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    await provider.runTask(decider());
    const result = await provider.runTask(judge()) as { response: { kind: string; summary: string; diagnosis: Record<string, unknown> } };
    expect(result.response.kind).toBe("diagnosis");
    expect(result.response.summary).toBe("The title matches the request.");
    expect(result.response.diagnosis).toMatchObject({
      answersRequest: "yes",
      expected: "List matching titles.",
      observed: "Emma was returned cleanly.",
      changed: "Read completed without errors.",
      stillAchievable: "yes",
      deterministicRecoveryPossible: "yes",
      explorationNeeded: false,
      patchNeeded: false
    });
    expect(result.response).not.toHaveProperty("expected");
    expect(result.response).not.toHaveProperty("observed");
  });

  it("includes explicit top-level vs nested diagnosis placement guidance in core_check_answer description", () => {
    const prepared = automationStudioAnthropicRequest(decider(), "claude-haiku-5-5");
    const answerTool = prepared.strictOffer?.find((tool) => tool.name === "core_check_answer");
    expect(answerTool?.description).toContain("Keep only kind, diagnosis, confidence, and summary at top level");
    expect(answerTool?.description).toContain("inside diagnosis");
  });

  it("preserves conflicts, unknown top-level keys, and non-object diagnosis so real failures remain refused", () => {
    const schema = automationStudioLlmTaskOutputSchema(judge());
    const conflict = {
      kind: "diagnosis",
      diagnosis: { answersRequest: "yes", expected: "A" },
      expected: "B"
    };
    expect(automationStudioAnthropicReplyDiagnosisKeys(conflict, schema)).toBe(conflict);

    const stringDiagnosis = { kind: "diagnosis", diagnosis: "yes", expected: "A" };
    expect(automationStudioAnthropicReplyDiagnosisKeys(stringDiagnosis, schema)).toBe(stringDiagnosis);

    const unknownTopLevel = {
      kind: "diagnosis",
      diagnosis: { answersRequest: "yes", defects: [] },
      inventedKey: "keep-rejected"
    };
    expect(automationStudioAnthropicReplyDiagnosisKeys(unknownTopLevel, schema)).toBe(unknownTopLevel);
  });

  it("accepts fenced JSON end_turn fallback judge reply with null optional fields such as answerRecords.siteShows: null", async () => {
    const fencedReply = [
      "```json",
      JSON.stringify({
        kind: "diagnosis",
        diagnosis: {
          answersRequest: "no",
          defects: [{ kind: "other", row: "all rows", step: "result_processing", value: "unfiltered rows returned", requestWords: "filtered" }],
          checked: [],
          answerRecords: { asked: true, siteShows: null }
        },
        summary: "Unfiltered rows returned."
      }, null, 2),
      "```"
    ].join("\n");
    const fetchImpl = vi.fn()
      .mockImplementationOnce(async () => toolUseStreamReply([decisionCall(DECISION)]))
      .mockImplementationOnce(async () => new Response(JSON.stringify({
        id: "msg_fenced",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: fencedReply }],
        stop_reason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
      }), { status: 200, headers: { "content-type": "application/json" } }));
    const provider = createAutomationStudioAnthropicProvider({
      secretReference: { kind: "secret_reference", id: "secret:claude" },
      resolveSecret: async () => "dummy-provider-key",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    await provider.runTask(decider());
    const result = await provider.runTask(judge()) as { response: { kind: string; diagnosis: { answerRecords: { asked: boolean; siteShows?: number } } } };
    expect(result.response.kind).toBe("diagnosis");
    expect(result.response.diagnosis.answerRecords).toEqual({ asked: true });
  });
});
