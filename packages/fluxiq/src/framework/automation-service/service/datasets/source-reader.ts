import type { AutomationStudioDatasetCaptureReader } from "@fluxiq/contracts/records";
import { AutomationStudioProjectDatasetCaptureReader } from "../../../persistence/automation/project/dataset-captures/index.ts";
import type { AutomationStudioProjectDatabasePool } from "../../../persistence/automation/project/index.ts";
import type { AutomationStudioProjectStore } from "../projects/index.ts";

/** Trusted project capability with one lease per operation; cancellation/early iterator return closes it too. */
export function automationStudioDatasetCaptureReader(input: { projectId: string; projects: AutomationStudioProjectStore; pool: AutomationStudioProjectDatabasePool | undefined }): AutomationStudioDatasetCaptureReader {
  const open = async () => {
    await input.projects.findProjectSummary(input.projectId);
    return await AutomationStudioProjectDatasetCaptureReader.open({ pool: input.pool, projectId: input.projectId });
  };
  return {
    async getReceipt(captureId) {
      const reader = await open();
      try { return await reader.getReceipt(captureId); }
      finally { await reader.close(); }
    },
    async *chunks(request) {
      const reader = await open();
      try { yield* reader.chunks(request); }
      finally { await reader.close(); }
    }
  };
}
