// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { AutomationStudioService } from "../../../service.ts";
import { automationStudioAnsweringInstructionReading } from "../../../tests/service-bootstrap/tests/instruction-reading.ts";
import { blankFixture, caller, mockProvider, plan } from "../../../tests/service-bootstrap/tests/fixtures.ts";

it("cancels before provider dispatch and does not persist a proposal", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-cancel-before-"));
  let calls = 0;
  const service = new AutomationStudioService({ dataDir, llmProviderResolver: () => {
    calls++; return { provider: mockProvider(), maxEstimatedCostUsd: 0.1 };
  } });
  try {
    const { project, flow } = await blankFixture(service);
    const propose = vi.spyOn(service, "createFlowBootstrapAdaptation");
    const building = service.generateFlowBootstrapAdaptation({ projectId: project.id, flowId: flow.flowId, caller: caller() });
    const rejected = expect(building).rejects.toMatchObject({ name: "AbortError" });
    expect(service.buildCancellation.cancel(project.id, flow.flowId)).toBe(true);
    await rejected;
    expect(calls).toBe(0);
    expect(propose).not.toHaveBeenCalled();
  } finally { await service.close(); await rm(dataDir, { recursive: true, force: true }); }
}, 30_000);
