import type { AutomationStudioDatasetCaptureChunk } from "./chunk.ts";
import type { AutomationStudioDatasetCaptureReceipt } from "./receipt.ts";

/** Streams every committed part in order without a total row or byte ceiling. */
export interface AutomationStudioDatasetCaptureReader {
  getReceipt(captureId: string): Promise<AutomationStudioDatasetCaptureReceipt | null>;
  chunks(input: { captureId: string; afterSequence?: number }): AsyncIterable<AutomationStudioDatasetCaptureChunk>;
}
