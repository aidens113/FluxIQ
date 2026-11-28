import type { AutomationStudioDatasetCaptureBegin } from "./begin.ts";
import type { AutomationStudioDatasetCaptureChunk } from "./chunk.ts";
import type { AutomationStudioDatasetCaptureFailure } from "./failure.ts";
import type { AutomationStudioDatasetCaptureFinish } from "./finish.ts";
import type { AutomationStudioDatasetCaptureReceipt } from "./receipt.ts";
import type { AutomationStudioDatasetCaptureRef } from "./ref.ts";

/** Durable capture writes. Chunk sizing/backpressure never truncate the total source. */
export interface AutomationStudioDatasetCaptureWriter {
  begin(input: AutomationStudioDatasetCaptureBegin): Promise<AutomationStudioDatasetCaptureRef>;
  append(chunk: AutomationStudioDatasetCaptureChunk): Promise<{ nextSequence: number }>;
  finish(input: AutomationStudioDatasetCaptureFinish): Promise<AutomationStudioDatasetCaptureReceipt>;
  fail(input: AutomationStudioDatasetCaptureFailure): Promise<AutomationStudioDatasetCaptureReceipt>;
}
