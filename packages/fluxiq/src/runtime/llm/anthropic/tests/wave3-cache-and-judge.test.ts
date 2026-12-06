import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import { createAutomationStudioAnthropicProvider } from "../provider.ts";
import { decisionCall, decisionRequest, jsonReply, request, streamReply, toolUseStreamReply, useFixtureModel } from "./fixtures.ts";

type Block = { type: string; text: string; cache_control?: { type: string } };
type Wire = {
  model: string;
  tool_choice?: unknown;
  tools?: Array<{ name: string }>;
  system: Block[];
  messages: Array<{ role: string; content: string | Block[] }>;
};

const LARGE_VIEW = Array.from({ length: 80 }, (_, index) => `[n${100 + index}] row "Item ${index} - detailed specification text"`).join("\n");
const DECISION = {
  kind: "evidence_tool_decision",
  summary: "Inspect shelf values.",
  decision: { kind: "tool_call", callId: "call.2", toolId: "core.inspect_values", input: { parameters: { shelf: { name: "north" } } } }
};

function makeAdapter(responder: (wire: Wire, callNumber: number) => Response, model: "claude-haiku-5-5" | "claude-sonnet-5-5" = "claude-haiku-5-5") {
  const sent: Wire[] = [];
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const wire = JSON.parse(String(init.body)) as Wire;
    sent.push(wire);
    return responder(wire, sent.length);
  });
  const provider = createAutomationStudioAnthropicProvider({
    secretReference: { kind: "secret_reference", id: "secret:claude" },
    resolveSecret: async () => "dummy-provider-key",
    model,
    decisionTools: true,
    fetchImpl: fetchImpl as unknown as typeof fetch
  });
  return { provider, sent };
}

function breakpointCount(wire: Wire): number {
  const systemMarks = wire.system.filter((block) => block.cache_control !== undefined).length;
  const toolMarks = (wire.tools ?? []).filter((tool) => (tool as { cache_control?: unknown }).cache_control !== undefined).length;
  const msgMarks = wire.messages.flatMap((msg) => (Array.isArray(msg.content) ? msg.content : [])).filter((block) => block.cache_control !== undefined).length;
  return systemMarks + toolMarks + msgMarks;
}

afterEach(() => {
  useFixtureModel("claude-haiku-5-5");
  vi.restoreAllMocks();
});

