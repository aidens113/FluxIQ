import type { AutomationStudioDatasetCaptureReadbackCapture } from "./capture.ts";

/** A fenced membership inventory. Exhaustion never upgrades any capture's source state. */
export type AutomationStudioDatasetCaptureInventoryPage = {
  captures: AutomationStudioDatasetCaptureReadbackCapture[];
  checkpoint: string;
  page: { nextCursor: string | null; exhausted: boolean };
};
