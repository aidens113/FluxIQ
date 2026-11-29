import { parseAutomationStudioDatasetCaptureReadbackPage, type AutomationStudioDatasetCaptureReadbackPage } from "@fluxiq/contracts/records";
import { AutomationStudioProjectDatasetCaptureReader } from "../../../../persistence/automation/project/dataset-captures/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../../../../persistence/automation/project/index.ts";
import type { AutomationStudioProjectStore } from "../../projects/index.ts";
import { DatasetCaptureReadbackCursor } from "./cursor.ts";
import { datasetCaptureReadbackRequest } from "./request.ts";
import { datasetCaptureInventoryRequest } from "./inventory-request.ts";
import { readAutomationStudioDatasetCaptureInventory } from "./inventory.ts";
import type { AutomationStudioDatasetCaptureInventoryPage } from "@fluxiq/contracts/records";

/** Project-authorized review reads, independent of derived datasets and assistant disclosure. */
export class AutomationStudioDatasetCaptureReadback {
  private readonly cursors = new DatasetCaptureReadbackCursor();
  private readonly responseBytes: number;

  constructor(private readonly projects: AutomationStudioProjectStore, private readonly pool: AutomationStudioProjectDatabasePool | undefined, options: { responseBytes?: number } = {}) {
    this.responseBytes = options.responseBytes ?? 256 * 1024;
    if (!Number.isSafeInteger(this.responseBytes) || this.responseBytes < 2048 || this.responseBytes > 256 * 1024) throw new Error("capture.invalid_readback_budget");
  }

  async page(value: unknown, options: { signal?: AbortSignal } = {}): Promise<AutomationStudioDatasetCaptureReadbackPage> {
    const input = datasetCaptureReadbackRequest(value);
    checkAbort(options.signal);
    const cursor = input.cursor == null ? undefined : this.cursors.decode(input.cursor, input);
    try { await this.projects.findProjectSummary(input.projectId); }
    catch { throw new Error("capture.project_unavailable"); }
    checkAbort(options.signal);
    const reader = await AutomationStudioProjectDatasetCaptureReader.open({ pool: this.pool, projectId: input.projectId });
    let failed = false;
    try {
      const head = await reader.readbackHead(input.captureId);
      if (Object.hasOwn(input, "expectedRunId") && input.expectedRunId !== head.capture.owner.runId) throw new Error("capture.run_mismatch");
      if (cursor && cursor.fingerprint !== head.fingerprint) throw new Error("capture.snapshot_changed");
      const longestCursor = head.capture.receipt.chunkCount === 0 ? null : this.cursors.encode(input, head.fingerprint, { sequence: Number.MAX_SAFE_INTEGER, byteOffset: Number.MAX_SAFE_INTEGER - 1 });
      const envelope: AutomationStudioDatasetCaptureReadbackPage = { capture: head.capture, fragments: [], page: { nextCursor: longestCursor, exhausted: longestCursor === null } };
      const encodedBudget = this.responseBytes - encodedSize(envelope);
      if (encodedBudget < 0) throw new Error("capture.readback_metadata_too_large");
      const request = { captureId: input.captureId, fingerprint: head.fingerprint, position: cursor ? { sequence: cursor.sequence, byteOffset: cursor.byteOffset } : { sequence: 0, byteOffset: 0 }, encodedBudget };
      const slice = await reader.readbackPage(options.signal === undefined ? request : { ...request, signal: options.signal });
      const result: AutomationStudioDatasetCaptureReadbackPage = { capture: head.capture, fragments: slice.fragments, page: { nextCursor: slice.exhausted ? null : this.cursors.encode(input, head.fingerprint, slice.next), exhausted: slice.exhausted } };
      checkAbort(options.signal);
      if (encodedSize(result) > this.responseBytes) throw new Error("capture.readback_budget_exceeded");
      const parsed = parseAutomationStudioDatasetCaptureReadbackPage(result);
      if (!parsed.ok) throw new Error("capture.readback_corrupt");
      return parsed.page;
    } catch (error) {
      failed = true;
      throw error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message) ? error : new Error("capture.storage_failed");
    } finally {
      try { await reader.close(); }
      catch {
        // A secondary lease-close failure must not replace the primary safe refusal.
        if (!failed) throw new Error("capture.storage_failed");
      }
    }
  }

  async inventory(value: unknown, options: { signal?: AbortSignal } = {}): Promise<AutomationStudioDatasetCaptureInventoryPage> {
    const request = datasetCaptureInventoryRequest(value);
    checkAbort(options.signal);
    try { await this.projects.findProjectSummary(request.projectId); }
    catch { throw new Error("capture.project_unavailable"); }
    checkAbort(options.signal);
    const reader = await AutomationStudioProjectDatasetCaptureReader.open({ pool: this.pool, projectId: request.projectId });
    let failed = false;
    try {
      const input = { request, reader, cursors: this.cursors, responseBytes: this.responseBytes };
      return await readAutomationStudioDatasetCaptureInventory(options.signal === undefined ? input : { ...input, signal: options.signal });
    } catch (error) {
      failed = true;
      throw error instanceof Error && /^capture\.[a-z_]+$/u.test(error.message) ? error : new Error("capture.storage_failed");
    } finally {
      try { await reader.close(); }
      catch {
        // A secondary lease-close failure must not replace the primary safe refusal.
        if (!failed) throw new Error("capture.storage_failed");
      }
    }
  }
}

function checkAbort(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Error("capture.cancelled");
}

function encodedSize(page: AutomationStudioDatasetCaptureReadbackPage): number {
  return Buffer.byteLength(JSON.stringify({ ok: true, payload: page }), "utf8");
}