describe("Wave 3 Anthropic prompt cache pinning & judge continuation fixes", () => {
  it("pins unchanged core.current_view ahead of growing settled history over 25 turns within <= 4 breakpoints", async () => {
    useFixtureModel("claude-sonnet-5-5");
    const { provider, sent } = makeAdapter(() => toolUseStreamReply([decisionCall(DECISION)]), "claude-sonnet-5-5");
    const settled: Array<{ callId: string; toolId: string; value: JsonObject }> = [];
    let pinnedViewBlock: string | undefined;

    for (let turn = 1; turn <= 25; turn += 1) {
      settled.push({ callId: `step.${turn}`, toolId: "core.inspect_values", value: { ok: true, step: turn, note: `settled entry ${turn}` } });
      const task = decisionRequest();
      task.metadata = { ...task.metadata, attemptKey: "attempt.pin.25" };
      task.deniedEvidenceKeys = [];
      task.context.evidenceLoop!.iteration = turn;
      task.context.evidenceLoop!.evidence = [
        ...settled,
        {
          callId: "core.current_view",
          toolId: "core.current_view",
          value: { groups: [{ group: "top", callId: "step.1", value: { view: LARGE_VIEW, settled: true } }] } as unknown as JsonObject
        }
      ];
      await provider.runTask(task);
      const wire = sent[turn - 1]!;
      expect(breakpointCount(wire)).toBeLessThanOrEqual(4);
      const blocks = wire.messages[0]!.content as Block[];
      expect(blocks[1]!.text).toContain('"toolId":"core.current_view"');
      expect(blocks[1]!.text).toContain("Item 79");
      expect(blocks[1]!.cache_control).toEqual({ type: "ephemeral" });
      if (pinnedViewBlock === undefined) {
        pinnedViewBlock = blocks[1]!.text;
      } else {
        expect(blocks[1]!.text).toBe(pinnedViewBlock);
        expect(blocks[0]!.text).toBe((sent[0]!.messages[0]!.content as Block[])[0]!.text);
      }
    }
  });

  it("strips duplicate endView and witnesses.after views matching decider core.current_view on continuation while keeping extra lines", async () => {
    useFixtureModel("claude-haiku-5-5");
    const { provider, sent } = makeAdapter((_wire, n) =>
      n === 1
        ? toolUseStreamReply([decisionCall(DECISION)])
        : toolUseStreamReply([{
            name: "core_check_answer",
            input: {
              kind: "diagnosis",
              summary: "Judged.",
              diagnosis: {
                answersRequest: "yes",
                defects: [],
                explorationNeeded: false,
                patchNeeded: false,
                checked: [],
                answerRecords: { asked: false }
              }
            }
          }])
    );

    const decider = decisionRequest();
    decider.metadata = { ...decider.metadata, attemptKey: "attempt.dedupe.1" };
    decider.deniedEvidenceKeys = [];
    decider.context.evidenceLoop!.evidence = [
      { callId: "step.1", toolId: "core.inspect_values", value: { ok: true } },
      { callId: "core.current_view", toolId: "core.current_view", value: { groups: [{ group: "top", callId: "step.1", value: { view: LARGE_VIEW, settled: true } }] } }
    ];
    await provider.runTask(decider);

    const extraLine = '[n999] status "Extra line only on judge view"';
    const judge: AutomationStudioLlmTaskRequest = {
      ...request({
        taskKind: "loop_verification",
        promptVersion: "automation-studio.loop-verification.v3",
        expectedOutput: "diagnosis",
        deniedEvidenceKeys: [],
        metadata: { source: "test", attemptKey: "attempt.dedupe.1", continuesDecider: true }
      }),
      context: {
        ...request({ taskKind: "loop_verification" }).context,
        taskKind: "loop_verification",
        promptVersion: "automation-studio.loop-verification.v3",
        resultSummary: {
          schemaVersion: "automation-studio.run-result-summary.v1",
          question: "Were items listed?",
          trail: { note: "trail", entries: [] },
          totalRecordCount: 1,
          totalRefusedCount: 0,
          totalRowsMissingRequired: 0,
          recordSetCount: 1,
          recordSets: [],
          flowShape: [],
          withheld: false,
          endView: { view: { role: "observation", evidence: { view: `${LARGE_VIEW}\n${extraLine}`, settled: true } } },
          witnesses: {
            before: { role: "observation", evidence: { view: '[n001] row "Initial state"', settled: true } },
            after: { role: "observation", evidence: { view: `${LARGE_VIEW}\n${extraLine}`, settled: true } }
          }
        } as unknown as NonNullable<AutomationStudioLlmTaskRequest["context"]["resultSummary"]>
      }
    };

    const judged = await provider.runTask(judge) as { response: unknown };
    expect(judged.response).toMatchObject({ kind: "diagnosis" });
    const judgeWire = sent[1]!;
    expect(breakpointCount(judgeWire)).toBeLessThanOrEqual(4);
    const judgeBlocks = judgeWire.messages
      .filter((message) => message.role === "user")
      .flatMap((message) => (Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content }]));
    const judgeUser = judgeBlocks.at(-1)!.text;
    expect(judgeUser).toContain("\"resultSummary\"");
    expect(judgeUser).not.toContain("Item 79 - detailed specification text");
    expect(judgeUser).toContain("Extra line only on judge view");
    expect(judgeUser).toContain("sameAs");
  });

  it("forces tool_choice core_check_answer on Haiku retry without raw-JSON contradiction and falls back to auto on HTTP 400", async () => {
    useFixtureModel("claude-haiku-5-5");
    const validJudgeCall = () => toolUseStreamReply([{
      name: "core_check_answer",
      input: {
        kind: "diagnosis",
        summary: "Judged.",
        diagnosis: {
          answersRequest: "yes",
          defects: [],
          explorationNeeded: false,
          patchNeeded: false,
          checked: [],
          answerRecords: { asked: false }
        }
      }
    }]);

    // Case 1: Initial plain-text reply -> retry forces core_check_answer + fixed instruction and succeeds in 1 retry.
    const first = makeAdapter((_wire, n) =>
      n === 1 ? toolUseStreamReply([decisionCall(DECISION)])
        : n === 2 ? streamReply("Plain prose reply without calling tool")
          : validJudgeCall()
    );

    const decider = decisionRequest();
    decider.metadata = { ...decider.metadata, attemptKey: "attempt.retry.haiku" };
    decider.deniedEvidenceKeys = [];
    decider.context.evidenceLoop!.evidence = [{ callId: "step.1", toolId: "core.inspect_values", value: { ok: true } }];
    await first.provider.runTask(decider);

    const makeJudge = (again: boolean): AutomationStudioLlmTaskRequest => ({
      ...request({
        taskKind: "loop_verification",
        promptVersion: "automation-studio.loop-verification.v3",
        expectedOutput: "diagnosis",
        deniedEvidenceKeys: [],
        metadata: { source: "test", attemptKey: "attempt.retry.haiku", continuesDecider: true, ...(again ? { judgeAnswersInConversation: true } : {}) }
      }),
      context: {
        ...request({ taskKind: "loop_verification" }).context,
        taskKind: "loop_verification",
        promptVersion: "automation-studio.loop-verification.v3",
        resultSummary: {
          schemaVersion: "automation-studio.run-result-summary.v1",
          question: "Check?",
          trail: { note: "trail", entries: [] },
          totalRecordCount: 1,
          totalRefusedCount: 0,
          totalRowsMissingRequired: 0,
          recordSetCount: 1,
          recordSets: [],
          flowShape: [],
          withheld: false,
          ...(again
            ? { unreadableReply: "Answer the same question again with exactly one JSON object of the outputSchema and nothing before or after it, every quote and backslash inside its strings escaped." }
            : {})
        } as unknown as NonNullable<AutomationStudioLlmTaskRequest["context"]["resultSummary"]>
      }
    });

    await expect(first.provider.runTask(makeJudge(false))).rejects.toThrow();
    const retried = await first.provider.runTask(makeJudge(true)) as { response: unknown };
    expect(retried.response).toMatchObject({ kind: "diagnosis" });
    const retryWire = first.sent[2]!;
    expect(retryWire.tool_choice).toEqual({ type: "tool", name: "core_check_answer", disable_parallel_tool_use: true });
    const retryMsgText = JSON.stringify(retryWire.messages.at(-1));
    expect(retryMsgText).toContain("core_check_answer");
    expect(retryMsgText).not.toContain("exactly one JSON object of the outputSchema");

    // Case 2: HTTP 400 rejecting forced tool_choice falls back transparently to auto.
    const second = makeAdapter((_wire, n) =>
      n === 1 ? toolUseStreamReply([decisionCall(DECISION)])
        : n === 2 ? streamReply("Plain prose reply without calling tool")
          : n === 3 ? jsonReply({ type: "error", error: { type: "invalid_request_error", message: "tool_choice is unsupported with current mode" } }, 400)
            : validJudgeCall()
    );
    await second.provider.runTask(decider);
    await expect(second.provider.runTask(makeJudge(false))).rejects.toThrow();
    const fallbackResult = await second.provider.runTask(makeJudge(true)) as { response: unknown };
    expect(fallbackResult.response).toMatchObject({ kind: "diagnosis" });
    expect(second.sent[2]!.tool_choice).toEqual({ type: "tool", name: "core_check_answer", disable_parallel_tool_use: true });
    expect(second.sent[3]!.tool_choice).toEqual({ type: "auto", disable_parallel_tool_use: true });
  });
});
