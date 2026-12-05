// The draft the model authors (user, 2026-09-30: "IT SHOULD NOT JUST BLINDLY
// ADD EACH STEP THAT IT TOOK ONE BY ONE IN ORDER. IT SHOULD ONLY ADD STEPS IN A
// WAY THAT MAKE AN INTELLIGENT FLOW!"), the acts checklist beside it (audit A1,
// cause 1), and what progress means once it is authored (audit A1, cause 2).
import { describe, expect, it, vi } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { buildAutomationStudioLlmEvidenceLoopDecisionSchema, runAutomationStudioLlmEvidenceLoop } from "../../index.ts";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_BINDING_REFUSED_CODE,
  AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION,
  AUTOMATION_STUDIO_LLM_EVIDENCE_TOOL_EXECUTION_KEYS,
  automationStudioLlmEvidenceDecisionIssueCodes,
  automationStudioLlmEvidenceParseDecision,
  automationStudioLlmEvidenceParseToolExecutionResult,
  automationStudioLlmEvidenceToolResultInvalidCode
} from "../../evidence-loop-decision.ts";
import { automationStudioLlmEvidenceCallRecord } from "../call-record.ts";
import {
  AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
  AUTOMATION_STUDIO_NODE_OUTPUTS_KEY,
  AUTOMATION_STUDIO_NODE_WRITTEN_CODE,
  automationStudioFlowBootstrapDraftNodeStep,
  automationStudioLlmRunNodeTool
} from "../../node-tools/index.ts";
import { automationStudioLlmEvidenceAuthoredProgress } from "../../evidence-progress/index.ts";
import { AUTOMATION_STUDIO_FLOW_DRAFT_ROUTE_PLACE_VALUE, type AutomationStudioFlowDraftStep } from "../../../flow-authoring/draft/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop.ts";

const go = { toolId: "go", description: "Go or press.", inputSchema: { type: "object" }, effect: "mutate" as const };
const stalled = () => new Error("stalled");
const complete = { kind: "complete", result: { flow: "ready" } };
const worked = { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true, draft: { actionId: "web.dom.click", proposes: true } };
const failed = { kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "web.action.failed" }, effectApplied: false, draft: { actionId: "web.dom.click", proposes: false } };
const call = (index: number, over: JsonObject = {}) => ({ kind: "tool_call", callId: `call.${index}`, toolId: "go", input: { target: `#t${index}` }, ...over });
type Shown = ReadonlyArray<{ toolId: string; value: JsonObject }>;
const shownAt = (decide: { mock: { calls: unknown[][] } }, index: number): Shown => (decide.mock.calls[index]![0] as { evidence: Shown }).evidence;

describe("a step the model runs", () => {
  it("parses explicit repeat removal, withholding mixed edits rather than changing an act or argument", () => {
    expect(automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "unrepeat" }] }))
      .toEqual({ kind: "amend_draft", amendments: [{ step: 2, change: "unrepeat" }] });
    for (const extra of [{ act: "a2" }, { input: { target: "other" } }, { over: 1 }, { settings: { attempts: 2 } }]) {
      expect(automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "unrepeat", ...extra }] })).toBeUndefined();
    }
  });

  it("a mistaken repeat can be removed in the authoring loop without another tool call or losing the act", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call(1, { add: true }))
      .mockResolvedValueOnce(call(2, { act: "a2.quantity" }))
      .mockResolvedValueOnce({ kind: "amend_draft", amendments: [{ step: 2, change: "repeat", over: 1 }] })
      .mockResolvedValueOnce({ kind: "amend_draft", amendments: [{ step: 2, change: "unrepeat" }] })
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValue(worked);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.ok).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(2);
    expect(result.steps[1]).toMatchObject({ disposition: "kept", acts: ["a2.quantity"] });
    expect(result.steps[1]!.routing).toBeUndefined();
  });

  // Where the framework drafts the Flow (t1037, user 2026-11-25), a step that worked is in it with or without add.
  it("is in the Flow once it worked, with or without add, as the framework drafts it", async () => {
    const decide = vi.fn().mockResolvedValueOnce(call(1)).mockResolvedValueOnce(call(2, { add: true })).mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.map((step) => [step.id, step.disposition, step.drafted])).toEqual([["d1", "kept", "in"], ["d2", "kept", "in"]]);
    // The draft the next decision reads says so, in the framework's telling.
    const draft = shownAt(decide, 1).find((entry) => entry.toolId === "core.flow_draft")!.value;
    expect(JSON.stringify(draft)).toContain("\"inResult\":true");
    expect(String(draft.instruction)).toContain("Core drafts the Flow from the calls that worked");
  });

  it("names the act it does when added with act, and a failed call added is still out", async () => {
    const decide = vi.fn().mockResolvedValueOnce(call(1, { act: "a2" })).mockResolvedValueOnce(call(2, { add: true })).mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValueOnce(worked).mockResolvedValueOnce(failed);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.map((step) => [step.id, step.disposition, step.acts])).toEqual([["d1", "kept", ["a2"]], ["d2", "taken", undefined]]);
  });

  it("is named for an act later by a keep edit, which makes it the model's step", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call(1, { add: true }))
      .mockResolvedValueOnce(call(2))
      .mockResolvedValueOnce({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", act: "a1" }] })
      .mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.map((step) => [step.id, step.position, step.disposition, step.acts, step.drafted])).toEqual([["d1", 1, "kept", undefined, "in"], ["d2", 2, "kept", ["a1"], undefined]]);
  });
});

