import type { AutomationStudioDatasetCaptureReadbackFragment } from "@fluxiq/contracts/records";
import type { DatasetCaptureReadbackPosition } from "./position.ts";

export type DatasetCaptureReadbackSlice = {
  fragments: AutomationStudioDatasetCaptureReadbackFragment[];
  next: DatasetCaptureReadbackPosition;
  exhausted: boolean;
};
