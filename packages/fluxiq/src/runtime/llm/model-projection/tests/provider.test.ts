// The decorator that sends each request's context as the bound domain lets a
// model read it, and the resolver the service stores, which puts it on every
// provider resolved for the domain's work.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../harness/index.ts";
import type { AutomationStudioLlmEvidenceRuntimeBinding } from "../../harness-options/index.ts";
import { automationStudioLlmResolverWithDomainInstructions } from "../../domain-instructions/index.ts";
import { automationStudioLlmProviderWithModelProjection } from "../index.ts";

const REQUEST = { requestId: "r1", taskKind: "runtime_diagnosis", context: { hidden: "kept out", shown: "kept" } } as unknown as AutomationStudioLlmTaskRequest;
const withoutHidden = (context: JsonObject): JsonObject => Object.fromEntries(Object.entries(context).filter(([key]) => key !== "hidden"));

function recordingProvider(): { provider: AutomationStudioLlmProvider; ran: AutomationStudioLlmTaskRequest[]; measured: AutomationStudioLlmTaskRequest[]; ready: AutomationStudioLlmTaskRequest[] } {
  const ran: AutomationStudioLlmTaskRequest[] = [];
  const measured: AutomationStudioLlmTaskRequest[] = [];
  const ready: AutomationStudioLlmTaskRequest[] = [];
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "mock", model: "mock-1" },
    runTask: async (request) => {
      ran.push(request);
      return { ok: true };
    },
    whenReady: async (request) => {
      ready.push(request);
    },
    measureInput: (request) => {
      measured.push(request);
      return { estimatedInputTokens: 10, estimatedInputBytes: 30 };
    }
  };
  return { provider, ran, measured, ready };
}

describe("automationStudioLlmProviderWithModelProjection", () => {
  it("sends every request run, measured or readied with its context projected, and leaves the caller's request alone", async () => {
    const { provider, ran, measured, ready } = recordingProvider();
    const projected = automationStudioLlmProviderWithModelProjection(provider, withoutHidden);
    await projected.runTask(REQUEST);
    await projected.whenReady?.(REQUEST);
    projected.measureInput?.(REQUEST);
    for (const request of [...ran, ...measured, ...ready]) expect(request.context).toEqual({ shown: "kept" });
    expect(REQUEST.context).toEqual({ hidden: "kept out", shown: "kept" });
  });

  it("projects on the provider a role-routed one names as serving a request", async () => {
    const { provider: served, ran } = recordingProvider();
    const router: AutomationStudioLlmProvider = { metadata: { provider: "router", model: "any" }, runTask: async () => ({ ok: false }), servedBy: () => served };
    await automationStudioLlmProviderWithModelProjection(router, withoutHidden).servedBy!(REQUEST).runTask(REQUEST);
    expect(ran[0]!.context).toEqual({ shown: "kept" });
  });

  it("sends nothing when the projection throws or does not answer an object", async () => {
    for (const project of [() => { throw new Error("no"); }, () => ["not", "an", "object"] as unknown as JsonObject]) {
      const { provider, ran } = recordingProvider();
      await expect(automationStudioLlmProviderWithModelProjection(provider, project).runTask(REQUEST)).rejects.toThrow();
      expect(ran).toEqual([]);
    }
  });

  it("sends what Core and the person wrote as it is, in the place it stood, whatever the projection answers for it", async () => {
    const context = {
      taskKind: "evidence_tool_decision", instructions: { instructions: [{ body: "Pay." }] }, policyGates: { allow: 1 }, runId: "hidden",
      flowBootstrap: { outputSchema: { a: 1 }, startLocation: "hidden", nodeCatalog: [{ id: "kiosk.pay" }], catalogNames: ["kiosk.pay"], describedNodes: [{ id: "kiosk.pay" }] },
      evidenceLoop: { iteration: 1, tools: [{ toolId: "core.show_more" }], evidence: ["hidden"], decisionSchema: { b: 1 }, completionSchema: { c: 1 } }
    };
    const blanked = (value: JsonObject): JsonObject => Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, typeof inner === "object" && inner !== null && !Array.isArray(inner) ? blanked(inner) : "blank"]));
    const { provider, ran } = recordingProvider();
    await automationStudioLlmProviderWithModelProjection(provider, blanked).runTask({ requestId: "r2", context } as unknown as AutomationStudioLlmTaskRequest);
    expect(JSON.stringify(ran[0]!.context)).toBe(JSON.stringify({
      ...context, taskKind: "blank", runId: "blank", flowBootstrap: { ...context.flowBootstrap, startLocation: "blank" }, evidenceLoop: { ...context.evidenceLoop, iteration: "blank", evidence: "blank" }
    }));
    // A slot a projection left out is sent all the same.
    await automationStudioLlmProviderWithModelProjection(provider, () => ({})).runTask({ requestId: "r3", context } as unknown as AutomationStudioLlmTaskRequest);
    expect(ran[1]!.context).toEqual({ instructions: context.instructions, policyGates: context.policyGates });
  });

  it("is the provider itself when the domain declares no projection", () => {
    const { provider } = recordingProvider();
    expect(automationStudioLlmProviderWithModelProjection(provider, undefined)).toBe(provider);
  });
});

describe("the resolver the service stores", () => {
  const bound = (over: Partial<AutomationStudioLlmEvidenceRuntimeBinding>): AutomationStudioLlmEvidenceRuntimeBinding => ({ domainId: "made-up", deniedEvidenceKeys: [], tools: [], executeTool: async () => ({}), ...over });

  it("projects with the binding's projection, read when a provider is resolved, with or without instructions", async () => {
    for (const binding of [bound({ projectForModel: withoutHidden }), bound({ projectForModel: withoutHidden, systemInstructions: { version: "made-up.v1", text: "A made-up domain." } })]) {
      const { provider, ran } = recordingProvider();
      const resolved = await automationStudioLlmResolverWithDomainInstructions(() => ({ provider }), () => binding)!({});
      await resolved!.provider.runTask(REQUEST);
      expect(ran[0]!.context).toEqual({ shown: "kept" });
    }
  });

  it("returns the resolution untouched for a binding with neither instructions nor a projection", async () => {
    const { provider } = recordingProvider();
    const resolution = { provider };
    expect(await automationStudioLlmResolverWithDomainInstructions(() => resolution, () => bound({}))!({})).toBe(resolution);
  });
});
