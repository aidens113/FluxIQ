import { monthRange } from "./month-range";
import type { UsageFlow, UsageProject, UsageRun, UsageSource, WorkspaceUsage } from "./types";

/**
 * The workspace's estimated model cost for one UTC month: a total, then per
 * project, per Flow and per run. A run counts in the month it started in (the
 * month of its last update when it recorded no start). Figures come from the
 * runs' own token accounting and are estimates, never what a provider billed.
 * Returns null when `month` is not `YYYY-MM`.
 */
export async function readWorkspaceUsage(source: UsageSource, month: string): Promise<WorkspaceUsage | null> {
  const range = monthRange(month);
  if (range === null) return null;
  const projects: UsageProject[] = [];
  for (const project of await source.listProjects()) {
    const names = new Map((await source.listFlows(project.projectId)).map((flow) => [flow.flowId, flow.name]));
    const byFlow = new Map<string, UsageRun[]>();
    for (let offset = 0; ;) {
      const page = await source.listRuns(project.projectId, { offset });
      for (const run of page.runs) {
        const atMs = run.startedAt ?? run.updatedAt;
        if (atMs < range.fromMs || atMs >= range.toMs) continue;
        const costRecorded = typeof run.estimatedCostUsd === "number" && Number.isFinite(run.estimatedCostUsd);
        const runs = byFlow.get(run.flowId) ?? [];
        runs.push({ runId: run.runId, status: run.status, atMs, estimatedCostUsd: costRecorded ? run.estimatedCostUsd! : 0, costRecorded });
        byFlow.set(run.flowId, runs);
      }
      // Newest start first: once a page holds only runs that started before the month, no later page can hold one in it.
      offset += page.runs.length;
      const exhausted = page.runs.length === 0 || offset >= page.total;
      const allBefore = page.runs.length > 0 && page.runs.every((run) => run.startedAt !== undefined && run.startedAt < range.fromMs);
      if (exhausted || allBefore) break;
    }
    const flows: UsageFlow[] = [];
    for (const [flowId, runs] of byFlow) {
      runs.sort((a, b) => b.atMs - a.atMs);
      flows.push({ flowId, name: names.get(flowId) ?? flowId, runCount: runs.length, estimatedCostUsd: sum(runs.map((run) => run.estimatedCostUsd)), creationEstimatedCostUsd: await source.creationSpendUsd(project.projectId, flowId), runs });
    }
    flows.sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd || a.name.localeCompare(b.name));
    if (flows.length === 0) continue;
    projects.push({ projectId: project.projectId, name: project.name, runCount: sum(flows.map((flow) => flow.runCount)), estimatedCostUsd: sum(flows.map((flow) => flow.estimatedCostUsd)), flows });
  }
  projects.sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd || a.name.localeCompare(b.name));
  const allRuns = projects.flatMap((project) => project.flows.flatMap((flow) => flow.runs));
  return { month, ...range, currency: "USD", estimated: true, estimatedCostUsd: sum(projects.map((project) => project.estimatedCostUsd)), runCount: allRuns.length, runsWithoutCost: allRuns.filter((run) => !run.costRecorded).length, projects };
}

/** Sums in millionths of a dollar, so many small costs never drift. */
function sum(values: number[]): number {
  return values.reduce((total, value) => total + Math.round(value * 1_000_000), 0) / 1_000_000;
}
