import { createHash } from "node:crypto";
import { parseAutomationStudioDatasetCaptureInventoryPage, type AutomationStudioDatasetCaptureInventoryPage } from "@fluxiq/contracts/records";
import type { AutomationStudioProjectDatasetCaptureReader, DatasetCaptureInventoryFence } from "../../../../persistence/automation/project/dataset-captures/index.ts";
import type { DatasetCaptureReadbackCursor } from "./cursor.ts";
import type { DatasetCaptureInventoryBinding } from "./inventory-binding.ts";
import type { datasetCaptureInventoryRequest } from "./inventory-request.ts";

/** A project checkpoint precedes learning a run id; filters never change its authority. */
export async function readAutomationStudioDatasetCaptureInventory(input: { request: ReturnType<typeof datasetCaptureInventoryRequest>; reader: AutomationStudioProjectDatasetCaptureReader; cursors: DatasetCaptureReadbackCursor; responseBytes: number; signal?: AbortSignal }): Promise<AutomationStudioDatasetCaptureInventoryPage> {
  const { request, reader, cursors } = input;
  const cursor = request.cursor == null ? undefined : cursors.readInventory(request.cursor, request.projectId);
  const empty: DatasetCaptureInventoryFence = { position: 0, captureId: null, digest: createHash("sha256").digest("hex") };
  const requestedAfter = request.afterCheckpoint == null ? undefined : cursors.readCheckpoint(request.afterCheckpoint, request.projectId);
  if (cursor && (Object.hasOwn(cursor, "runId") !== Object.hasOwn(request, "runId") || cursor.runId !== request.runId)) throw new Error("capture.invalid_cursor");
  if (cursor && Object.hasOwn(request, "afterCheckpoint") && !sameFence(cursor.after, requestedAfter ?? empty)) throw new Error("capture.invalid_cursor");
  const after = cursor?.after ?? requestedAfter ?? empty;
  const snapshotInput = { after };
  const through = cursor?.through ?? await reader.inventorySnapshot(input.signal === undefined ? snapshotInput : { ...snapshotInput, signal: input.signal });
  const binding: DatasetCaptureInventoryBinding = { projectId: request.projectId, after, through, position: cursor?.position ?? after.position };
  if (request.runId !== undefined) binding.runId = request.runId;
  const checkpoint = cursors.checkpoint(request.projectId, through);
  const longest = cursors.inventory({ ...binding, position: Number.MAX_SAFE_INTEGER });
  const envelope: AutomationStudioDatasetCaptureInventoryPage = { captures: [], checkpoint, page: { nextCursor: longest, exhausted: false } };
  const budget = input.responseBytes - encodedSize(envelope);
  if (budget < 0) throw new Error("capture.readback_metadata_too_large");
  const pageInput: Parameters<AutomationStudioProjectDatasetCaptureReader["inventoryPage"]>[0] = { after, through, position: binding.position, encodedBudget: budget };
  if (binding.runId !== undefined) pageInput.runId = binding.runId;
  if (input.signal !== undefined) pageInput.signal = input.signal;
  const slice = await reader.inventoryPage(pageInput);
  const result: AutomationStudioDatasetCaptureInventoryPage = { captures: slice.captures, checkpoint, page: { nextCursor: slice.exhausted ? null : cursors.inventory({ ...binding, position: slice.nextPosition }), exhausted: slice.exhausted } };
  if (input.signal?.aborted) throw new Error("capture.cancelled");
  if (encodedSize(result) > input.responseBytes) throw new Error("capture.readback_budget_exceeded");
  const parsed = parseAutomationStudioDatasetCaptureInventoryPage(result);
  if (!parsed.ok) throw new Error("capture.inventory_corrupt");
  return parsed.page;
}

function sameFence(left: DatasetCaptureInventoryFence, right: DatasetCaptureInventoryFence): boolean {
  return left.position === right.position && left.captureId === right.captureId && left.digest === right.digest;
}

function encodedSize(page: AutomationStudioDatasetCaptureInventoryPage): number {
  return Buffer.byteLength(JSON.stringify({ ok: true, payload: page }), "utf8");
}
