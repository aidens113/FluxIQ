import type { UsageRunRow, WorkspaceUsage } from "./types";

/** Every run of the month with its project and Flow, newest first. */
export function flattenRuns(usage: WorkspaceUsage): UsageRunRow[] {
  return usage.projects
    .flatMap((project) => project.flows.flatMap((flow) => flow.runs.map((run) => ({ ...run, projectName: project.name, flowName: flow.name }))))
    .sort((a, b) => b.atMs - a.atMs);
}