describe("the grammar a call authors with", () => {
  it("offers add and act on a call only where the loop keeps a draft", () => {
    const authored = JSON.stringify(buildAutomationStudioLlmEvidenceLoopDecisionSchema([go], { type: "object" }, true, false, true));
    const undrafted = JSON.stringify(buildAutomationStudioLlmEvidenceLoopDecisionSchema([go], { type: "object" }, true, false));
    expect(authored).toContain("\"add\"");
    expect(authored).toContain("\"act\"");
    expect(undrafted).not.toContain("\"act\"");
  });

  it("reads add and act, and an act implies add; an act that is not an id is refused", () => {
    expect(automationStudioLlmEvidenceParseDecision({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, act: "a3" })).toEqual({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, add: true, act: "a3" });
    expect(automationStudioLlmEvidenceParseDecision({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, add: false })).toEqual({ kind: "tool_call", callId: "c1", toolId: "go", input: {} });
    expect(automationStudioLlmEvidenceParseDecision({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, act: "save the kettle" })).toBeUndefined();
    const amendment = automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", act: "a1" }] });
    expect(amendment).toEqual({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", act: "a1" }] });
  });
});

// `place` in the grammar (t273 S2, D phase 2): the places on the route the
// person named that a step is on, by the draft's ids for them
// (`../../../flow-draft/route-places/place-value.ts`), read exactly as `act`
// is: on a call it implies add, because only a step in the Flow is on the
// route; a value that is not one of the ids refuses the call as a mistyped act
// id does; and an amendment carrying one is left out while the rest stands.
describe("the grammar of place", () => {
  const placed = (extra: JsonObject) => ({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, ...extra });

  it.each(["r1", "r1,r2", "r2,r1", "none", "r20"])("reads place %s on a call, and it implies add", (place) => {
    expect(automationStudioLlmEvidenceParseDecision(placed({ place }))).toEqual({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, add: true, place });
  });

  it("reads place beside act", () => {
    expect(automationStudioLlmEvidenceParseDecision(placed({ act: "a2", place: "r3" }))).toEqual({ kind: "tool_call", callId: "c1", toolId: "go", input: {}, add: true, act: "a2", place: "r3" });
  });

  it.each([["r0"], ["r1, r2"], ["R1"], ["a1"], [""], ["none,r1"], [1], [["r1"]]] as JsonValue[][])("refuses the call for place %j, as for an act that is not an id", (place) => {
    expect(automationStudioLlmEvidenceParseDecision(placed({ place }))).toBeUndefined();
  });

  it("reads place on an amendment beside the change and its act", () => {
    expect(automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", place: "r1,r2" }, { step: 3, change: "keep", act: "a1", place: "none" }] }))
      .toEqual({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", place: "r1,r2" }, { step: 3, change: "keep", act: "a1", place: "none" }] });
  });

  it("leaves out an amendment whose place is not one of the ids, and keeps the rest", () => {
    expect(automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", place: "Friends" }, { step: 3, change: "keep", place: "r2" }] }))
      .toEqual({ kind: "amend_draft", amendments: [{ step: 3, change: "keep", place: "r2" }] });
    expect(automationStudioLlmEvidenceParseDecision({ kind: "amend_draft", amendments: [{ step: 2, change: "keep", place: "r1 r2" }] })).toBeUndefined();
  });

  it("is explained, with the ids' pattern, on the first call that can act, offered bare on every other, and not offered outside authoring", () => {
    const look: AutomationStudioLlmEvidenceTool = { toolId: "web.find_on_page", description: "Finds.", effect: "observe", inputSchema: { type: "object" } };
    const places = (authoring: boolean): Array<JsonObject | undefined> =>
      ((buildAutomationStudioLlmEvidenceLoopDecisionSchema([look, go], { type: "object" }, false, false, authoring).oneOf) as JsonObject[])
        .map((variant) => (variant.properties as JsonObject).place as JsonObject | undefined);
    const [onLook, onGo] = places(true);
    expect(onLook).toEqual({ type: "string" });
    expect(onGo).toMatchObject({ type: "string", pattern: AUTOMATION_STUDIO_FLOW_DRAFT_ROUTE_PLACE_VALUE.source });
    expect(onGo?.description).toMatch(/r1,r2/u);
    expect(onGo?.description).not.toMatch(/add/u);
    expect(new RegExp(onGo!.pattern as string, "u").test("r1,r2")).toBe(true);
    expect(places(false)).toEqual([undefined, undefined]);
  });
});

describe("the acts checklist beside the draft", () => {
  it("is shown from the first decision, before any step has run", async () => {
    const acts = [{ id: "a1", verb: "add", quote: "add the kettle to the cart", todo: "no_step_added" }];
    const decide = vi.fn().mockResolvedValueOnce(call(1, { act: "a1" })).mockResolvedValueOnce(complete);
    await runAutomationStudioLlmEvidenceLoop({
      tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), dryRun: false, unusableDecisions: { stalled },
      draft: { acts: () => acts, actsMissing: () => ["a1"] }
    });
    const first = shownAt(decide, 0).find((entry) => entry.toolId === "core.flow_draft")!.value;
    expect(first).toMatchObject({ acts, steps: [] });
  });
});

describe("progress, where the model authors its draft", () => {
  // `run-munwmfrs-b81bbc65`'s shape: open, add, open cart, again and again.
  // Every call applied, and every one used to clear the guard.
  it("is not a call that lands on a state the build was already in, and the redirect names the acts still owed", async () => {
    const states = ["s0", "sA", "sA", "sB", "sB", "sA", "sA", "sB", "sB", "sA", "sA", "sB"];
    // Twenty calls, then the model's script runs out: no count of turns ends the loop (t1056).
    const decide = vi.fn().mockImplementation(async ({ iteration }: { iteration: number }) => {
      if (iteration > 20) throw new Error("script exhausted");
      return call(iteration);
    });
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), dryRun: false, unusableDecisions: { stalled },
      captureStateDigest: () => states.shift(),
      draft: { acts: () => [{ id: "a1", verb: "add", quote: "add the kettle", todo: "no_step_added" }], actsMissing: () => ["a1"] }
    });
    // Two new states, then revisits: steered from the third, never stopped by a count (t1049, t1056), until the script ends.
    expect(result).toMatchObject({ ok: false, code: "llm_evidence_loop.invalid_decision" });
    expect(decide).toHaveBeenCalledTimes(21);
    // The first redirect, at the third step without progress.
    const redirect = Array.from({ length: 20 }, (_, index) => shownAt(decide, index).find((entry) => entry.toolId === "core.no_progress")?.value).find((value) => value !== undefined);
    expect(redirect).toMatchObject({ actsMissing: ["a1"] });
    expect(String(redirect?.instruction)).toContain("does a1");
  });

  // t1037: a step the framework drafted in is the call's own landing, not progress; an act done is.
  it("is an act done, wherever the page went", async () => {
    const states = ["s0", "sA", "sA", "sA", "sA", "sA", "sA", "sA"];
    const decide = vi.fn()
      .mockResolvedValueOnce(call(1)).mockResolvedValueOnce(call(2)).mockResolvedValueOnce(call(3, { act: "a1" })).mockResolvedValueOnce(call(4))
      .mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), dryRun: false, unusableDecisions: { stalled },
      captureStateDigest: () => states.shift(),
      draft: { actsMissing: (steps) => (steps.some((step) => step.disposition === "kept" && step.acts?.includes("a1")) ? [] : ["a1"]) }
    });
    expect(result.ok).toBe(true);
  });

  it("is not a step put back that was in the Flow before, nor an act undone and done again", () => {
    const step = (id: string, disposition: AutomationStudioFlowDraftStep["disposition"]): AutomationStudioFlowDraftStep =>
      ({ id, position: 1, iteration: 1, actionId: "x", input: {}, effect: "mutate", effectApplied: true, proposes: true, disposition });
    const steps = [step("d1", "taken")];
    let missing = ["a1"];
    const progress = automationStudioLlmEvidenceAuthoredProgress({ steps, actsMissing: () => missing });
    expect(progress.advanced()).toBe(false);
    steps[0]!.disposition = "kept";
    expect(progress.advanced()).toBe(true);
    steps[0]!.disposition = "exploratory";
    expect(progress.advanced()).toBe(false);
    steps[0]!.disposition = "kept";
    expect(progress.advanced()).toBe(false);
    missing = [];
    expect(progress.advanced()).toBe(true);
    missing = ["a1"];
    expect(progress.advanced()).toBe(false);
    missing = [];
    expect(progress.advanced()).toBe(false);
  });
});

