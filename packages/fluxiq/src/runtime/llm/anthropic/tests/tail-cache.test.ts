import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import { createAutomationStudioAnthropicProvider } from "../provider.ts";
import { decisionCall, decisionRequest, request, toolUseStreamReply } from "./fixtures.ts";

type Block = { type: string; text: string; cache_control?: { type: string } };
type Wire = { system: Block[]; messages: Array<{ role: string; content: string | Block[] }> };

const DECISION = { kind: "evidence_tool_decision", summary: "Inspect shelf.", decision: { kind: "tool_call", callId: "call.4", toolId: "core.inspect_values", input: { parameters: { shelf: { name: "north" } } } } };
const VERDICT = { kind: "diagnosis", diagnosis: { answersRequest: "yes", defects: [], checked: [{ row: "Emma", column: "title", value: "Emma" }], answerRecords: { asked: true, siteShows: 1 } }, summary: "Listed." };
const ATTEMPT = "attempt.tail-cache";

function largeDecider(viewBytes = 24_000, settledCount = 3): AutomationStudioLlmTaskRequest {
  const task = decisionRequest();
  task.metadata = { ...task.metadata, attemptKey: ATTEMPT };
  task.deniedEvidenceKeys = [];
  const settled = Array.from({ length: settledCount }, (_, index) => ({
    callId: `call.${index + 1}`,
    toolId: "core.run_node",
    value: { ok: true, item: `entry-${index + 1}` }
  }));
  task.context.evidenceLoop!.evidence = [
    ...settled,
    { callId: "core.decision_check", toolId: "core.decision_check", value: { ok: true } },
    { callId: "core.current_view", toolId: "core.current_view", value: { groups: [{ group: "top", callId: `call.${settledCount}`, value: { text: "v".repeat(viewBytes) } }] } }
  ];
  return task;
}

function judge(): AutomationStudioLlmTaskRequest {
  const base = request({ taskKind: "loop_verification", promptVersion: "automation-studio.loop-verification.v3", expectedOutput: "diagnosis", deniedEvidenceKeys: [], metadata: { source: "test", attemptKey: ATTEMPT, continuesDecider: true } });
  const resultSummary = { schemaVersion: "automation-studio.run-result-summary.v1", question: "Was it listed?", trail: { note: "how to read it", entries: [{ n: 1, callId: "call.1", did: "core.run_node", outcome: "answered" }] }, totalRecordCount: 1, totalRefusedCount: 0, totalRowsMissingRequired: 0, recordSetCount: 1, recordSets: [{ datasetId: "result", recordCount: 1, refusedCount: 0, truncated: false, columns: ["title"], columnsWithheld: false, rowsChecked: 0, rowsMissingRequired: 0, missingRequiredColumns: [], sampleRows: [{ title: "Emma" }] }], flowShape: [], withheld: false };
  return { ...base, context: { ...base.context, taskKind: "loop_verification", promptVersion: base.promptVersion, resultSummary: resultSummary as unknown as NonNullable<AutomationStudioLlmTaskRequest["context"]["resultSummary"]> } };
}

function countAllMarks(wire: Wire): number {
  const sys = wire.system.filter((b) => b.cache_control !== undefined).length;
  const msg = wire.messages.reduce((sum, message) => sum + (Array.isArray(message.content) ? message.content.filter((b) => b.cache_control !== undefined).length : 0), 0);
  return sys + msg;
}

describe("provider-level cache breakpoint on large core.current_view tail", () => {
  it("uses the spare 4th breakpoint on a large core.current_view so a continuing judge receives it inside the cached prefix", async () => {
    const sent: Wire[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Wire);
      return sent.length === 1
        ? toolUseStreamReply([decisionCall(DECISION)])
        : toolUseStreamReply([{ name: "core_check_answer", input: VERDICT }]);
    });
    const provider = createAutomationStudioAnthropicProvider({
      secretReference: { kind: "secret_reference", id: "secret:claude" },
      resolveSecret: async () => "dummy-provider-key",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    await provider.runTask(largeDecider(24_000, 3));
    await provider.runTask(judge());

    const [decided, judged] = sent as [Wire, Wire];
    expect(countAllMarks(decided)).toBe(4);
    const deciderBlocks = decided.messages[0]!.content as Block[];
    const judgeBlocks = judged.messages[0]!.content as Block[];
    const viewIndex = deciderBlocks.findIndex((block) => block.text.includes('"toolId":"core.current_view"'));
    expect(viewIndex).toBeGreaterThan(0);
    expect(viewIndex).toBeLessThan(deciderBlocks.length - 1);
    expect(deciderBlocks[viewIndex]!.cache_control).toEqual({ type: "ephemeral" });
    expect(judgeBlocks[viewIndex]!.cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(judgeBlocks.slice(0, deciderBlocks.length))).toBe(JSON.stringify(deciderBlocks));
  });

  it("never exceeds Anthropic's 4-breakpoint limit when 20+ settled entries already fill all 4 slots", async () => {
    const sent: Wire[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Wire);
      return toolUseStreamReply([decisionCall(DECISION)]);
    });
    const provider = createAutomationStudioAnthropicProvider({
      secretReference: { kind: "secret_reference", id: "secret:claude" },
      resolveSecret: async () => "dummy-provider-key",
      fetchImpl: fetchImpl as unknown as typeof fetch
    });

    await provider.runTask(largeDecider(24_000, 21));
    const wire = sent[0]!;
    expect(countAllMarks(wire)).toBe(4);
    const blocks = wire.messages[0]!.content as Block[];
    const viewIndex = blocks.findIndex((block) => block.text.includes('"toolId":"core.current_view"'));
    expect(blocks[viewIndex]!.cache_control).toBeUndefined();
  });
});
