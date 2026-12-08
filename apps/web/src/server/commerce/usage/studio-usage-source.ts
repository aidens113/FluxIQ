import type { UsageSource } from "./types";

/** The part of the automation studio service the usage read model reads (the workspace FluxIQ's `programs.automationStudio`). */
export type StudioUsageService = {
  listProjects(): Promise<{ projects: Array<{ id: string; name: string }> }>;
  listFlows(projectId: string): Promise<Array<{ flow: { flowId: string; name: string } }>>;
  listFlowRunSummaries(input: { projectId: string; sort?: "started"; direction?: "desc"; limit?: number; offset?: number }): Promise<{ runs: Array<{ runId: string; flowId: string; status: string; startedAt?: number; updatedAt: number; tokenUsage?: { estimatedCostUsd?: number } }>; total: number }>;
  creationSpends: { get(projectId: string, flowId: string): Promise<{ spentUsd: number } | undefined> };
};

/** The usage source over one workspace's own automation studio, so it reads only that workspace's projects. */
export function studioUsageSource(studio: StudioUsageService): UsageSource {
  return {
    async listProjects() {
      return (await studio.listProjects()).projects.map((project) => ({ projectId: project.id, name: project.name }));
    },
    async listFlows(projectId) {
      return (await studio.listFlows(projectId)).map((entry) => ({ flowId: entry.flow.flowId, name: entry.flow.name }));
    },
    async listRuns(projectId, page) {
      const listed = await studio.listFlowRunSummaries({ projectId, sort: "started", direction: "desc", offset: page.offset });
      return {
        total: listed.total,
        runs: listed.runs.map((run) => ({ runId: run.runId, flowId: run.flowId, status: run.status, ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }), updatedAt: run.updatedAt, ...(run.tokenUsage?.estimatedCostUsd === undefined ? {} : { estimatedCostUsd: run.tokenUsage.estimatedCostUsd }) }))
      };
    },
    async creationSpendUsd(projectId, flowId) {
      return (await studio.creationSpends.get(projectId, flowId))?.spentUsd ?? null;
    }
  };
}
