// @fluxiq-test-group real-sql
import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioProjectStore } from "../../../projects/index.ts";
import { captureChunk, captureFixture, finishCapture } from "../../../../../persistence/automation/project/dataset-captures/tests/fixture.ts";
import { AutomationStudioRunDatasets } from "../../run-datasets.ts";

describe("dataset collaborator trusted writers", () => {
  it("owns the writer beside the reader and opens only the supplied authorized project and actual scope", async () => {
    const stored = await captureFixture();
    const findProjectSummary = vi.fn(async (projectId: string) => {
      if (projectId !== "project.one") throw new Error("project.not_found");
    });
    const projects = { findProjectSummary } as unknown as AutomationStudioProjectStore;
    const datasets = new AutomationStudioRunDatasets(projects, stored.pool);
    try {
      expect(datasets.datasetCaptureWriters.available).toBe(true);
      const lease = await datasets.datasetCaptureWriters.open({ projectId: "project.one", sessionId: "session.one" });
      try {
        const ref = await lease.writer.begin({ datasetId: "dataset.one", sourceKey: "source.one", schemaKey: "synthetic.v1", mediaType: "application/json" });
        const bytes = Buffer.from('{"retained":"source"}');
        await lease.writer.append(captureChunk(ref.captureId, 0, bytes));
        const receipt = await lease.writer.finish(finishCapture(ref.captureId, bytes));
        expect(receipt).toMatchObject({ state: "complete", byteCount: bytes.length });
        expect(await datasets.datasetCaptureReader("project.one").getReceipt(ref.captureId)).toEqual(receipt);
      } finally { await lease.close(); }
      await expect(datasets.datasetCaptureWriters.open({ projectId: "project.foreign", sessionId: "session.one" })).rejects.toThrow("project.not_found");
      expect(findProjectSummary.mock.calls.map(([projectId]) => projectId)).toEqual(["project.one", "project.one", "project.foreign"]);
    } finally { await stored.close(); }
  });

  it("exposes unavailable storage honestly and never creates a writer without a pool", async () => {
    const projects = { findProjectSummary: vi.fn() } as unknown as AutomationStudioProjectStore;
    const datasets = new AutomationStudioRunDatasets(projects, undefined);
    expect(datasets.datasetCaptureWriters.available).toBe(false);
    await expect(datasets.datasetCaptureWriters.open({ projectId: "project.one", sessionId: "session.one" })).rejects.toThrow("capture.storage_failed");
    expect(projects.findProjectSummary).not.toHaveBeenCalled();
  });
});
