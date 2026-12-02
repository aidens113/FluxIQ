import { describe, expect, it } from "vitest";
// The normal llm entry initializes the same composition used by the build.
import { replayAutomationStudioFlowDraft } from "../../../index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../flow-authoring/draft/index.ts";
import { automationStudioFlowDraftReplayObservation } from "../observation.ts";

const ROWS = [{ name: "Original first row" }, { name: "Original second row" }];
const step = (position: number, actionId: string): AutomationStudioFlowDraftStep => ({ id: `d${position}`, position, iteration: position, actionId, toolId: "core.run_node", input: { node: actionId, parameters: {}, consequences: actionId === "example.list" ? [] : ["update"] }, ranWith: { node: actionId, parameters: {}, consequences: actionId === "example.list" ? [] : ["update"] }, effect: actionId === "example.list" ? "observe" : "mutate", disposition: "kept", proposes: true, replay: { from: { location: "https://example.test/settings" } } });

describe.each([false, true])("actual draft/span observation metadata (repeat=%s)", (repeat) => {
  it("retains the required false execution fact without inferring omitted failure or schema fields", async () => {
    const act = step(repeat ? 2 : 1, "example.update");
    if (repeat) act.routing = { kind: "repeat", over: "d1", through: "d2" };
    const calls: JsonObject[] = [];
    const report = await replayAutomationStudioFlowDraft({ steps: repeat ? [step(1, "example.list"), act] : [act], attempt: 1, nodeOf: (id) => id === "example.list" ? { inputs: [], outputs: [{ id: "records", type: "array" }] } : { inputs: [{ id: "item" }], outputs: [] }, executeTool: async ({ value }) => {
      calls.push(value);
      if (value.replay === "reset") return { kind: "llm_evidence_tool_execution", evidence: {}, effectApplied: true, resultCode: "core.replay.replayed" };
      return { kind: "llm_evidence_tool_execution", evidence: { notice: "Command answered" }, effectApplied: false, resultCode: "core.replay.replayed", ...(value.node === "example.list" ? { outputs: { records: ROWS } } : {}) };
    } });
    expect(calls[0]).toMatchObject({ replay: "reset" });
    expect(calls.filter((call) => call.node === act.actionId)).toHaveLength(repeat ? ROWS.length : 1);
    const observed = report.observations.find((item) => item.step === act.position)!;
    expect(observed.resultCode).toBe("core.replay.replayed");
    expect(observed.effectApplied).toBe(false);
    expect(observed).not.toHaveProperty("failure");
    expect(observed).not.toHaveProperty("recordSchema");
  });
});

it("does not invent execution metadata when constructing an older historical observation that omitted it", () => {
  const observed = automationStudioFlowDraftReplayObservation({ step: 1 }, { evidence: { notice: "Historical observation" }, resultCode: "core.replay.replayed" });
  expect(observed.resultCode).toBe("core.replay.replayed");
  expect(observed).not.toHaveProperty("effectApplied");
  expect(observed).not.toHaveProperty("failure");
  expect(observed).not.toHaveProperty("recordSchema");
});
