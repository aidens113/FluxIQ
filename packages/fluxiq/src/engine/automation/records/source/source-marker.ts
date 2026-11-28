import type { AutomationStudioDatasetCaptureRef } from "@fluxiq/contracts/records";

/** A source-proven value's saved trace location; it contains no source bytes. */
export type AutomationStudioDatasetCaptureSourceMarker = {
  $source: { recordsCapture: AutomationStudioDatasetCaptureRef; sourceState: "complete" | "incomplete"; path: string };
};
