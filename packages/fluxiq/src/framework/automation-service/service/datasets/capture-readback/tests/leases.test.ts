import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStudioDatasetCaptureReadback } from "../index.ts";
import { AutomationStudioProjectDatasetCaptureReader } from "../../../../../persistence/automation/project/dataset-captures/index.ts";
import type { AutomationStudioProjectStore } from "../../../projects/index.ts";

afterEach(() => vi.restoreAllMocks());
const projects = { findProjectSummary: async () => ({}) } as unknown as AutomationStudioProjectStore;
const request = { projectId: "project.one", captureId: "capture.one" };
const digest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function opened() {
  const head = { fingerprint: "a".repeat(64), capture: { receipt: { version: 1 as const, captureId: request.captureId, datasetId: "data.one", state: "complete" as const, recordCount: 0, chunkCount: 0, byteCount: 0, digest, exclusions: { count: 0, reasons: [] }, issues: [] }, owner: { runId: null }, source: { sourceKey: "source.one", schemaKey: "source.v1", mediaType: "application/json" as const, createdAt: 1, updatedAt: 1 } } };
  return { close: vi.fn(async () => {}), readbackHead: vi.fn(async () => head), readbackPage: vi.fn(async () => ({ fragments: [], next: { sequence: 0, byteOffset: 0 }, exhausted: true })) };
}

describe("capture review capability lifetime", () => {
  it("refuses missing actual project authority, malformed owner claims and pre-cancellation before storage opens", async () => {
    const open = vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open");
    const denied = { findProjectSummary: async () => { throw new Error("private project sentinel"); } } as unknown as AutomationStudioProjectStore;
    await expect(new AutomationStudioDatasetCaptureReadback(denied, undefined).page(request)).rejects.toThrow(/^capture\.project_unavailable$/u);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, undefined);
    await expect(reader.page({ ...request, runId: "run.client_claim" })).rejects.toThrow(/^capture\.invalid_readback_request$/u);
    let reads = 0;
    const hostile = Object.defineProperty({ ...request }, "expectedRunId", { enumerable: true, get() {
      reads += 1;
      throw new Error("private raw sentinel");
    } });
    await expect(reader.page(hostile)).rejects.toThrow(/^capture\.invalid_readback_request$/u);
    const abort = new AbortController();
    abort.abort();
    await expect(reader.page(request, { signal: abort.signal })).rejects.toThrow(/^capture\.cancelled$/u);
    expect(open).not.toHaveBeenCalled();
    expect(reads).toBe(0);
  });

  it("closes success, missing-source, failed-read and post-read cancellation leases", async () => {
    const lease = opened();
    vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open").mockResolvedValue(lease as unknown as AutomationStudioProjectDatasetCaptureReader);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, undefined);
    await expect(reader.page(request)).resolves.toMatchObject({ page: { exhausted: true } });
    lease.readbackHead.mockRejectedValueOnce(new Error("capture.not_found"));
    await expect(reader.page(request)).rejects.toThrow(/^capture\.not_found$/u);
    lease.readbackPage.mockRejectedValueOnce(new Error("private source sentinel"));
    await expect(reader.page(request)).rejects.toThrow(/^capture\.storage_failed$/u);
    const abort = new AbortController();
    lease.readbackPage.mockImplementationOnce(async () => {
      abort.abort();
      return { fragments: [], next: { sequence: 0, byteOffset: 0 }, exhausted: true };
    });
    await expect(reader.page(request, { signal: abort.signal })).rejects.toThrow(/^capture\.cancelled$/u);
    expect(lease.close).toHaveBeenCalledTimes(4);
  });

  it("does not replace primary refusal with a secondary close failure or expose raw close exceptions", async () => {
    const lease = opened();
    lease.close.mockRejectedValue(new Error("private SQL path sentinel"));
    vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open").mockResolvedValue(lease as unknown as AutomationStudioProjectDatasetCaptureReader);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, undefined);
    await expect(reader.page({ ...request, expectedRunId: "run.forged" })).rejects.toThrow(/^capture\.run_mismatch$/u);
    await expect(reader.page(request)).rejects.toThrow(/^capture\.storage_failed$/u);
    expect(lease.close).toHaveBeenCalledTimes(2);
  });

  it("closes inventory leases on failed reads, cancellation and invalid continuation", async () => {
    const lease = opened();
    const inventorySnapshot = vi.fn(async () => { throw new Error("private inventory sentinel"); });
    const openedLease = { ...lease, inventorySnapshot };
    vi.spyOn(AutomationStudioProjectDatasetCaptureReader, "open").mockResolvedValue(openedLease as unknown as AutomationStudioProjectDatasetCaptureReader);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, undefined);
    await expect(reader.inventory({ projectId: "project.one" })).rejects.toThrow(/^capture\.storage_failed$/u);
    await expect(reader.inventory({ projectId: "project.one", cursor: "malformed" })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    const abort = new AbortController();
    inventorySnapshot.mockImplementationOnce(async () => {
      abort.abort();
      throw new Error("capture.cancelled");
    });
    await expect(reader.inventory({ projectId: "project.one" }, { signal: abort.signal })).rejects.toThrow(/^capture\.cancelled$/u);
    expect(lease.close).toHaveBeenCalledTimes(3);
  });
});
