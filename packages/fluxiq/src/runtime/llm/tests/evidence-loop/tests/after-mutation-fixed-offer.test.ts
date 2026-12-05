// Tools declaring `repeatPolicy: "after_mutation"` stay in the fixed offered tool list across every decision (t1153).
//
// Anthropic renders the tools ahead of the system prompt and messages in its prompt-cache prefix, so removing an
// `after_mutation` tool after its first look and re-adding it after a mutating act discards everything cached before
// it. The wait-until-mutation rule is enforced at call admission instead: a call made before any mutating act has run
// is refused cleanly without running the tool or changing the offered list, and once a mutating act runs the tool is
// admitted again.
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { createAutomationStudioAnthropicProvider } from "../../../anthropic/index.ts";
import {
  runAutomationStudioLlmEvidenceLoop,
  type AutomationStudioLlmEvidenceLoopInput,
  type AutomationStudioLlmEvidenceTool
} from "../../../evidence-loop.ts";
import { packAutomationStudioLlmContext, type AutomationStudioLlmTaskRequest } from "../../../harness/index.ts";

const INSPECT_OPENING: AutomationStudioLlmEvidenceTool = {
  toolId: "page.inspect",
  description: "Inspect the current state once per mutation.",
  effect: "observe",
  initialObservation: { input: {} },
  repeatPolicy: "after_mutation",
  inputSchema: { type: "object", properties: { scope: { type: "string" } }, additionalProperties: false }
};
const SNAPSHOT: AutomationStudioLlmEvidenceTool = {
  toolId: "core.state_snapshot",
  description: "Capture a snapshot of the current state once per mutation.",
  effect: "observe",
  repeatPolicy: "after_mutation",
  inputSchema: { type: "object", properties: { detail: { type: "string" } }, additionalProperties: false }
};
const ACT: AutomationStudioLlmEvidenceTool = {
  toolId: "page.act",
  description: "Perform one bounded state change.",
  effect: "mutate",
  inputSchema: { type: "object", properties: { target: { type: "string" } }, additionalProperties: false }
};
const COMPLETION_SCHEMA: JsonObject = { type: "object", properties: { ready: { type: "boolean" } }, required: ["ready"], additionalProperties: false };

const offeredAt = (decide: ReturnType<typeof vi.fn>, call: number): string[] =>
  (decide.mock.calls[call]?.[0].tools as Array<{ toolId: string }>).map((tool) => tool.toolId);

type DecisionInput = Parameters<AutomationStudioLlmEvidenceLoopInput["decide"]>[0];
type Block = { type: string; text: string; cache_control?: unknown };
type WireTool = { name: string; description: string; input_schema: unknown; cache_control?: unknown };
type Wire = { model: string; thinking?: unknown; tool_choice?: unknown; tools?: WireTool[]; system: Block[]; messages: Array<{ role: string; content: string | Block[] }> };
type Part = { bytes: string; marked: boolean; where: string };

function partsOf(wire: Wire): Part[] {
  const strip = <Value extends { cache_control?: unknown }>({ cache_control, ...rest }: Value) => ({ bytes: JSON.stringify(rest), marked: cache_control !== undefined });
  return [
    { bytes: JSON.stringify({ model: wire.model, thinking: wire.thinking ?? null, tool_choice: wire.tool_choice ?? null }), marked: false, where: "settings" },
    ...(wire.tools ?? []).map((tool) => ({ ...strip(tool), where: `tool ${tool.name}` })),
    ...wire.system.map((block, index) => ({ ...strip(block), where: `system ${index}` })),
    ...wire.messages.flatMap((message, at) => typeof message.content === "string"
      ? [{ bytes: JSON.stringify({ role: message.role, text: message.content }), marked: false, where: `message ${at}` }]
      : message.content.map((block, index) => ({ ...strip({ role: message.role, ...block }), where: `message ${at} block ${index}` })))
  ];
}

