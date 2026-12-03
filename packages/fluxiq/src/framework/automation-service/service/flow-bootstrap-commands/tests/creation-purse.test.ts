// What a Flow's creation leaves behind when it ends (t438). Outside the Lab
// its spend record goes with it. In a Lab-scoped run the record is the Flow's
// whole purse -- the user's words (2026-10-01): "bring the ceiling down to $0.1
// per flow max" -- so the build runs under it, the chat's reading is counted
// in it, and it outlives the creation for the Flow's runs to draw on.
import { describe, expect, it } from "vitest";
import { automationStudioLlmBuildPurseHoldCall, automationStudioLlmCurrentFlowPurse } from "../../../../../runtime/llm/build-purse/index.ts";
import { AutomationStudioFlowBootstrapCreationSpendStore, AutomationStudioFlowPaths, AutomationStudioProjectPaths, type AutomationStudioProjectStore } from "../../index.ts";
import { automationStudioFlowBootstrapCreationPurse } from "../creation-purse.ts";

const PROJECT = "project.one";
const FLOW = "flow.one";

async function store(spentUsd: number): Promise<AutomationStudioFlowBootstrapCreationSpendStore> {
  const projectPaths = new AutomationStudioProjectPaths(undefined);
  const held = new AutomationStudioFlowBootstrapCreationSpendStore(projectPaths, new AutomationStudioFlowPaths(projectPaths), {} as unknown as AutomationStudioProjectStore);
  await held.save({ kind: "flow_creation_spend", projectId: PROJECT, flowId: FLOW, spentUsd, builds: 1, createdAt: 1, updatedAt: 1 });
  return held;
}

/** One call through the harness's hold, charged `costUsd`. */
function call(costUsd: number): void {
  const held = automationStudioLlmBuildPurseHoldCall({ provider: { estimateCostUsd: () => costUsd }, estimatedInputTokens: 1000, maxOutputTokens: 100 });
  if (held?.ok) held.hold.settle({ estimatedCostUsd: costUsd });
}

describe("a Flow creation that ended", () => {
  it("takes its spend record with it outside the Lab", async () => {
    const held = await store(0.03);
    const creation = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: false, flowPurse: false, interpretationCostUsd: 0.001, ceilingUsd: 1 });
    await creation.run(async () => {
      expect(automationStudioLlmCurrentFlowPurse()).toBeUndefined();
      creation.ended();
    });
    expect(await held.get(PROJECT, FLOW)).toBeUndefined();
  });

  it("in a Lab-scoped run counts the chat's reading, runs under the Flow's purse, and keeps the record with every call in it", async () => {
    const held = await store(0.03);
    const creation = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: false, flowPurse: true, interpretationCostUsd: 0.001, ceilingUsd: 0.1 });
    expect(creation.purse.carriedUsd).toBe(0.031);
    await creation.run(async () => {
      expect(automationStudioLlmCurrentFlowPurse()).toBeDefined();
      call(0.02);
      creation.ended();
    });
    expect(await held.get(PROJECT, FLOW)).toMatchObject({ spentUsd: 0.051, builds: 2, createdAt: 1 });
    expect(creation.purse.spentUsd()).toBeCloseTo(0.051, 9);
  });

  it("never reads or writes the record for a repair's build outside the Lab", async () => {
    const held = await store(0.03);
    const creation = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: true, flowPurse: false, ceilingUsd: 1 });
    await creation.run(async () => {
      call(0.02);
    });
    expect(creation.purse.spentUsd()).toBe(0.02);
    expect(await held.get(PROJECT, FLOW)).toMatchObject({ spentUsd: 0.03, builds: 1 });
  });

  it("carries the request's reading into an answer-first attempt's purse, and still never touches the record", async () => {
    const held = await store(0.03);
    const first = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: true, carryInterpretation: true, flowPurse: false, interpretationCostUsd: 0.004, interpretationCalls: 1, ceilingUsd: 1 });
    expect(first.purse.spentUsd()).toBe(0.004);
    await first.run(async () => {
      call(0.02);
    });
    expect(first.purse.spentUsd()).toBeCloseTo(0.024, 10);
    // The next attempt starts from its own reading alone: nothing of the first carries.
    const next = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: true, carryInterpretation: true, flowPurse: false, ceilingUsd: 1 });
    expect(next.purse.spentUsd()).toBe(0);
    expect(await held.get(PROJECT, FLOW)).toMatchObject({ spentUsd: 0.03, builds: 1 });
    // A repair that is not an attempt still carries nothing.
    const repair = await automationStudioFlowBootstrapCreationPurse({ store: held, projectId: PROJECT, flowId: FLOW, repair: true, flowPurse: false, interpretationCostUsd: 0.004, ceilingUsd: 1 });
    expect(repair.purse.spentUsd()).toBe(0);
  });

  it("in a Lab-scoped run puts an answer-first attempt's reading in the Flow's record beside its calls, and a carry-on's only once", async () => {
    const held = await store(0.03);
    const attempt = { store: held, projectId: PROJECT, flowId: FLOW, repair: true, carryInterpretation: true, flowPurse: true, interpretationCostUsd: 0.004, interpretationCalls: 1, ceilingUsd: 1 };
    const first = await automationStudioFlowBootstrapCreationPurse(attempt);
    expect(first.purse.carriedUsd).toBe(0.004);
    await first.run(async () => {
      call(0.02);
    });
    expect((await held.get(PROJECT, FLOW))?.spentUsd).toBeCloseTo(0.054, 10);
    const carriedOn = await automationStudioFlowBootstrapCreationPurse({ ...attempt, carriesOn: true });
    await carriedOn.run(async () => {
      call(0.02);
    });
    expect((await held.get(PROJECT, FLOW))?.spentUsd).toBeCloseTo(0.074, 10);
  });
});