// The decision schema's authoring properties, explained once (t235). `add`
// and `act` were offered on every tool variant with the same two sentences,
// 468 characters a tool on every decision of a build. They are still offered
// on every variant -- a look's call can carry a draft statement that proposes
// a step, so no variant may lose them -- but explained only on the first call
// that can act.
describe("authoring properties in the decision schema", () => {
  const look = (toolId: string): AutomationStudioLlmEvidenceTool => ({
    toolId, description: `${toolId} looks.`, effect: "observe", inputSchema: { type: "object", additionalProperties: false, properties: {} }
  });
  const library: AutomationStudioLlmEvidenceTool = {
    toolId: "core.run_node", description: "Runs a node.", effect: "mutate", perCallEffect: true,
    inputSchema: { type: "object", additionalProperties: false, properties: { node: { type: "string" } } }
  };
  const variants = (tools: AutomationStudioLlmEvidenceTool[], authoring = true): Array<{ toolId: string; properties: JsonObject }> =>
    ((buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools, { type: "object" }, false, false, authoring).oneOf) as JsonObject[]).filter((variant) => ((variant.properties as JsonObject).kind as JsonObject).const === "tool_call").map((variant) => { // The action_batch variant is not a call; its own authoring properties are held bare by the cost test below.
      const properties = variant.properties as JsonObject;
      return { toolId: (properties.toolId as JsonObject).const as string, properties };
    });

  it("explains add and act on the first call that can act, and offers them bare on every other", () => {
    const shown = variants([look("web.find_on_page"), look("web.describe_element"), library, look("core.describe_nodes")]);
    for (const variant of shown.filter((candidate) => candidate.toolId !== "core.describe_nodes")) { // A core tool is never a step (`loop-decision/tests/tool-schema.test.ts`).
      const add = variant.properties.add as JsonObject;
      const act = variant.properties.act as JsonObject;
      expect(add.type).toBe("boolean");
      expect(act.pattern).toBe("^a[1-9][0-9]{0,2}([.][a-z]{1,16})?$");
      if (variant.toolId === "core.run_node") {
        expect(add.description).toMatch(/joins the Flow by itself/u);
        expect(act.description).toMatch(/acts checklist/u);
      } else {
        expect(add.description).toBeUndefined();
        expect(act.description).toBeUndefined();
      }
    }
  });

  it("explains them on the first call when none can act", () => {
    const shown = variants([look("web.find_on_page"), look("web.describe_element")]);
    expect((shown[0]!.properties.add as JsonObject).description).toBeTypeOf("string");
    expect((shown[1]!.properties.add as JsonObject).description).toBeUndefined();
  });

  it("offers neither where the model does not author its draft", () => {
    for (const variant of variants([look("web.find_on_page"), library], false)) {
      expect(variant.properties.add).toBeUndefined();
      expect(variant.properties.act).toBeUndefined();
    }
  });

  it("costs one explanation, not one a tool", () => {
    const tools = [look("web.detect_repeating_structure"), look("web.find_on_page"), look("web.describe_element"), library, look("core.describe_nodes")];
    const authored = JSON.stringify(buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools, { type: "object" }, false, false, true)).length;
    const plain = JSON.stringify(buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools, { type: "object" }, false, false, false)).length;
    // One explained triple plus four bare triples over the schema with none:
    // `place` (t273 S2, D phase 2) adds its explanation once, about 230
    // characters, and an unexplained `{"type":"string"}` -- 26 -- to each other
    // tool; measured 1,235 in all, against 907 for the pair before it.
    expect(authored - plain).toBeLessThan(468 + 280 + 4 * (120 + 30));
  });
});

