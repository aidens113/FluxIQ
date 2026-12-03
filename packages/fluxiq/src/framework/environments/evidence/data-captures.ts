import type { AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";

/** Where a project keeps the rows its reads captured: written whole, and read back through its own receipts. Closed by whoever opened it. */
export type EnvironmentDataCaptures = {
  available(): boolean;
  open(scope: { projectId: string; sessionId: string }): Promise<{ writer: AutomationStudioDatasetCaptureWriter & AutomationStudioDatasetCaptureReader; close(): Promise<void> }>;
};
