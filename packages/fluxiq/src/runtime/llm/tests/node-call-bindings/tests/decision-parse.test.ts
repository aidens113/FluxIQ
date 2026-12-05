// The decision parse of a node call: a written step, or one that runs now with bindings (t252 D1/D3, t1144 WD-3/WD-4).
import { describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../flow-authoring/draft/index.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE,
  automationStudioLlmEvidenceDecisionIssueCodes,
  automationStudioLlmEvidenceParseDecision
} from "../../../evidence-loop-decision.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../../index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, automationStudioLlmRunNodeTool } from "../../../node-tools/index.ts";

const stalled = () => new Error("stalled");
const complete = { kind: "complete", result: { flow: "ready" } };
const worked = { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true, draft: { actionId: "web.dom.click", proposes: true } };
type Shown = ReadonlyArray<{ toolId: string; value: JsonObject }>;
const shownAt = (decide: { mock: { calls: unknown[][] } }, index: number): Shown => (decide.mock.calls[index]![0] as { evidence: Shown }).evidence;

describe("the decision parse of a node call", () => {
  const nodeCall = (input: JsonObject, over: JsonObject = {}): JsonObject => ({ kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input, ...over });

  it("reads write true as add, and translates the binding forms into state bindings before the call is sent", () => {
    const input = { node: "web.output.dom-fill", parameters: { target: { handle: "t3" }, text: { $input: "query", test: "blue towels" }, labels: [{ $row: "name" }], kept: { $state: { path: "item.id" } } }, consequences: [], write: true };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(input))).toEqual({
      kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, add: true,
      input: { ...input, parameters: { target: { handle: "t3" }, text: { $state: { path: "query", fallback: "blue towels" } }, labels: [{ $state: { path: "item.name" } }], kept: { $state: { path: "item.id" } } } }
    });
    expect(automationStudioLlmEvidenceDecisionIssueCodes(nodeCall(input))).toBeUndefined();
  });

  it("keeps act beside a written call, and a written call with nothing bound is still a written call", () => {
    const input = { node: "web.output.dom-click", parameters: { target: { handle: "t3" } }, consequences: [], write: true };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(input, { act: "a2" }))).toEqual({ kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input, add: true, act: "a2" });
  });

  it("refuses a written call whose binding cannot be read, naming each path and reason", () => {
    const input = { node: "web.output.dom-fill", parameters: { text: { $input: "query" }, rows: [{ $step: 2, output: "records" }] }, consequences: [], write: true };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(input))).toBeUndefined();
    // Given no draft, a $step names nothing it could read (`../../../../flow-authoring/draft/bindings/forms.ts`).
    expect(automationStudioLlmEvidenceDecisionIssueCodes(nodeCall(input))).toEqual([
      AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE,
      `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.malformed:parameters.text`,
      `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.step_binding_not_yet:parameters.rows.0`
    ]);
  });

  // P5 (t270, t273): given the draft, a written call reads an earlier step's output.
  const listed: AutomationStudioFlowDraftStep = {
    position: 1, id: "d4", iteration: 1, actionId: "web.output.dom-extract_list", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
    input: { node: "web.output.dom-extract_list", parameters: {}, consequences: [] }, effect: "observe", effectApplied: true, disposition: "kept", proposes: true
  };
  const dropped: AutomationStudioFlowDraftStep = { ...listed, position: 2, id: "d5", disposition: "dropped" };
  const binding = { steps: [listed, dropped], nodeOf: (id: string) => (id === listed.actionId ? { outputs: [{ id: "records" }] } : undefined) };

  it("translates a $step to the earlier step's own id when it is given the draft", () => {
    const input = { node: "web.output.dom-fill", parameters: { rows: { $step: 1, output: "records", path: "name" } }, consequences: [], write: true };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(input), binding)).toEqual({
      kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, add: true,
      input: { ...input, parameters: { rows: { $state: { path: "$step.d4.records.name" } } } }
    });
    expect(automationStudioLlmEvidenceDecisionIssueCodes(nodeCall(input), binding)).toBeUndefined();
  });

  it("refuses a $step the draft cannot answer, with the step reason and its path", () => {
    const input = { node: "web.output.dom-fill", parameters: { later: { $step: 3, output: "records" }, gone: { $step: 2, output: "records" }, port: { $step: 1, output: "rows" } }, consequences: [], write: true };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(input), binding)).toBeUndefined();
    expect(automationStudioLlmEvidenceDecisionIssueCodes(nodeCall(input), binding)).toEqual([
      AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE,
      `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.step_missing:parameters.later`,
      `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.step_not_usable:parameters.gone`,
      `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.step_output_unknown:parameters.port`
    ]);
  });

  // t1144 (WD-3, WD-4): where a value comes from is said in the call that uses it, so a call that runs now may hold an input or an
  // earlier step's output. It is sent what they resolve to in this run, and `bound`, the call as written, is what its step keeps.
  it("sends a call that runs now the values its input and earlier-output bindings resolve to, and keeps the call as written beside them", () => {
    const rows: JsonObject = {};
    Object.defineProperty(rows, "rows", { value: [{ code: "S-4406" }], enumerable: false });
    const context = { ...binding, nodeOf: () => ({ outputs: [{ id: "rows" }] }), inputs: { units: 7, pin: "4321" }, secrets: new Set(["pin"]), outputsOf: (id: string) => (id === "d4" ? rows : undefined) };
    for (const write of [undefined, false]) {
      const input: JsonObject = { node: "store.take", parameters: { code: { $step: 1, output: "rows", path: "0.code" }, count: { $input: "units" }, key: { $input: "pin" }, y: 45 }, consequences: [], ...(write === undefined ? {} : { write }) };
      expect(automationStudioLlmEvidenceParseDecision(nodeCall(input), context), JSON.stringify(input)).toEqual({
        kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
        input: { ...input, parameters: { code: "S-4406", count: 7, key: "4321", y: 45 } },
        bound: { ...input, parameters: { code: { $state: { path: "$step.d4.rows.0.code" } }, count: { $state: { path: "units", fallback: 7 } }, key: { $state: { path: "pin" } }, y: 45 } }
      });
      expect(automationStudioLlmEvidenceDecisionIssueCodes(nodeCall(input), context)).toBeUndefined();
    }
    // With no input of that name, a test value is what it runs with now, as a written step's would be.
    const tested = { node: "store.take", parameters: { text: { $input: "query", test: "towels" } }, consequences: [] };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(tested))).toMatchObject({ input: { parameters: { text: "towels" } }, bound: { parameters: { text: { $state: { path: "query", fallback: "towels" } } } } });
  });

  it("refuses a call that runs now with a row, which only a repeat's pass has, or a binding this run cannot resolve", () => {
    const refusedOf = (parameters: JsonObject) => automationStudioLlmEvidenceDecisionIssueCodes(nodeCall({ node: "web.output.dom-fill", parameters, consequences: [] }), binding);
    expect(refusedOf({ deep: [{ $row: "name" }] })).toEqual([AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.row_needs_write:parameters.deep.0`]);
    expect(refusedOf({ kept: { $state: { path: "item.id" } } })).toEqual([AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.row_needs_write:parameters.kept`]);
    // Step 1 ran before this loop holds its answer: nothing it answered is here to send.
    expect(refusedOf({ text: { $step: 1, output: "records", path: "name" } })).toEqual([AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.unresolved:parameters.text`]);
    expect(automationStudioLlmEvidenceParseDecision(nodeCall({ node: "web.output.dom-fill", parameters: { deep: [{ $row: "name" }] }, consequences: [] }), binding)).toBeUndefined();
  });

  it("leaves every other call as it was", () => {
    const live = { node: "web.output.dom-fill", parameters: { text: "towels" }, consequences: [] };
    expect(automationStudioLlmEvidenceParseDecision(nodeCall(live))).toEqual({ kind: "tool_call", callId: "c1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input: live });
    const other = { kind: "tool_call", callId: "c1", toolId: "go", input: { text: { $row: "name" }, write: true } };
    expect(automationStudioLlmEvidenceParseDecision(other)).toEqual(other);
    expect(automationStudioLlmEvidenceDecisionIssueCodes(other)).toBeUndefined();
    expect(automationStudioLlmEvidenceDecisionIssueCodes({ kind: "tool_call", callId: "c1" })).toBeUndefined();
  });

  it("is refused through the loop's unusable-decision path, which tells the model why and asks again", async () => {
    const runNode = automationStudioLlmRunNodeTool({ nodeIds: ["web.output.dom-fill"] })!;
    const decide = vi.fn()
      .mockResolvedValueOnce(nodeCall({ node: "web.output.dom-fill", parameters: { text: { $row: "name" } }, consequences: [] }))
      .mockResolvedValueOnce(nodeCall({ node: "web.output.dom-fill", parameters: { text: { $input: "query" } }, consequences: [], write: true }, { callId: "c2" }))
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValue(worked);
    await runAutomationStudioLlmEvidenceLoop({ tools: [runNode], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(executeTool).not.toHaveBeenCalled();
    const first = shownAt(decide, 1).find((entry) => entry.toolId === "core.decision_check")!.value;
    expect(first.issueCodes).toEqual([AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.row_needs_write:parameters.text`]);
    expect(String(first.instruction)).toContain("in a written step only (row_needs_write: a row exists only in a repeat's pass)");
    const second = shownAt(decide, 2).find((entry) => entry.toolId === "core.decision_check")!.value;
    expect(second.issueCodes).toEqual([AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE, `${AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE}.malformed:parameters.text`]);
    expect(String(second.instruction)).toContain("\"test\"");
  });
});