// The words of the control a step acted on, from the caller's draft statement
// to the core.flow_draft entry the model reads -- and never into the Flow.
// Live run `run-muqiho5c-e830ce01` pressed "Not now" (t1082) and the draft it
// was shown said only `input: {target: {handle: "t1082"}}`. It then added that
// step as its "put three in my cart" act, completed, and the cart was empty.
const pressTool = { toolId: "press", description: "Press a control.", inputSchema: { type: "object" }, effect: "mutate" as const };
const controlPage = "t1009 button \"Add to cart\"\nt1082 button \"Not now\"";
// What a caller returned, as the loop receives it: JSON it has not read yet.
const execution = (control: unknown, evidence: JsonObject = { ok: true, control: "Not now", page: controlPage }): JsonValue => ({
  kind: "llm_evidence_tool_execution",
  evidence,
  effectApplied: true,
  draft: { actionId: "web.output.dom-click", input: { node: "web.output.dom-click", parameters: { target: { handle: "t1082" } }, consequences: [] }, effect: "mutate", proposes: true, control }
}) as JsonValue;

describe("the control's words on a call's draft statement", () => {
  it("are read on the parse path when the call's own evidence showed them", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(execution("Not now"), "mutate")?.draft?.control).toBe("Not now");
  });

  it("are withheld, never refused, when the call's evidence did not show them or they are not plain words", () => {
    for (const control of ["Place order", "<b>Not now</b>", 42, { name: "Not now" }, ""]) {
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(execution(control), "mutate");
      expect(parsed?.effectApplied, JSON.stringify(control)).toBe(true);
      expect(parsed?.draft, JSON.stringify(control)).not.toHaveProperty("control");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(execution(control), "mutate")).toBeUndefined();
    }
  });

  it("are whole, past the 120 characters they were once cut to", () => {
    const long = `Not now ${"really ".repeat(40)}`.trim();
    const control = automationStudioLlmEvidenceParseToolExecutionResult(execution(long, { page: long }), "mutate")?.draft?.control;
    expect(control).toBe(long);
  });

  it("are copied onto the call's record", () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(execution("Not now"), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).control).toBe("Not now");
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("control");
  });
});

describe("the draft the model is shown", () => {
  it("names the control each step pressed beside its input", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.1", toolId: "press", input: { target: "t1082" } })
      .mockResolvedValueOnce({ kind: "complete", result: { flow: "ready" } });
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [pressTool], decide, executeTool: vi.fn().mockResolvedValue(execution("Not now")), dryRun: false, unusableDecisions: { stalled: () => new Error("stalled") } });
    expect(result.steps[0]?.control).toBe("Not now");
    const shown = (decide.mock.calls[1]![0] as { evidence: Shown }).evidence.find((entry) => entry.toolId === "core.flow_draft")!.value;
    const line = (shown.steps as JsonObject[])[0]!;
    expect(line).toMatchObject({ step: 1, input: { node: "web.output.dom-click", parameters: { target: { handle: "t1082" } }, consequences: [] }, control: "Not now" });
  });
});

describe("the Flow a draft is written into", () => {
  it("never carries the control's words in a step's parameters", () => {
    const written = automationStudioFlowBootstrapDraftNodeStep({
      position: 1, iteration: 1, callId: "call.1", actionId: "web.output.dom-click", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
      input: { node: "web.output.dom-click", parameters: { target: { handle: "t1082" } }, consequences: [] },
      ranWith: { node: "web.output.dom-click", parameters: { selector: "#dismiss" }, consequences: [] },
      effect: "mutate", effectApplied: true, disposition: "kept", proposes: true, control: "Not now"
    });
    expect(written?.entries?.map((entry) => entry.key)).toEqual(["selector", "consequences"]);
    expect(JSON.stringify(written)).not.toContain("Not now");
  });
});

// The host's statement that a press answered a layer standing in front of the
// page -- a dialog, a consent wall, a covering popup -- that was gone after it
// (t174-w60, case 2). Only `true` travels; anything else is the host saying
// nothing, and the call's result is never lost over it.
const interrupting = (interruption: unknown): JsonValue => ({
  kind: "llm_evidence_tool_execution",
  evidence: { ok: true },
  effectApplied: true,
  draft: { actionId: "web.output.dom-click", input: { target: { handle: "t1082" } }, effect: "mutate", proposes: true, interruption }
}) as JsonValue;

