"use client";

import { DataTable, InlineNotice, KeyValue, PageSection, StatusChip } from "../../../../features/panel-kit";
import { describeRunStatus } from "./describe-run-status";
import { flattenRuns } from "./flatten-runs";
import { formatDate, formatUsd } from "./format";
import type { WorkspaceUsage } from "./types";

/** The month's estimated model cost: the total, then by project, by Flow and by run. */
export function UsageView({ usage }: { usage: WorkspaceUsage }) {
  const runs = flattenRuns(usage);
  const flows = usage.projects.flatMap((project) => project.flows.map((flow) => ({ project, flow })));
  return (
    <>
      <PageSection title="Estimated model cost" description="These figures are estimates from each run's own token counts. Your model provider's invoice is what you owe.">
        <KeyValue rows={[
          ["Estimated cost", formatUsd(usage.estimatedCostUsd)],
          ["Runs", String(usage.runCount)]
        ]} />
        {usage.runsWithoutCost > 0 ? <InlineNotice tone="info" message={`${usage.runsWithoutCost} ${usage.runsWithoutCost === 1 ? "run" : "runs"} did not record a cost and ${usage.runsWithoutCost === 1 ? "is" : "are"} counted as $0.`} /> : null}
      </PageSection>
      <PageSection title="By project">
        <DataTable label="Estimated cost by project" columns={["Project", "Runs", "Estimated cost"]} empty="No runs this month." rowKeys={usage.projects.map((project) => project.projectId)} rows={usage.projects.map((project) => [project.name, String(project.runCount), formatUsd(project.estimatedCostUsd)])} />
      </PageSection>
      <PageSection title="By Flow">
        <DataTable
          label="Estimated cost by Flow"
          columns={["Flow", "Project", "Runs", "Estimated cost", "Building it so far"]}
          empty="No runs this month."
          rowKeys={flows.map(({ project, flow }) => `${project.projectId}:${flow.flowId}`)}
          rows={flows.map(({ project, flow }) => [flow.name, project.name, String(flow.runCount), formatUsd(flow.estimatedCostUsd), flow.creationEstimatedCostUsd === null ? "Not recorded" : formatUsd(flow.creationEstimatedCostUsd)])}
        />
      </PageSection>
      <PageSection title="By run">
        <DataTable
          label="Estimated cost by run"
          columns={["Started", "Flow", "Project", "Status", "Estimated cost"]}
          empty="No runs this month."
          rowKeys={runs.map((run) => run.runId)}
          rows={runs.map((run) => {
            const status = describeRunStatus(run.status);
            return [formatDate(run.atMs), run.flowName, run.projectName, <StatusChip tone={status.tone} label={status.label} />, run.costRecorded ? formatUsd(run.estimatedCostUsd) : "Not recorded"];
          })}
        />
      </PageSection>
    </>
  );
}
