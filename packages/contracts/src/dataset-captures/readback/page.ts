import type { AutomationStudioDatasetCaptureReadbackCapture } from "./capture.ts";
import type { AutomationStudioDatasetCaptureReadbackFragment } from "./fragment.ts";

/** Exhaustion means the committed snapshot was read; receipt state still governs completeness. */
export type AutomationStudioDatasetCaptureReadbackPage = {
  capture: AutomationStudioDatasetCaptureReadbackCapture;
  fragments: AutomationStudioDatasetCaptureReadbackFragment[];
  page: { nextCursor: string | null; exhausted: boolean };
};
