import { AutomationStudioProjectDatasetCaptureStore, type AutomationStudioProjectDatabasePool, type AutomationStudioDatasetCaptureScope } from "../../../../persistence/automation/project/index.ts";
import type { AutomationStudioProjectStore } from "../../projects/index.ts";

/** Opens project-local writers only for a scope already authorized by the command host. */
export class AutomationStudioDatasetCaptureWriters {
  readonly available: boolean;
  constructor(private readonly projects: AutomationStudioProjectStore, private readonly pool: AutomationStudioProjectDatabasePool | undefined) { this.available = pool !== undefined; }
  async open(input: { projectId: string; sessionId: string; runId?: string; nodeId?: string; attemptId?: string }) {
    if (!this.pool) throw new Error("capture.storage_failed");
    await this.projects.findProjectSummary(input.projectId);
    const scope: AutomationStudioDatasetCaptureScope = { sessionId: input.sessionId };
    if (input.runId !== undefined) scope.runId = input.runId;
    if (input.nodeId !== undefined) scope.nodeId = input.nodeId;
    if (input.attemptId !== undefined) scope.attemptId = input.attemptId;
    const writer = await AutomationStudioProjectDatasetCaptureStore.open({ pool: this.pool, projectId: input.projectId, scope });
    return { writer, close: () => writer.close() };
  }
}
