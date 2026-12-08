"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { RunDetailView } from "../../automation-studio/runtime";
import { useProgramTransport } from "../../automation-studio/data/use-program-transport";
import { LinkButton, PageLayout, ResourceView, WatchLiveLink, dataHref, useResource } from "../../panel-kit";
import { PublishPanelPage } from "../../panel-shell";
import { loadRunRows } from "../data";
import { runHeadline } from "../model";
import "../runs.css";

/**
 * One run: its answer in a line, then the existing run detail (what happened step by step, the action log
 * with each action's page state, and the evidence). The run's project is found from the run list, since the
 * address names only the run. A run on a cloud browser links to its live view; every run links to its Data.
 */
export function RunPage(props: { runId: string }) {
  const router = useRouter();
  const studio = useProgramTransport("automation-studio");
  const runs = useResource(useCallback((signal: AbortSignal) => loadRunRows(studio, signal), [studio]));
  const row = runs.state === "ready" ? runs.data.rows.find((candidate) => candidate.runId === props.runId) : undefined;
  const actions = row ? (
    <>
      {row.environmentId ? <WatchLiveLink environmentId={row.environmentId} /> : null}
      <LinkButton href={dataHref({ projectId: row.projectId, flowId: row.flowId, runId: row.runId })}>Data</LinkButton>
    </>
  ) : undefined;
  return (
    <PageLayout title={row ? runHeadline(row) : "Run"} back={{ href: "/runs", label: "All runs" }} {...(actions ? { actions } : {})}>
      <PublishPanelPage page="runs" selection={row ? { runId: props.runId, flowId: row.flowId } : { runId: props.runId }} />
      <ResourceView
        resource={runs}
        loadingLabel="Loading this run"
        errorTitle="Could not read this run"
        errorMessage="Check that the engine is running, then try again."
        isEmpty={(data) => !data.rows.some((candidate) => candidate.runId === props.runId)}
        empty={{ title: "This run was not found.", description: "It may have been deleted.", action: <LinkButton href="/runs">See all runs</LinkButton> }}
      >
        {() => (row ? (
          <div className="runs-detail">
            <RunDetailView projectId={row.projectId} runId={row.runId} runDetail={null} loading={false} error="" onBack={() => router.push("/runs")} />
          </div>
        ) : null)}
      </ResourceView>
    </PageLayout>
  );
}
