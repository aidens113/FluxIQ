import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef } from "../dataset-captures/index.ts";
import type { AutomationStudioRecordSelection } from "./selection/index.ts";

/** Exact contributing source artifacts, separate from derived row counts and presentation. */
export type AutomationStudioRecordSourceLineage = {
  datasetCaptures: readonly AutomationStudioDatasetCaptureReceipt[];
  recordsCapture?: AutomationStudioDatasetCaptureRef;
  sourceState: "complete" | "incomplete" | "failed" | "legacy_unknown";
  selection?: AutomationStudioRecordSelection;
};
