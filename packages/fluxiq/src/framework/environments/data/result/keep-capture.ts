import type { AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import type { AutomationStudioDatasetCaptureDataValue } from "../../../../engine/automation/records/source/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";
import { writeEnvironmentDataCapture } from "./write-capture.ts";

/** Opens a project's dataset capture writer for one client session, as the host authorizes it. */
export type EnvironmentDataCaptures = { open(scope: { projectId: string; sessionId: string }): Promise<{ writer: AutomationStudioDatasetCaptureWriter; close(): Promise<void> }> };

/** Writes a read's rows, whole, as a capture of the project (`writeEnvironmentDataCapture`) and lets its writer go, written or not. */
export async function keepEnvironmentDataCapture(captures: EnvironmentDataCaptures, scope: { projectId: string; sessionId: string }, data: EnvironmentReadData, names: { datasetId: string; sourceKey: string; schemaKey: string }): Promise<AutomationStudioDatasetCaptureDataValue> {
  const lease = await captures.open(scope);
  try {
    return await writeEnvironmentDataCapture(lease.writer, data, names);
  } finally {
    await lease.close();
  }
}
