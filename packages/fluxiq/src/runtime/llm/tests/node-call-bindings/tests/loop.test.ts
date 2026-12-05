// A call that runs now, bound to where its values came from (t1144, WD-3, WD-4).
//
// The model writes `{"$input": name}` for a value the run's inputs give and
// `{"$step": n, "output": o, "path": p}` for one an earlier step answered, in
// a call that runs at once. The loop resolves each against this run before the
// call is sent (`../../../evidence-loop-decision.ts`,
// `../../../../flow-authoring/draft/bindings/run-now.ts`), so the host gets plain
// values, and the step keeps the bindings (`../../../evidence-loop/bound-record.ts`),
// so the Flow written from it (`../../../node-tools/draft-step.ts`) reads the next
// run's input and the next lookup's answer rather than this run's constants.
// The llm barrel first, as `../../../decision-context/tests/recorded-runs.ts` says why.
import { describe, expect, it, vi } from "vitest";
import {
  AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
  automationStudioFlowBootstrapDraftNodeStep,
  automationStudioLlmRunNodeTool,
  runAutomationStudioLlmEvidenceLoop
} from "../../../index.ts";
import type { JsonObject } from "../../../../../core/index.ts";

const FIND = "node.find";
const TAKE = "node.take";
const NODES: Record<string, { inputs: { id: string }[]; outputs: { id: string; type: string }[] }> = {
  [FIND]: { inputs: [], outputs: [{ id: "rows", type: "array" }] },
  [TAKE]: { inputs: [], outputs: [] }
};
const nodeOf = (id: string) => NODES[id];
const runNode = automationStudioLlmRunNodeTool({ nodeIds: [FIND, TAKE] })!;
const complete = { kind: "complete", result: { taken: true } };
const call = (callId: string, node: string, parameters: JsonObject) =>
  ({ kind: "tool_call", callId, toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, input: { node, parameters, consequences: [] }, add: true });

type Call = { callId: string; value: JsonObject };

/** The host: a find answers one row, kept off the model's view as a read's rows are; every call is kept as it was sent. */
function host(rows: JsonObject[]) {
  const calls: Call[] = [];
  const executeTool = async ({ callId, value }: Call): Promise<JsonObject> => {
    calls.push(structuredClone({ callId, value }));
    const node = String(value.node);
    const outputs: JsonObject = {};
    if (node === FIND) Object.defineProperty(outputs, "rows", { value: rows, enumerable: false });
    return {
      kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: true, outputs,
      draft: { actionId: node, input: value, ranWith: value, effect: node === FIND ? "observe" : "mutate", proposes: true, replay: { from: { location: `place-${calls.length}` } } }
    };
  };
  return { calls, executeTool };
}

const run = (decide: ReturnType<typeof vi.fn>, answer: ReturnType<typeof host>, callerInputs: JsonObject) => runAutomationStudioLlmEvidenceLoop({
  tools: [runNode], decide, executeTool: answer.executeTool, nodeOf, dryRun: false,
  unusableDecisions: { stalled: () => new Error("stalled") },
  forwardRun: { callerInputs, rowDone: () => false, stepDone: () => false }
});

describe("a call that runs now with an input and an earlier step's answer", () => {
  it("is sent this run's values, and its step keeps the bindings the Flow is written from", async () => {
    const answer = host([{ code: "S-4406", name: "pine shim" }]);
    const decide = vi.fn()
      .mockResolvedValueOnce(call("c1", FIND, { name: { $input: "name" } }))
      .mockResolvedValueOnce(call("c2", TAKE, { code: { $step: 1, output: "rows", path: "0.code" }, count: { $input: "units" } }))
      .mockResolvedValueOnce(complete);
    const result = await run(decide, answer, { name: "pine shim", units: 7 });

    expect(result.ok).toBe(true);
    // The host never sees a binding: it is sent what the input and the find really gave.
    expect(answer.calls.map(({ value }) => value.parameters)).toEqual([{ name: "pine shim" }, { code: "S-4406", count: 7 }]);
    const [found, taken] = result.steps;
    const name = { $state: { path: "name", fallback: "pine shim" } };
    const code = { $state: { path: `$step.${found!.id}.rows.0.code` } };
    const units = { $state: { path: "units", fallback: 7 } };
    expect(found!.input.parameters).toEqual({ name });
    expect(found!.ranWith?.parameters).toEqual({ name });
    expect(taken!.input.parameters).toEqual({ code, count: units });
    expect(taken!.ranWith?.parameters).toEqual({ code, count: units });
    // The Flow carries the bindings, never the first run's "S-4406" or 7.
    const entries = automationStudioFlowBootstrapDraftNodeStep(taken!)?.entries ?? [];
    const written = Object.fromEntries(entries.map(({ key, value }) => [key, value]));
    expect(JSON.parse(String(written.code))).toEqual(code);
    expect(JSON.parse(String(written.count))).toEqual(units);
  });

  it("is refused, and nothing is sent, when the earlier step answered no such row", async () => {
    const answer = host([]);
    const decide = vi.fn()
      .mockResolvedValueOnce(call("c1", FIND, { name: { $input: "name" } }))
      .mockResolvedValueOnce(call("c2", TAKE, { code: { $step: 1, output: "rows", path: "0.code" }, count: { $input: "units" } }))
      .mockResolvedValueOnce(complete);
    const result = await run(decide, answer, { name: "pine shim", units: 7 });

    expect(answer.calls.map(({ callId }) => callId)).toEqual(["c1"]);
    const check = ((decide.mock.calls[2]![0] as { evidence: { toolId: string; value: JsonObject }[] }).evidence)
      .find((entry) => entry.toolId === "core.decision_check")?.value;
    expect(check?.issueCodes).toEqual(["run_node.binding_refused", "run_node.binding_refused.unresolved:parameters.code"]);
    expect(result.steps.map((step) => step.actionId)).toEqual([FIND]);
  });
});
