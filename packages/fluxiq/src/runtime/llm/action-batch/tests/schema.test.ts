import { describe, expect, it } from "vitest";
import { automationStudioAnthropicSchemaMisses, automationStudioAnthropicDecisionToolsWire } from "../../../models/providers/anthropic/index.ts";
import { automationStudioLlmDecisionRead } from "../../decision-reading/index.ts";
import { automationStudioLlmEvidenceParseDecision, automationStudioLlmEvidenceValidTools, buildAutomationStudioLlmEvidenceLoopDecisionSchema } from "../../evidence-loop-decision.ts";
import { parseAutomationStudioLlmProviderResult } from "../../harness/index.ts";
import { automationStudioLlmDecisionFromToolCall, automationStudioLlmDecisionTools } from "../../provider-task/decision-tools/index.ts";
import { automationStudioLlmActionBatchAdmits } from "../index.ts";

const run = {
  toolId: "core.run_node", description: "Run an executable node.", effect: "mutate" as const, perCallEffect: true,
  initialObservation: { input: { node: "host.internal" } },
  inputSchema: { type: "object", additionalProperties: false, required: ["node", "parameters"], properties: { node: { enum: ["host.read", "host.act", "host.internal"] }, parameters: { type: "object" }, write: { type: "boolean" } } }
};
const host = { toolId: "host.extract", description: "Extract complete records.", effect: "observe" as const, batchable: true as const, inputSchema: { type: "object", additionalProperties: false, properties: {} } };
const control = { toolId: "project.dispatch", description: "Dispatch model work.", effect: "mutate" as const, inputSchema: { type: "object" } };
const tools = [run, host, control];
const action = { kind: "tool_call", callId: "c1", toolId: "core.run_node", input: { node: "host.read", parameters: {} } };
const batch = { kind: "action_batch", actions: [action] };
const schema = {
  type: "object", additionalProperties: false, required: ["kind", "summary", "decision"],
  properties: { kind: { const: "evidence_tool_decision" }, summary: { type: "string" }, decision: buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools, undefined, true, true, true) }
};
const wrapper = (decision: unknown) => ({ kind: "evidence_tool_decision", summary: "Read the complete records, then enter the result.", decision });
const misses = (decision: unknown) => automationStudioAnthropicSchemaMisses(wrapper(decision), schema);

describe("one strict action-batch variant across native tools and readers", () => {
  it("round-trips as one native provider tool with unchanged ordered member inputs", () => {
    const offer = automationStudioLlmDecisionTools(schema)!;
    const native = offer.tools.find((tool) => tool.variant.kind === "action_batch")!;
    expect(native.name).toBe("action_batch");
    expect(native.inputSchema.required).toEqual(["summary", "actions"]);
    const wire = automationStudioAnthropicDecisionToolsWire(offer.tools);
    expect(wire.tools.some((tool) => tool.name === "action_batch")).toBe(true);
    expect(wire.tool_choice).toEqual({ type: "auto", disable_parallel_tool_use: true });
    const read = automationStudioLlmDecisionFromToolCall(offer, { name: native.name, input: { summary: "Read the data.", actions: [action, { ...action, callId: "c2", input: { node: "host.act", parameters: { allRows: true } } }] } });
    expect(read).toMatchObject({ ok: true, response: { decision: { kind: "action_batch", actions: [action, { callId: "c2", input: { parameters: { allRows: true } } }] } } });
    expect(misses(batch)).toEqual([]);
    const parsed = parseAutomationStudioLlmProviderResult({ response: wrapper(batch) }, "evidence_tool_decision", undefined, tools);
    expect(parsed.diagnostics.filter((item) => item.severity === "error")).toEqual([]);
    expect(automationStudioLlmEvidenceParseDecision(batch)).toEqual(batch);
  });

  it.each([
    { kind: "action_batch", actions: [] },
    { ...batch, toolId: "host.extract" },
    { ...batch, actions: [{ ...action, usage: { totalTokens: 1 } }] },
    { ...batch, actions: [action, action] },
    { ...batch, actions: [{ ...action, kind: "complete" }] },
    { ...batch, actions: [{ ...action, add: null }] }
  ])("refuses malformed or ambiguous batch grammar: %j", (decision) => {
    expect(automationStudioLlmEvidenceParseDecision(decision)).toBeUndefined();
    expect(automationStudioLlmDecisionRead(decision, tools)).toEqual({ decision, readings: [] });
  });

  it.each([
    { ...batch, actions: [{ ...action, extra: true }] },
    { ...batch, actions: [{ ...action, input: { ...action.input, write: true } }] },
    { ...batch, actions: [{ ...action, input: { node: "host.internal", parameters: {} } }] },
    { ...batch, actions: [{ ...action, toolId: "project.dispatch", input: {} }] }
  ])("keeps native batch members within their exact executable variants: %j", (decision) => {
    expect(misses(decision).length).toBeGreaterThan(0);
  });

  it("admits only host opt-ins and the executable node runner, ignoring spoofed input flags", () => {
    expect(automationStudioLlmActionBatchAdmits(host, {})).toBe(true);
    expect(automationStudioLlmActionBatchAdmits(run, action.input)).toBe(true);
    expect(automationStudioLlmActionBatchAdmits(run, { ...action.input, replay: "forward" })).toBe(false);
    expect(automationStudioLlmActionBatchAdmits(control, { batchable: true })).toBe(false);
    const { batchable: _flag, ...unmarked } = host;
    expect(automationStudioLlmActionBatchAdmits(unmarked, { batchable: true })).toBe(false);
    expect(automationStudioLlmActionBatchAdmits(unmarked, { batchable: false })).toBe(false);
    expect(automationStudioLlmActionBatchAdmits({ ...host, toolId: "core.run_nodes" }, {})).toBe(false);
    expect(automationStudioLlmEvidenceValidTools([host])).toBe(true);
    const invalid = { ...host, batchable: false } as unknown as typeof host;
    expect(automationStudioLlmEvidenceValidTools([invalid])).toBe(false);
    expect(buildAutomationStudioLlmEvidenceLoopDecisionSchema([control]).oneOf).toHaveLength(2);
  });

  it("keeps usage on the one response while single-call compatibility still reads", () => {
    expect(automationStudioLlmEvidenceParseDecision({ ...batch, usage: { totalTokens: 120 } })).toMatchObject({ kind: "action_batch", usage: { totalTokens: 120 } });
    expect(automationStudioLlmEvidenceParseDecision(action)).toEqual(action);
    expect(misses(action)).toEqual([]);
  });
});
