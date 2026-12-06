import { describe, expect, it } from "vitest";
import { automationStudioFlowDraftCompose } from "../compose.ts";
import type { AutomationStudioFlowDraftStep } from "../../step.ts";

type Step = AutomationStudioFlowDraftStep;

function makeStep(position: number, over: Partial<Step> = {}): Step {
  return {
    position,
    iteration: position,
    actionId: "env.read",
    toolId: "core.run_node",
    input: { node: "env.read", parameters: { scope: "list" } },
    effect: "observe",
    proposes: true,
    effectApplied: true,
    disposition: "taken",
    ...over
  };
}

describe("carried single-column read vs live multi-row read_list compose", () => {
  it("keeps live multi-row read_list when an earlier carried step and live read shared call parameters", () => {
    const steps: Step[] = [
      makeStep(1, {
        id: "f20",
        standsFor: "r20",
        reads: "list.item:value"
      }),
      makeStep(2, {
        id: "d26",
        reads: "list.item:value"
      }),
      makeStep(3, {
        id: "d27",
        actionId: "env.read_list",
        input: { node: "env.read_list", parameters: { scope: "list" } },
        reads: "list.rows:title,price"
      })
    ];
    const out = automationStudioFlowDraftCompose({ steps });
    expect(out.find((step) => step.id === "d27")).toMatchObject({ drafted: "in", disposition: "kept" });
  });

  it("keeps live multi-row read_list directly following a carried 1-column read without false repeat eviction", () => {
    const steps: Step[] = [
      makeStep(1, {
        id: "f20",
        standsFor: "r20",
        reads: "list.item:value"
      }),
      makeStep(2, {
        id: "d27",
        actionId: "env.read_list",
        input: { node: "env.read_list", parameters: { scope: "list" } },
        reads: "list.rows:title,price"
      })
    ];
    const out = automationStudioFlowDraftCompose({ steps });
    expect(out.find((step) => step.id === "d27")).toMatchObject({ drafted: "in", disposition: "kept" });
  });
});
