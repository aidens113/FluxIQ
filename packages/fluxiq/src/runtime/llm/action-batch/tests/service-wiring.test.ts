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
