import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef, AutomationStudioRecordSelection } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../core/index.ts";

/** Complete private computational rows and their exact original captures; never a model packet. */
export type AutomationStudioDatasetCaptureDataValue = {
  records: JsonObject[];
  recordsCapture: AutomationStudioDatasetCaptureRef;
  datasetCaptures: AutomationStudioDatasetCaptureReceipt[];
  sourceState: "complete" | "incomplete";
  /** Trusted derived read selection. The original records and receipts remain complete. */
  selection?: AutomationStudioRecordSelection;
};
