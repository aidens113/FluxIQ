import type { AutomationStudioDatasetCaptureReadbackPage } from "@fluxiq/contracts/records";

export type DatasetCaptureReadbackHead = {
  capture: AutomationStudioDatasetCaptureReadbackPage["capture"];
  fingerprint: string;
};