describe("a call's statement that it answered an interruption", () => {
  it("is carried on the parse path when it is true", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(interrupting(true), "mutate")?.draft?.interruption).toBe(true);
  });

  it("is withheld, never refused, when it is anything but true", () => {
    for (const interruption of ["yes", 1, false, "true", { layer: "dialog" }]) {
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(interrupting(interruption), "mutate");
      expect(parsed?.effectApplied, JSON.stringify(interruption)).toBe(true);
      expect(parsed?.draft, JSON.stringify(interruption)).not.toHaveProperty("interruption");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(interrupting(interruption), "mutate"), JSON.stringify(interruption)).toBeUndefined();
    }
  });

  it("is copied onto the call's record, and onto the step the loop appends", async () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(interrupting(true), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).interruption).toBe(true);
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("interruption");
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "call.1", toolId: "press", input: { target: "t1082" } })
      .mockResolvedValueOnce({ kind: "complete", result: { flow: "ready" } });
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [pressTool], decide, executeTool: vi.fn().mockResolvedValue(interrupting(true)), dryRun: false, unusableDecisions: { stalled: () => new Error("stalled") } });
    expect(result.steps[0]?.interruption).toBe(true);
  });
});

// The host's statement that a press flipped whether the control it pressed is
// chosen, under the control's own handle (t174-w94/w103). Core pairs a press
// with a later one that flips the same control back and takes both out of the
// Flow (`../../../flow-draft/reversal.ts`). Live run `run-murwd8le-79e735a8`
// kept one half and brought the other in as an opener; `run-musp8nz1-dbd3905a`
// added both halves itself, each for `a1.colour`.
const toggling = (toggle: unknown, states?: { before: string; after: string }, effect: "observe" | "mutate" = "mutate"): JsonValue => ({
  kind: "llm_evidence_tool_execution",
  evidence: { ok: true },
  effectApplied: true,
  ...(states ? { stateDigests: states } : {}),
  draft: { actionId: "web.output.dom-click", input: { target: { handle: "t941" } }, effect, proposes: true, ...(toggle === undefined ? {} : { toggle }) }
}) as JsonValue;

describe("a call's statement that its press flipped the control it pressed", () => {
  it("is carried on the parse path", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(toggling({ key: "t941", to: "off" }), "mutate")?.draft?.toggle).toEqual({ key: "t941", to: "off" });
  });

  it("is withheld, never refused, when malformed or on a statement that changed nothing", () => {
    const cases: Array<[unknown, "observe" | "mutate"]> = [[{ key: "<b>", to: "off" }, "mutate"], [{ key: "t941", to: "maybe" }, "mutate"], ["on", "mutate"], [{}, "mutate"], [{ key: "t941", to: "on", by: "x" }, "mutate"], [{ key: "t941", to: "on" }, "observe"]];
    for (const [toggle, effect] of cases) {
      const value = toggling(toggle, undefined, effect);
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(value, "mutate");
      expect(parsed?.effectApplied, JSON.stringify(toggle)).toBe(true);
      expect(parsed?.draft, JSON.stringify(toggle)).not.toHaveProperty("toggle");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(value, "mutate"), JSON.stringify(toggle)).toBeUndefined();
    }
  });

  it("is copied onto the call's record", () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(toggling({ key: "t941", to: "on" }), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).toggle).toEqual({ key: "t941", to: "on" });
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("toggle");
  });

  it("a loop that presses a control off, then on, then the next press leaves the pair out of the Flow", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call(1, { add: true })).mockResolvedValueOnce(call(2)).mockResolvedValueOnce(call(3, { add: true }))
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn()
      .mockResolvedValueOnce(toggling({ key: "t941", to: "off" }, { before: "s0", after: "s1" }))
      .mockResolvedValueOnce(toggling({ key: "t941", to: "on" }, { before: "s1", after: "s2" }))
      .mockResolvedValueOnce(toggling(undefined, { before: "s2", after: "s3" }));
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.map((step) => [step.disposition, step.drafted])).toEqual([["taken", "undone"], ["taken", "undone"], ["kept", "in"]]);
    expect(result.steps.map((step) => step.cancels)).toEqual(["d2", "d1", undefined]);
  });

  it("run musp8nz1: Space Grey off then on, both added for a1.colour, both leave the Flow and neither keeps the act", async () => {
    const decide = vi.fn()
      .mockResolvedValueOnce(call(1, { add: true }))
      .mockResolvedValueOnce(call(2, { add: true, act: "a1.colour" }))
      .mockResolvedValueOnce(call(3, { add: true, act: "a1.colour" }))
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn()
      .mockResolvedValueOnce(toggling(undefined, { before: "s0", after: "s1" }))
      .mockResolvedValueOnce(toggling({ key: "t941", to: "off" }, { before: "s1", after: "s2" }))
      .mockResolvedValueOnce(toggling({ key: "t941", to: "on" }, { before: "s2", after: "s3" }));
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps.map((step) => [step.id, step.disposition, step.acts, step.cancels])).toEqual([
      ["d1", "kept", undefined, undefined], ["d2", "taken", undefined, "d3"], ["d3", "taken", undefined, "d2"]
    ]);
    // The draft the completing decision read says why both are out, and where an act about the colour belongs.
    const draft = shownAt(decide, 3).find((entry) => entry.toolId === "core.flow_draft")!.value as { steps: Array<Record<string, unknown>> };
    expect(String(draft.steps[1]!.out)).toContain("step 3 pressed the same control back");
    expect(String(draft.steps[1]!.out)).toContain("already chosen before step 2");
  });
});

