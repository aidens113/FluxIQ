import type { AutomationStudioDatasetCaptureReceipt } from "./receipt.ts";

/** Expected totals are checked against stored framing and bytes, never accepted as counts. */
export type AutomationStudioDatasetCaptureFinish = {
  captureId: string;
  recordCount: number;
  byteCount: number;
  chunkCount: number;
  digest: string;
  state: "complete" | "incomplete";
  exclusions: AutomationStudioDatasetCaptureReceipt["exclusions"];
  issues: string[];
};
