import type { AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";

/**
 * Where a project keeps the rows its reads captured. `reader` reads back any
 * capture of the project, whoever wrote it, through its own receipts; a writer
 * is opened for one client session, and closed by whoever opened it.
 */
export type EnvironmentDataCaptures = {
  available(): boolean;
  reader(projectId: string): AutomationStudioDatasetCaptureReader;
  open(scope: { projectId: string; sessionId: string }): Promise<{ writer: AutomationStudioDatasetCaptureWriter; close(): Promise<void> }>;
};