// The host's statement of what a press changed on the page it stayed on (t285,
// week report W1): Core reads which step did an act from what the step did --
// the cart count rose, "Added to cart" appeared -- and not from the model's
// label alone. Run `run-muqiho5c-e830ce01` named its add-to-cart act on "Not now".
const CART_PAGE: JsonValue = { ok: true, page: "t5 \"Cart (3)\"\nt7 \"Added to cart\"", outcome: { changed: ["t5 \"Cart (3)\" was \"Cart (2)\"", "t7 \"Added to cart\" appeared", "t9 \"Only 2 left\" gone"] } };
const changing = (changed: unknown, effect: "observe" | "mutate" = "mutate", states?: { before: string; after: string }): JsonValue => ({
  kind: "llm_evidence_tool_execution",
  evidence: CART_PAGE,
  effectApplied: true,
  ...(states ? { stateDigests: states } : {}),
  draft: { actionId: "web.output.dom-click", input: { target: { handle: "t6" } }, effect, proposes: true, ...(changed === undefined ? {} : { changed }) }
}) as JsonValue;
const CART_CHANGES = [{ words: "Cart (3)", how: "rose" }, { words: "Added to cart", how: "appeared" }, { words: "Only 2 left", how: "went" }];

describe("a call's statement of what its press changed on the page", () => {
  it("is carried on the parse path, in page order, when every line's words were shown in the call's evidence", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(changing(CART_CHANGES), "mutate")?.draft?.changed).toEqual(CART_CHANGES);
    expect(automationStudioLlmEvidenceParseToolExecutionResult(changing([{ words: "Cart (3)", how: "reads" }]), "mutate")?.draft?.changed).toEqual([{ words: "Cart (3)", how: "reads" }]);
  });

  it("withholds a bad entry, never refusing the result, and keeps the rest", () => {
    const bad: unknown[] = [
      { words: "Proceed to checkout", how: "appeared" }, // never shown in this call's evidence
      { words: "Cart (3)", how: "grew" }, // not one of the four
      { words: "Cart (3)", how: "rose", at: "t5" }, // a key too many
      { words: "Cart (3)" }, // a key too few
      { words: 3, how: "rose" }, "Cart (3)", null, { words: "<b>Cart (3)</b>", how: "rose" }, { words: "", how: "went" }
    ];
    const value = changing([...bad.slice(0, 4), CART_CHANGES[0], ...bad.slice(4), CART_CHANGES[1]]);
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(value, "mutate");
    expect(parsed?.effectApplied).toBe(true);
    expect(parsed?.draft?.changed).toEqual(CART_CHANGES.slice(0, 2));
    expect(automationStudioLlmEvidenceToolResultInvalidCode(value, "mutate")).toBeUndefined();
  });

  it("is absent when nothing is left, when it is no list, and on a statement that changed nothing", () => {
    const cases: Array<[unknown, "observe" | "mutate"]> = [
      [[{ words: "Proceed to checkout", how: "appeared" }], "mutate"], [[], "mutate"], [{ words: "Cart (3)", how: "rose" }, "mutate"], ["Cart (3)", "mutate"],
      [CART_CHANGES, "observe"]
    ];
    for (const [changed, effect] of cases) {
      const value = changing(changed, effect);
      const parsed = automationStudioLlmEvidenceParseToolExecutionResult(value, "mutate");
      expect(parsed?.effectApplied, JSON.stringify(changed)).toBe(true);
      expect(parsed?.draft, JSON.stringify(changed)).not.toHaveProperty("changed");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(value, "mutate"), JSON.stringify(changed)).toBeUndefined();
    }
    // Every line the host states, past the sixteen that once withheld the list whole.
    expect(automationStudioLlmEvidenceParseToolExecutionResult(changing(Array.from({ length: 40 }, () => CART_CHANGES[0])), "mutate")?.draft?.changed).toHaveLength(40);
  });

  it("is copied onto the call's record, and onto the step the loop appends", async () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(changing(CART_CHANGES), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).changed).toEqual(CART_CHANGES);
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("changed");
    const decide = vi.fn().mockResolvedValueOnce(call(1, { add: true })).mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValueOnce(changing(CART_CHANGES, "mutate", { before: "s0", after: "s1" }));
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps[0]).toMatchObject({ disposition: "kept", changed: CART_CHANGES });
  });
});

