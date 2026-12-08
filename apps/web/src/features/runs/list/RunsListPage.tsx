"use client";

import { useCallback, useState } from "react";
import { useProgramTransport } from "../../automation-studio/data/use-program-transport";
import { WaitingRuns } from "../../automation-studio/fluxnode-runs";
import { EmptyState, InlineNotice, PageLayout, ResourceView, useResource } from "../../panel-kit";
import { PublishPanelPage } from "../../panel-shell";
import { loadRunRows } from "../data";
import { ANY_RUN_FILTER, filterRuns, flowOptions, type RunFilter } from "../model";
import { RunsFilters } from "./RunsFilters";
import { RunsListRow } from "./RunsListRow";
import "../runs.css";

/** Every run from every client, newest first, filterable by Flow, client and result. */
export function RunsListPage() {
  const studio = useProgramTransport("automation-studio");
  const runs = useResource(useCallback((signal: AbortSignal) => loadRunRows(studio, signal), [studio]));
  const [filter, setFilter] = useState<RunFilter>(ANY_RUN_FILTER);
  const now = Date.now();
  const flowId = filter.flowId === "any" ? undefined : filter.flowId;
  return (
    <PageLayout title="Runs" description="Every run of your Flows, from any client, newest first.">
      <PublishPanelPage page="runs" selection={flowId ? { flowId } : {}} />
      <WaitingRuns />
      <ResourceView
        resource={runs}
        loadingLabel="Loading your runs"
        errorTitle="Could not read your runs"
        errorMessage="Check that the engine is running, then try again."
        isEmpty={(data) => data.rows.length === 0}
        empty={{ title: "No runs yet", description: "When a Flow runs, from any client, it shows up here." }}
      >
        {(data) => {
          const shown = filterRuns(data.rows, filter);
          return (
            <div className="runs">
              {data.incomplete ? <InlineNotice tone="warning" message="Some Flow names could not be read, so some runs show a general name." /> : null}
              <RunsFilters filter={filter} flows={flowOptions(data.rows)} onChange={setFilter} />
              {shown.length === 0 ? (
                <EmptyState title="No runs match these filters." description="Widen the Flow, client or result to see more." />
              ) : (
                <ul className="runs-list" aria-label="Runs">
                  {shown.map((row) => <RunsListRow key={row.runId} row={row} now={now} />)}
                </ul>
              )}
            </div>
          );
        }}
      </ResourceView>
    </PageLayout>
  );
}
