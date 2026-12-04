// A host's `controlIntent` companion is gone: a resolved answer carries parameters, handle views and effect only,
// so a `controlIntent` key beside any answer is an unexpected key and refuses the node.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationStudioFlowBootstrapPlan } from "../../../../../flow-authoring/bootstrap/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../../binding.ts";
import { resolveAutomationStudioFlowBootstrapPlanParameters } from "../../../plan/index.ts";

type Resolver = NonNullable<AutomationStudioLlmEvidenceRuntimeBinding["resolvePlanNodeParameters"]>;
const VERSION = "1.0.0";
function plan(parameters: JsonObject = {}): AutomationStudioFlowBootstrapPlan {
  return {
    schemaVersion: "0.1", router: { name: "Router", rules: [], fallback: { kind: "subflow", targetSubflowKey: "main" } },
    subflows: [{ key: "main", name: "Main", role: "primary", nodes: [{ key: "press", definitionId: "library.press", definitionVersion: VERSION, parameters }], edges: [] }]
  };
}
function resolve(answer: unknown) {
  return resolveAutomationStudioFlowBootstrapPlanParameters({ plan: plan(), projectId: "project.library", flowId: "flow.library", handlesIssued: true,
    binding: { resolvePlanNodeParameters: (() => answer) as Resolver } });
}

describe("a controlIntent beside a resolved answer", () => {
  it("is an unexpected key: the node is refused whatever the record holds", async () => {
    expect((await resolve({ status: "resolved", parameters: {} })).ok).toBe(true);
    for (const sent of [{ intent: "accept" }, { intent: "accept", responseOnly: true }, { intent: "dismiss" }, undefined, null, "accept"]) {
      expect(await resolve({ status: "resolved", parameters: {}, controlIntent: sent })).toMatchObject({ ok: false, issues: [{ code: "bootstrap.parameter_resolution_invalid" }] });
    }
  });

  it("is refused on every other outcome too", async () => {
    for (const answer of [{ status: "unchanged", controlIntent: { intent: "accept", responseOnly: true } },
      { status: "resolved", parameters: {}, controlIntents: new Map([["another.node", { intent: "accept", responseOnly: true }]]) },
      { status: "refused", issueCodes: ["library.refused"], controlIntent: { intent: "dismiss" } },
      { status: "needs_permission", missing: ["move_money"], requestId: null, controlIntent: { intent: "neutral" } }]) {
      expect(await resolve(answer)).toMatchObject({ ok: false, issues: [{ code: "bootstrap.parameter_resolution_invalid" }] });
    }
  });
});