// Live run `run-muqiojz4-04a7a8fc` (t193, bigbox): every press was a draft line
// with only a handle, and the model named a "×" closing a chat overlay as its
// add-to-cart act. The loop now keeps the domain's words for each call on its
// step, and the draft line shows them as `does`.
describe("the draft says which control each step named", () => {
  const press = (index: number, handle: string, over: JsonObject = {}) => ({ kind: "tool_call", callId: `press.${index}`, toolId: "go", input: { target: { handle } }, ...over });
  const names: Record<string, string> = { t667: "12 Double Rolls", t1091: "×" };
  const named = (_call: { toolId: string; value: JsonObject }): unknown => {
    const handle = (_call.value.target as { handle?: string } | undefined)?.handle;
    return handle && names[handle] ? { target: names[handle] } : undefined;
  };

  it("keeps the domain's words on the step and shows them as does, beside the handle the model wrote", async () => {
    const describeCall = vi.fn(named);
    const decide = vi.fn()
      .mockResolvedValueOnce(press(1, "t667", { add: true }))
      .mockResolvedValueOnce(press(2, "t1091"))
      .mockResolvedValueOnce(press(3, "t404"))
      .mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), describeCall: describeCall as never, dryRun: false, unusableDecisions: { stalled } });

    expect(result.ok).toBe(true);
    expect(result.steps.map((step: AutomationStudioFlowDraftStep) => step.words)).toEqual([{ target: "12 Double Rolls" }, { target: "×" }, undefined]);
    expect(describeCall).toHaveBeenCalledWith({ toolId: "go", value: { target: { handle: "t1091" } } });
    const draft = shownAt(decide, 3).find((entry) => entry.toolId === "core.flow_draft")?.value as { steps: JsonObject[] } | undefined;
    expect(draft?.steps.map((line) => line.does)).toEqual([{ target: "12 Double Rolls" }, { target: "×" }, undefined]);
    expect(draft?.steps[1]?.input).toEqual({ target: { handle: "t1091" } });
  });

  // The "×" closed its overlay, and the page the click left no longer shows
  // its handle: asked after the call, the domain named nothing (t193 lead).
  it("asks for the words before the call runs, while the handle still names its control", async () => {
    let closed = false;
    const describeCall = vi.fn((call: { toolId: string; value: JsonObject }) => (closed ? undefined : named(call)));
    const executeTool = vi.fn(async () => {
      closed = true;
      return worked;
    });
    const decide = vi.fn().mockResolvedValueOnce(press(1, "t1091", { add: true })).mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool, describeCall: describeCall as never, dryRun: false, unusableDecisions: { stalled } });

    expect(result.steps.map((step: AutomationStudioFlowDraftStep) => step.words)).toEqual([{ target: "×" }]);
  });

  it("records every step, without words, when the domain has none or answers in another shape", async () => {
    const answers: Array<() => unknown> = [() => undefined, () => "×", () => ({ target: 7, text: "  " })];
    const describeCall = vi.fn((_call: { toolId: string; value: JsonObject }) => answers.shift()!());
    const decide = vi.fn()
      .mockResolvedValueOnce(press(1, "t667", { add: true }))
      .mockResolvedValueOnce(press(2, "t1091"))
      .mockResolvedValueOnce(press(3, "t933"))
      .mockResolvedValueOnce(complete);
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [go], decide, executeTool: vi.fn().mockResolvedValue(worked), describeCall: describeCall as never, dryRun: false, unusableDecisions: { stalled } });

    expect(result.ok).toBe(true);
    expect(describeCall).toHaveBeenCalledTimes(3);
    expect(result.steps).toHaveLength(3);
    expect(result.steps.every((step: AutomationStudioFlowDraftStep) => !("words" in step))).toBe(true);
  });
});

// t252 (D1): a step written rather than run. The domain checks it, freezes what
// it names, does nothing, and answers `core.run_node.written`; Core marks the
// step written only on that answer.
const writtenRanWith = { node: "web.output.dom-click", parameters: { target: { handle: "t12" } }, consequences: ["send_or_publish"] };
const writtenAnswer = (over: JsonObject = {}, draft: JsonObject = {}): JsonObject => ({
  kind: "llm_evidence_tool_execution",
  evidence: { ok: true, written: true },
  effectApplied: false,
  resultCode: AUTOMATION_STUDIO_NODE_WRITTEN_CODE,
  draft: { actionId: "web.output.dom-click", input: writtenRanWith, ranWith: writtenRanWith, effect: "mutate", proposes: true, written: true, replay: { from: { location: "https://a.example/" } }, ...draft },
  ...over
});

describe("a written step's answer", () => {
  it("is read written only when the domain answered the written code", () => {
    expect(automationStudioLlmEvidenceParseToolExecutionResult(writtenAnswer(), "mutate")?.draft?.written).toBe(true);
    const acted = automationStudioLlmEvidenceParseToolExecutionResult(writtenAnswer({ resultCode: "web.node.ran", effectApplied: true }), "mutate");
    expect(acted?.draft).toBeDefined();
    expect(acted?.draft).not.toHaveProperty("written");
    const { resultCode: _dropped, ...uncoded } = writtenAnswer();
    expect(automationStudioLlmEvidenceParseToolExecutionResult(uncoded, "mutate")?.draft).not.toHaveProperty("written");
  });

  it("withholds a written flag that is not true, never refusing the call", () => {
    for (const written of ["yes", 1, false, { yes: true }]) {
      const answer = writtenAnswer({}, { written });
      expect(automationStudioLlmEvidenceParseToolExecutionResult(answer, "mutate")?.draft, JSON.stringify(written)).not.toHaveProperty("written");
      expect(automationStudioLlmEvidenceToolResultInvalidCode(answer, "mutate"), JSON.stringify(written)).toBeUndefined();
    }
  });

  it("carries a node's outputs, as an object only, and never inside the evidence the model is shown", () => {
    const records = [{ name: "Ada" }, { name: "Grace" }];
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(writtenAnswer({ outputs: { records } }), "mutate");
    expect(parsed?.outputs).toEqual({ records });
    expect(JSON.stringify(parsed?.evidence)).not.toContain("Grace");
    expect(AUTOMATION_STUDIO_LLM_EVIDENCE_TOOL_EXECUTION_KEYS).toContain(AUTOMATION_STUDIO_NODE_OUTPUTS_KEY);
    for (const outputs of [[records], "rows", 3, null]) {
      const answer = writtenAnswer({ outputs: outputs as JsonValue });
      expect(automationStudioLlmEvidenceToolResultInvalidCode(answer, "mutate"), JSON.stringify(outputs)).toBeUndefined();
      expect(automationStudioLlmEvidenceParseToolExecutionResult(answer, "mutate"), JSON.stringify(outputs)).not.toHaveProperty("outputs");
    }
  });

  it("is copied onto the call's record as the parse path let it through", () => {
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult(writtenAnswer(), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, parsed).written).toBe(true);
    const acted = automationStudioLlmEvidenceParseToolExecutionResult(writtenAnswer({ resultCode: "web.node.ran", effectApplied: true }), "mutate")!;
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, acted)).not.toHaveProperty("written");
    expect(automationStudioLlmEvidenceCallRecord(pressTool, {}, {})).not.toHaveProperty("written");
  });

  it("puts the step into the Flow, written, though nothing was done", async () => {
    const runNode = automationStudioLlmRunNodeTool({ nodeIds: ["web.output.dom-click"] })!;
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "w1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input: { ...writtenRanWith, write: true } })
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValue(writtenAnswer());
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [runNode], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(executeTool.mock.calls[0]![0]).toMatchObject({ toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { ...writtenRanWith, write: true } });
    expect(result.steps.map((step: AutomationStudioFlowDraftStep) => [step.disposition, step.written, step.effectApplied])).toEqual([["kept", true, false]]);
  });

  it("is an ordinary step when the domain ignored write and acted", async () => {
    const runNode = automationStudioLlmRunNodeTool({ nodeIds: ["web.output.dom-click"] })!;
    const decide = vi.fn()
      .mockResolvedValueOnce({ kind: "tool_call", callId: "w1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input: { ...writtenRanWith, write: true } })
      .mockResolvedValueOnce(complete);
    const executeTool = vi.fn().mockResolvedValue(writtenAnswer({ resultCode: "web.node.ran", effectApplied: true }));
    const result = await runAutomationStudioLlmEvidenceLoop({ tools: [runNode], decide, executeTool, dryRun: false, unusableDecisions: { stalled } });
    expect(result.steps[0]).not.toHaveProperty("written");
    expect(result.steps[0]?.disposition).toBe("kept");
  });
});