function anthropicToolReply(name: string, input: JsonObject): Response {
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const events = [
    { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, usage: { ...usage, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_0", name, input: {} } },
    { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: usage.output_tokens } },
    { type: "message_stop" }
  ];
  const bytes = new TextEncoder().encode(events.map((event) => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`).join(""));
  return new Response(bytes, { headers: { "content-type": "text/event-stream" } });
}

function wireCapturer(script: readonly { name: string; input: JsonObject }[]) {
  const wires: Wire[] = [];
  const provider = createAutomationStudioAnthropicProvider({
    model: "claude-sonnet-5-5",
    secretReference: { kind: "secret_reference", id: "secret:anthropic" },
    resolveSecret: async () => "test-key",
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const wire = JSON.parse(String(init?.body)) as Wire;
      const step = script[wires.length]!;
      wires.push(wire);
      return anthropicToolReply(step.name, step.input);
    }) as typeof fetch
  });
  const decide = async (decision: DecisionInput) => {
    const context = packAutomationStudioLlmContext({
      taskKind: "evidence_tool_decision",
      projectId: "project.one",
      flowId: "flow.one",
      instructions: [],
      deniedEvidenceKeys: [],
      evidenceLoop: {
        iteration: decision.iteration,
        tools: decision.tools,
        evidence: [...decision.evidence],
        decisionSchema: decision.decisionSchema,
        completionSchema: COMPLETION_SCHEMA,
        canComplete: decision.canComplete
      }
    });
    const request: AutomationStudioLlmTaskRequest = {
      requestId: `req.${decision.iteration}`,
      idempotencyKey: `idem.${decision.iteration}`,
      timeoutMs: 20_000,
      estimatedInputTokens: 200,
      taskKind: "evidence_tool_decision",
      promptVersion: context.promptVersion,
      expectedOutput: "evidence_tool_decision",
      tokenLimits: { maxInputTokens: 200_000, maxOutputTokens: 4_000, maxTotalTokens: 204_000 },
      maxEstimatedCostUsd: 0.25,
      deniedEvidenceKeys: [],
      context
    };
    const answer = await provider.runTask(request) as { response: { decision: unknown } };
    return answer.response.decision;
  };
  return { wires, decide };
}

function assertMarkedPrefixesIdentical(wires: readonly Wire[]): number {
  let checked = 0;
  for (let index = 1; index < wires.length; index += 1) {
    const earlier = partsOf(wires[index - 1]!);
    const later = partsOf(wires[index]!);
    const differs = earlier.findIndex((part, at) => later[at]?.bytes !== part.bytes);
    for (const [at, part] of earlier.entries()) {
      if (!part.marked) continue;
      checked += 1;
      expect(
        differs === -1 || differs > at,
        `decision ${index} -> ${index + 1}: its marker on ${part.where} covers ${earlier[differs]?.where ?? "nothing"}, which decision ${index + 1} sends otherwise`
      ).toBe(true);
    }
  }
  return checked;
}

describe("after_mutation tools stay in the fixed offered list and are gated at admission", () => {
  it("offers an after_mutation tool with initialObservation from decision 1, refuses calls before a mutation even with stateDigests, and admits it after a mutation", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.look.before", toolId: "page.inspect", input: { scope: "expanded" } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.act.1", toolId: "page.act", input: { target: "btn.1" } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.look.after", toolId: "page.inspect", input: { scope: "expanded" } })
      .mockResolvedValueOnce({ kind: "complete", result: { ready: true } });
    let state = "s0";
    const executeTool = vi.fn(async ({ toolId }: { callId: string; toolId: string }) => {
      if (toolId === "page.act") {
        const before = state;
        state = "s1";
        return { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true }, effectApplied: true, stateDigests: { before, after: state } };
      }
      return { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true, state }, effectApplied: false, stateDigests: { before: state, after: state } };
    });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [INSPECT_OPENING, ACT],
      minToolCalls: 1,
      completionSchema: COMPLETION_SCHEMA,
      decide,
      executeTool
    });

    expect(result).toMatchObject({ ok: true, result: { ready: true } });
    // Fixed offered tool list from decision 1 through the last decision.
    const first = offeredAt(decide, 0);
    expect(first).toContain("page.inspect");
    for (let call = 1; call < decide.mock.calls.length; call += 1) {
      expect(offeredAt(decide, call), `decision ${call + 1}`).toEqual(first);
    }
    expect(JSON.stringify(decide.mock.calls[0]?.[0].decisionSchema)).toContain('"page.inspect"');
    // Before any mutation, the call was refused at admission without running executeTool; after page.act, it ran.
    expect(executeTool.mock.calls.map((call) => call[0].callId)).toEqual(["initial.page.inspect", "call.act.1", "call.look.after"]);
    expect(result.trace).toMatchObject([
      { iteration: 0, callId: "initial.page.inspect" },
      { iteration: 1, toolId: "page.inspect", resultCode: "llm_evidence_loop.already_observed" },
      { iteration: 2, callId: "call.act.1" },
      { iteration: 3, callId: "call.look.after" },
      { iteration: 4, decision: "complete" }
    ]);
    // The refusal shown on decision 2 clearly explains why the call was not run.
    const check = (decide.mock.calls[1]?.[0].evidence as Array<{ toolId: string; value: JsonObject }>).find((entry) => entry.toolId === "core.request_check");
    expect(check?.value).toMatchObject({
      ok: false,
      code: "llm_evidence_loop.already_observed",
      toolId: "page.inspect",
      answeredByCallId: "initial.page.inspect"
    });
    expect(String(check?.value.instruction)).toContain("no action has run since");
    expect(String(check?.value.instruction)).toContain("change something first");
  });

  it("keeps an after_mutation tool without initialObservation in the fixed offer across observe -> refused repeat -> act -> observe", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.snap.1", toolId: "core.state_snapshot", input: { detail: "a" } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.snap.2", toolId: "core.state_snapshot", input: { detail: "b" } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.act.1", toolId: "page.act", input: { target: "btn.1" } })
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.snap.3", toolId: "core.state_snapshot", input: { detail: "b" } })
      .mockResolvedValueOnce({ kind: "complete", result: { ready: true } });
    let state = "s0";
    const executeTool = vi.fn(async ({ toolId }: { callId: string; toolId: string }) => {
      if (toolId === "page.act") {
        const before = state;
        state = "s1";
        return { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true }, effectApplied: true, stateDigests: { before, after: state } };
      }
      return { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true, state }, effectApplied: false, stateDigests: { before: state, after: state } };
    });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [SNAPSHOT, ACT],
      minToolCalls: 1,
      completionSchema: COMPLETION_SCHEMA,
      decide,
      executeTool
    });

    expect(result).toMatchObject({ ok: true, result: { ready: true } });
    const first = offeredAt(decide, 0);
    expect(first).toContain("core.state_snapshot");
    for (let call = 1; call < decide.mock.calls.length; call += 1) {
      expect(offeredAt(decide, call), `decision ${call + 1}`).toEqual(first);
    }
    expect(executeTool.mock.calls.map((call) => call[0].callId)).toEqual(["call.snap.1", "call.act.1", "call.snap.3"]);
    expect(result.trace).toMatchObject([
      { iteration: 1, callId: "call.snap.1" },
      { iteration: 2, toolId: "core.state_snapshot", resultCode: "llm_evidence_loop.already_observed" },
      { iteration: 3, callId: "call.act.1" },
      { iteration: 4, callId: "call.snap.3" },
      { iteration: 5, decision: "complete" }
    ]);
  });

  it("keeps Anthropic's cached request prefix byte-identical across decisions 1 -> 2 when an after_mutation tool is present", async () => {
    const { wires, decide } = wireCapturer([
      // Decision 1 acts right after the opening observation: previously `page.inspect` was absent on decision 1 and added on decision 2.
      { name: "page_act", input: { summary: "Act.", callId: "call.act.1", input: { target: "btn.1" } } },
      // Decision 2 observes again now that a mutation ran.
      { name: "page_inspect", input: { summary: "Look again.", callId: "call.look.2", input: { scope: "after" } } },
      // Decision 3 completes.
      { name: "complete", input: { summary: "Done.", result: { ready: true } } }
    ]);
    const executeTool = vi.fn(async ({ toolId }: { callId: string; toolId: string }) => toolId === "page.act"
      ? { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true, moved: true }, effectApplied: true }
      : { kind: "llm_evidence_tool_execution" as const, evidence: { ok: true, page: "shown" }, effectApplied: false });

    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [INSPECT_OPENING, ACT],
      draft: {},
      minToolCalls: 1,
      completionSchema: COMPLETION_SCHEMA,
      decide,
      executeTool
    });

    expect(result).toMatchObject({ ok: true, result: { ready: true } });
    expect(wires).toHaveLength(3);
    // Decision 1 and decision 2 offer the exact same Anthropic tool list, including page_inspect from decision 1.
    const names = (wire: Wire) => (wire.tools ?? []).map((tool) => tool.name);
    expect(names(wires[0]!)).toContain("page_inspect");
    expect(names(wires[1]!)).toEqual(names(wires[0]!));
    expect(names(wires[2]!)).toEqual(names(wires[0]!));
    const checked = assertMarkedPrefixesIdentical(wires);
    expect(checked, "markers checked across decisions 1 -> 2 -> 3").toBeGreaterThanOrEqual(4);
  });
});
