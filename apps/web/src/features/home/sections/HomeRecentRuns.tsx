"use client";

import Link from "next/link";
import { StatusChip } from "../../panel-kit";
import { formatSpend } from "../../panel-shell";
import type { HomeRuns, Resource } from "../data";
import { agoText, chipTone, recentRuns, runDuration, runResult } from "../model";
import { HomeSection } from "./HomeSection";

export function HomeRecentRuns(props: { runs: Resource<HomeRuns>; now: number }) {
  return (
    <HomeSection
      id="recent-runs"
      title="Recent runs"
      resource={props.runs}
      errorTitle="Could not read your runs"
      empty={{ title: "No runs yet", description: "When a Flow runs, it shows up here." }}
      isEmpty={(data) => data.runs.length === 0}
      action={<Link className="home-link" href="/runs" aria-label="See all runs">All runs</Link>}
      render={(data) => (
        <ul className="home-list" aria-label="Recent runs">
          {recentRuns(data.runs).map((run) => {
            const result = runResult(run.status);
            const took = runDuration(run);
            return (
              <li key={run.runId} className="home-row">
                <Link className="home-row-main home-link" href={`/runs/${encodeURIComponent(run.runId)}`} aria-label={`Open the run of ${run.flowName}: ${result.label}`}>
                  <StatusChip tone={chipTone(result.tone)} label={result.label} /> {run.flowName}
                </Link>
                <span className="home-row-side home-muted">
                  {run.costUsd === undefined ? "cost not recorded" : formatSpend(run.costUsd)} · {agoText(run.startedAt, props.now)}{took ? ` · took ${took}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    />
  );
}
