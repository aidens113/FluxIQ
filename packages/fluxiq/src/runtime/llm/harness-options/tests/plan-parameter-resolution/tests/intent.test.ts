// A host's `controlIntent` companion on a resolved node (`docs/architecture/automation-studio/resolved-control-intent.md`).
// Core still holds the host to the contract, a closed own-data record or nothing, and keeps nothing of it: the
// candidate controller that read it is gone, so resolution returns no sidecar beside the plan (t1125 item 6).
import { describe, expect, it, vi } from "vitest";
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
function resolve(answer: unknown, written = plan(), extra: Partial<Parameters<typeof resolveAutomationStudioFlowBootstrapPlanParameters>[0]> = {}) {
  return resolveAutomationStudioFlowBootstrapPlanParameters({ plan: written, projectId: "project.library", flowId: "flow.library", handlesIssued: true,
    binding: { resolvePlanNodeParameters: (() => answer) as Resolver }, ...extra });
}
const resolved = (controlIntent: unknown) => ({ status: "resolved", parameters: {}, controlIntent });

describe("the host's resolved control intent", () => {
  it("is accepted when closed, and changes nothing resolution returns", async () => {
    const parameters = { selector: "#resolved", element: { accessibleName: "a control" } };
    const plain = await resolve({ status: "resolved", parameters });
    expect(plain.ok).toBe(true);
    for (const sent of [{ intent: "accept" }, { intent: "accept", responseOnly: true }, { intent: "dismiss" }, { intent: "neutral" }, { intent: "navigate" }, Object.assign(Object.create(null) as object, { intent: "dismiss" })]) {
      const result = await resolve({ status: "resolved", parameters, controlIntent: sent });
      expect(result).toEqual(plain);
      expect(result).not.toHaveProperty("controlIntents");
      expect(JSON.stringify(result)).not.toContain("controlIntent");
    }
  });

  it("refuses every malformed supplied record rather than treating it as absent, without running getters", async () => {
    const getter = vi.fn(() => "accept");
    const cases: unknown[] = [undefined, null, "accept", [], {}, { intent: "Accept" }, { intent: "accept", responseOnly: false }, { intent: "accept", responseOnly: undefined },
      { intent: "dismiss", responseOnly: true }, { intent: "neutral", responseOnly: undefined }, { intent: "navigate", responseOnly: false },
      { intent: "accept", extra: true }, { intent: "accept", [Symbol("extra")]: true }, Object.create({ intent: "accept" }),
      Object.assign(Object.create({ responseOnly: true }) as object, { intent: "accept" }),
      Object.defineProperty({}, "intent", { get: getter }), Object.defineProperty({ intent: "accept" }, "responseOnly", { get: getter }),
      Object.defineProperty({ intent: "accept" }, "extra", { value: true })];
    for (const sent of cases) expect(await resolve(resolved(sent))).toMatchObject({ ok: false, issues: [{ code: "bootstrap.parameter_resolution_invalid" }] });
    for (const sent of [Object.create({ controlIntent: { intent: "accept" } }, { status: { value: "resolved", enumerable: true }, parameters: { value: {}, enumerable: true } }),
      Object.defineProperty({ status: "resolved", parameters: {} }, "controlIntent", { get: getter })]) {
      expect(await resolve(sent)).toMatchObject({ ok: false, issues: [{ code: "bootstrap.parameter_resolution_invalid" }] });
    }
    expect(getter).not.toHaveBeenCalled();
  });

  it("only accepts the companion on a resolved outcome", async () => {
    for (const answer of [{ status: "unchanged", controlIntent: { intent: "accept", responseOnly: true } },
      { status: "resolved", parameters: {}, controlIntents: new Map([["another.node", { intent: "accept", responseOnly: true }]]) },
      { status: "refused", issueCodes: ["library.refused"], controlIntent: { intent: "dismiss" } },
      { status: "needs_permission", missing: ["move_money"], requestId: null, controlIntent: { intent: "neutral" } }]) {
      expect(await resolve(answer)).toMatchObject({ ok: false, issues: [{ code: "bootstrap.parameter_resolution_invalid" }] });
    }
  });

  it("asks about each node once, and keeps the resolved parameters whatever intent each reply carried", async () => {
    const written = plan({ own: "first" });
    written.subflows[0]!.nodes.push({ key: "second", definitionId: "library.press", definitionVersion: VERSION, parameters: { own: "second" } });
    const asked: JsonObject[] = [];
    const result = await resolve(undefined, written, { binding: { resolvePlanNodeParameters: ({ parameters }) => {
      asked.push(parameters);
      return { status: "resolved", parameters, controlIntent: parameters.own === "first" ? { intent: "accept", responseOnly: true } : { intent: "accept" } };
    } } });
    expect(asked).toEqual([{ own: "first" }, { own: "second" }]);
    expect(result).toEqual({ ok: true, plan: written, resolvedNodeKeys: ["press", "second"] });
  });
});
