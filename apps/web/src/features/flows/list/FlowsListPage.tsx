"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useProgramTransport } from "../../automation-studio/data/use-program-transport";
import { chipTone } from "../../home/model";
import { EmptyState, InlineNotice, LinkButton, PageLayout, ResourceView, RunInCloudLink, StatusChip, type Resource } from "../../panel-kit";
import { PublishPanelPage, usePanelContext } from "../../panel-shell";
import { loadFlowListing, type FlowListing } from "../data";
import { listedFlows } from "../model";
import { FlowsProjectPicker } from "./FlowsProjectPicker";
import { useLoaded } from "../use-loaded";
import "../flows.css";

/** The project's Flows: search them, open one, and see how each last ran. */
export function FlowsListPage() {
  const studio = useProgramTransport("automation-studio");
  const { context } = usePanelContext();
  const projectId = context.projectId ?? null;
  const [search, setSearch] = useState("");
  const listing = useLoaded(projectId, useCallback((signal: AbortSignal) => loadFlowListing(studio, projectId ?? "", signal), [studio, projectId]));
  const resource: Resource<FlowListing> =
    listing.state === "ready" ? { state: "ready", data: listing.data } : listing.state === "error" ? { state: "error", retry: listing.reload } : { state: "loading" };
  return (
    <PageLayout title="Flows" description="The Flows in this project: open one, run it, or see how it last ran.">
      <PublishPanelPage page="flows" />
      {projectId === null ? (
        <FlowsProjectPicker />
      ) : (
        <section className="flows-list" aria-label="Flows in this project" aria-busy={listing.state === "loading"}>
          <label className="flows-search">
            <span>Search</span>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a Flow by name or what it does" />
          </label>
          <ResourceView
            resource={resource}
            loadingLabel="Loading the Flows"
            errorTitle="The Flows could not be loaded"
            errorMessage={listing.state === "error" ? listing.message : ""}
            isEmpty={(data) => data.flows.length === 0}
            empty={{ title: "This project has no Flows yet", description: "Ask FluxIQ to make one." }}
          >
            {(data) => {
              const rows = listedFlows(data.flows, data.runs ?? [], search, projectId, Date.now());
              return (
                <>
                  {data.runs === undefined ? <InlineNotice tone="warning" message="How each Flow last ran could not be read." /> : null}
                  {rows.length === 0 ? <EmptyState title="No Flow matches that search." description="Try fewer or different words." /> : (
                    <ul className="flows-rows">
                      {rows.map((row) => (
                        <li key={row.flowId} className="flows-row">
                          <div className="flows-row-main">
                            <Link className="flows-row-name" href={row.href}>{row.name}</Link>
                            {row.description ? <span className="flows-muted">{row.description}</span> : null}
                          </div>
                          <div className="flows-row-side">
                            {row.lastRun ? (
                              <Link className="flows-run" href={row.lastRun.runHref} aria-label={`Last run of ${row.name}: ${row.lastRun.label}, ${row.lastRun.ago}`}>
                                <StatusChip tone={chipTone(row.lastRun.tone)} label={row.lastRun.label} /> · {row.lastRun.ago}
                              </Link>
                            ) : (
                              <span className="flows-muted">Not run yet</span>
                            )}
                            <RunInCloudLink projectId={projectId} flowId={row.flowId} size="compact" ariaLabel={`Run ${row.name} in cloud`} />
                            <LinkButton href={row.href} ariaLabel={`Open ${row.name}`}>Open</LinkButton>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              );
            }}
          </ResourceView>
        </section>
      )}
    </PageLayout>
  );
}
