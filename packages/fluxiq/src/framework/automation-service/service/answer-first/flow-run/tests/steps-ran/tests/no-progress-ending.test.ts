// A run the engine ended because its steps got nowhere is read by the engine's
// own words, and said as a failing step where the run stood (t1131 N4). The
// trace here is the engine's own, so the two cannot drift apart unseen.
import { describe, expect, it } from "vitest";
import { createBlankAutomationStudioFlowArtifact } from "../../../../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioFlowBuildPlan, AutomationStudioFlowBootstrapIssueLocator } from "../../../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../../../runtime/flow-authoring/draft/index.ts";
import { runAutomationStudioGraph } from "../../../../../../executor/index.ts";
import { automationStudioAnswerFirstFlowRunStepsRan } from "../../../steps-ran.ts";

const keys = ["read", "onward"];
const buildPlan = { plan: { subflows: [{ key: "primary", nodes: keys.map((key) => ({ key, definitionId: "library.step" })) }] } } as unknown as AutomationStudioFlowBuildPlan;
const locator: AutomationStudioFlowBootstrapIssueLocator = { paths: {}, nodes: Object.fromEntries(keys.map((_, index) => [`0.${index}`, { step: "library.step", draftStep: index + 1, draftStepId: `d${index + 1}` }])), edges: {}, subflows: {}, rules: {}, lines: [] };
const saved = [{ id: "d1", position: 1 }, { id: "d2", position: 2 }] as unknown as AutomationStudioFlowDraftStep[];
const edge = (sourceNodeId: string, targetNodeId: string) => ({ id: `${sourceNodeId}.${targetNodeId}`, sourceNodeId, targetNodeId, sourcePortId: "success", targetPortId: "in" });
/** start -> n1 -> n2 -> n1 ...: two steps that go round and show nothing new. */
const graph = {
  ...createBlankAutomationStudioFlowArtifact({ flowId: "flow.round", projectId: "project", name: "Round", now: 1 }),
  nodes: [
    { id: "start", definitionId: "builtin.control.start", parameterValues: { emitTimestamp: false } },
    { id: "n1", definitionId: "library.step", metadata: { bootstrapSymbolicKey: "read" } },
    { id: "n2", definitionId: "library.step", metadata: { bootstrapSymbolicKey: "onward" } }
  ],
  edges: [edge("start", "n1"), edge("n1", "n2"), edge("n2", "n1")]
};

describe("t1131 N4: a run that ended because its steps got nowhere", () => {
  it("is a failing step where the run stood, said in Core's own words", async () => {
    const trace = await runAutomationStudioGraph(graph, { delay: async () => undefined, nativeNodeExecutor: async ({ node }) => (node.definitionId === "library.step" ? { result: { status: "success", route: "success", outputs: { ok: true } } } : undefined) });
    expect(trace.status).toBe("failed");
    expect(trace.message).toMatch(/^The run made no progress for 250 steps in a row, the ones after node n2 \(step 3 of the run\), and stopped at node n1\./u);
    const outcome = automationStudioAnswerFirstFlowRunStepsRan({ buildPlan, locator, saved, ended: { reachedEnd: false, trace, graph } });
    expect(outcome).toMatchObject({ reachedEnd: false, failing: { position: 1, happened: "The run went round without getting anywhere new, so it stopped here." } });
  }, 60_000);
});