// t252 (D1, D3): the decision that writes a step, and the one that may not
// carry a binding because it runs now.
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
    // Given no draft, a $step names nothing it could read (`../../../flow-draft/binding-forms.ts`).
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

// t252 (D8): what the model is told about running, writing and looping.
describe("the policy where the result is a Flow", () => {
  it("lets the model run to learn and write what it has learnt, and makes repetitive work a loop", () => {
    const policy = AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION;
    expect(policy).not.toContain("run each step it needs once and add it");
    expect(policy).toContain("run steps to learn what works; Core drafts the Flow from the steps that worked");
    expect(policy).toContain("write a step without running it (core.run_node with write true)");
    expect(policy).toContain("repetitive work is a loop, not a sequence");
    expect(policy).toContain("never doing it to every item");
    // t1144: an input or an earlier answer is bound in the call that uses it, run or written; a value read off the target is typed.
    expect(policy).toContain("is bound ({\"$input\": ...}, {\"$step\": ...}, {\"$row\": ...}) in the call that runs or writes the step, never typed in");
    expect(policy).toContain("one you read off what is in front of you is typed as it is");
    // Live run `run-mustzxhi-2e2cda87`: bound a press's target about 12 times.
    expect(policy).toContain("only a value a step typed, or a read's condition, is bound");
    expect(policy).toContain("a press's control or option is never bound, except to {\"$row\": <field>} where that field of the row is a node");
    // Pinned elsewhere (`../../tests/evidence-loop-provider.test.ts`), kept.
    expect(policy).toContain("Never mutate merely to perform an eventual workflow step");
    expect(policy).toContain("never repeat a successful mutation merely to try another eventual-workflow value");
  });

  // t606 (A8 towels `run-mv8p37k8-f1a90624`): the request's clause was printed on no row and only the site's own
  // filter, under a group heading naming it, could keep it; the example is a library's, no Lab scenario's.
  it("sends a condition the items do not print to the site's own filter whose group heading names it", () => {
    const policy = AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION;
    const sentence = "When a condition the request asks for is not printed on the listed items, look for the listing's own filter whose group heading names that condition, and prefer choosing it over opening or reading every item to test it: in a library catalogue, a request for audiobooks is met by the option Audiobook under the heading Format, a filter whose words keep exactly what the request asks.";
    expect(policy).toContain(sentence);
    expect(sentence).not.toMatch(/shop|store|seller|retailer|pickup|cart|order|feed|social|job|towel|valueridge/iu);
  });

  // t690 (t686 fix 2): two site filters, each one word of one request phrase, keep rows meeting each word apart;
  // only a row's own text shows it meets the phrase. The example is a venue listing's, no Lab scenario's.
  it("says a site filter's option words do not show each kept row meets the request; a row's own text does", () => {
    const sentence = "A listing filter's option words do not show that each row it keeps meets the request's words; a row's own text does: on a venue listing with separate Outdoor and Weekend filters, a request for outdoor seating this weekend still needs each condition checked against row evidence, by declared result processing for data or the read's where before acting on rows.";
    expect(AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_INSTRUCTION).toContain(sentence);
    expect(sentence).not.toMatch(/shop|store|seller|retailer|pickup|cart|order|feed|social|job|towel|valueridge|auction|classified|marketplace|photo|company|professional|friend/iu);
  });

  it("says add is not needed: a step that works joins the Flow by itself", () => {
    const schema = buildAutomationStudioLlmEvidenceLoopDecisionSchema([go], { type: "object" }, true, false, true);
    const add = ((schema.oneOf as JsonObject[]).find((variant) => (variant.properties as JsonObject).toolId !== undefined)!.properties as JsonObject).add as JsonObject;
    expect(add.description).toContain("Not needed: a step that works joins the Flow by itself");
  });
});
