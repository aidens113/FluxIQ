// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, type AutomationStudioNodeDefinition } from "../../../../framework/automation-service/nodes/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { blankFixture, caller, mockProvider } from "../../../../framework/automation-service/tests/service-bootstrap/tests/fixtures.ts";
import { fakeLibrary, fakeLibraryBinding, scriptedAttempt } from "../../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../native-nodes/index.ts";
import * as loops from "../../evidence-loop.ts";
import type { AutomationStudioLlmActionContinuation } from "../../action-continuation/index.ts";

const continuation = vi.fn<AutomationStudioLlmActionContinuation>(() => ({ ok: false, reason: "source_unavailable" }));

function expectAuthority(input: loops.AutomationStudioLlmEvidenceLoopInput | undefined, scope: { projectId: string; flowId: string }) {
  const request = { ...scope, remaining: [], before: null, after: null };
  expect(input?.validateActionContinuation).toBeTypeOf("function");
  expect(input?.validateActionContinuation?.(request)).toEqual({ ok: false, reason: "source_unavailable" });
  expect(continuation).toHaveBeenLastCalledWith(request);
  expect(input?.actionContinuationScope).toEqual(scope);
}

function native() {
  const definition: AutomationStudioNodeDefinition = {
    schemaVersion: "0.1", id: "isolated.read", version: "1.0.0", label: "Read", description: "Read facts.", category: "data",
    source: { kind: "importer", domainId: "isolated", packageId: "isolated.reads", implementationKey: "read" }, availability: { kind: "domain", domainId: "isolated" },
    capabilities: { executable: true, codeBacked: true }, actionEffect: { effectClass: "observe" }, inputs: [], outputs: [], parameters: []
  };
  return new AutomationStudioNativeNodeRuntime().register({ schemaVersion: "0.1", sdkVersion: AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, packageId: "isolated.reads", packageVersion: "1.0.0", domainId: "isolated", nodes: [definition] }, {
    packageId: "isolated.reads", packageVersion: "1.0.0", implementations: { read: () => ({ status: "success", route: "done", outputs: {} }) }
  });
}

describe("actual service loop construction retains host continuation authority", () => {
  it.each(["candidate", "project", "legacy"] as const)("passes the hook and trusted scope to a %s loop", async (mode) => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-action-batch-wiring-"));
    let supervisorDecisions = 0, projectId = "", flowId = "";
    const provider = mockProvider(async (request) => {
      const offered = request.context.evidenceLoop?.tools.map((tool) => tool.toolId) ?? [];
      const decision = offered.includes("project.write_plan")
        ? ++supervisorDecisions === 1
          ? { kind: "tool_call", callId: "plan", toolId: "project.write_plan", input: {
            taskSpec: { parts: [{ id: "p1", quote: { sourceId: "instruction.build", text: "Create a deterministic Start to End Flow." }, goalFacts: ["The Flow runs from its start to its end"], lastingActs: [] }], notAsked: [] },
            subflows: [{ key: "main", name: "Main", parts: ["p1"] }]
          } }
          : { kind: "tool_call", callId: "dispatch", toolId: "project.dispatch", input: { reason: "Build the requested subflow.", briefs: [{ kind: "build", subflowKey: "main", parts: ["p1"], entry: { caseId: "observed-current", predecessors: [] }, permittedActs: [], allowanceUsd: 0.02, maxIterations: 6 }] } }
        : { kind: "complete", result: {} };
      return { response: { kind: "evidence_tool_decision", summary: "Prepare the requested Flow.", decision }, usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12, estimatedCostUsd: 0.0001 } };
    });
    const service = new AutomationStudioService({ dataDir, llmProviderResolver: () => ({ provider, maxEstimatedCostUsd: 0.1 }),
      llmEvidenceRuntime: { domainId: "isolated", deniedEvidenceKeys: [], validateActionContinuation: continuation,
        tools: [{ toolId: "isolated.read", description: "Read facts.", effect: "observe", batchable: true, inputSchema: { type: "object" } }],
        executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: false }) }
    }).bindNativeNodeRuntime(native());
    const actual = loops.runAutomationStudioLlmEvidenceLoop;
    const probes: loops.AutomationStudioLlmEvidenceLoopInput[] = [];
    const observed = vi.spyOn(loops, "runAutomationStudioLlmEvidenceLoop").mockImplementation(async (input) => {
      const target = mode === "candidate" ? input.tools.some((tool) => tool.toolId === "core.submit_candidate") : mode === "project" ? input.finishingTools?.submit === "core.submit_subflow" : input.fullRunRequired === true;
      if (!target) return actual(input);
      probes.push(input);
      service.buildCancellation.cancel(projectId, flowId);
      throw new Error("loop wiring observed");
    });
    try {
      const fixture = await blankFixture(service, "active", "isolated");
      projectId = fixture.project.id;
      flowId = fixture.flow.flowId;
      await service.generateFlowBootstrapAdaptation({ projectId, flowId, caller: caller(), evidenceGuided: true, ...(mode === "legacy" ? {} : { authoringMode: mode }) }).catch(() => undefined);
      expect(probes).toHaveLength(1);
      expectAuthority(probes[0], { projectId, flowId });
      expect(probes[0]?.tools.find((tool) => tool.toolId === "isolated.read")?.batchable).toBe(true);
    } finally {
      observed.mockRestore();
      await service.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("passes the hook and scope through answer-first round construction", async () => {
    const cleanups: (() => Promise<void>)[] = [];
    const probes: loops.AutomationStudioLlmEvidenceLoopInput[] = [];
    let active: { service: AutomationStudioService; projectId: string; flowId: string } | undefined;
    const observed = vi.spyOn(loops, "runAutomationStudioLlmEvidenceLoop").mockImplementation(async (input) => {
      probes.push(input);
      if (active) active.service.buildCancellation.cancel(active.projectId, active.flowId);
      throw new Error("answer-first loop wiring observed");
    });
    try {
      await scriptedAttempt({ script: [], taskProcessing: { process: {} },
        over: { llmEvidenceRuntime: { ...fakeLibraryBinding(fakeLibrary()), validateActionContinuation: continuation } },
        before: (service, project) => { active = { service, ...project }; }
      }, cleanups).catch(() => undefined);
      expect(probes).toHaveLength(1);
      expectAuthority(probes[0], { projectId: active!.projectId, flowId: active!.flowId });
    } finally {
      observed.mockRestore();
      for (const cleanup of cleanups) await cleanup();
    }
  }, 120_000);
});
