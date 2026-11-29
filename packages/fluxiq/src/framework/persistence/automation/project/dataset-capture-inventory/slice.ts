import type { AutomationStudioDatasetCaptureReadbackCapture } from "@fluxiq/contracts/records";

export type DatasetCaptureInventorySlice = { captures: AutomationStudioDatasetCaptureReadbackCapture[]; nextPosition: number; exhausted: boolean };
