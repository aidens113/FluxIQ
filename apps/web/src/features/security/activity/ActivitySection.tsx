"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, EmptyState, ErrorState, InlineNotice, PageSection, SkeletonRows } from "../../panel-kit";
import type { Guarded } from "../model";
import { ActivityList } from "./ActivityList";
import { loadActivity } from "./data";
import { isSystemActivity, type ActivityEntry, type ActivityPage } from "./model";
import "./activity.css";

/** What the section shows: loading, no access, could not read, or the entries so far and where the next page starts. */
export type ActivityState =
  | { state: "loading" }
  | { state: "denied" }
  | { state: "error" }
  | { state: "ready"; entries: ActivityEntry[]; next: string | null; more: "idle" | "loading" | "error" };

type Load = (cursor: string | null, signal?: AbortSignal) => Promise<Guarded<ActivityPage>>;

function readyOrDenied(answer: Guarded<ActivityPage>, before: ActivityEntry[]): ActivityState {
  if (answer.state === "denied") return { state: "denied" };
  return { state: "ready", entries: [...before, ...answer.data.entries], next: answer.data.next, more: "idle" };
}

/**
 * The workspace's activity for its owner or an administrator: who did what,
 * whether it was allowed, to what and when, newest first, with "Load more"
 * for older entries. Anyone else is told they have no access; the server
 * decides that (and records it), the screen only says so. It asks once when
 * the page opens, so a refused person is not refused again every few
 * seconds; reloading the page asks again.
 */
export function ActivitySection(props: { load?: Load; now?: () => number }) {
  const [view, setView] = useState<ActivityState>({ state: "loading" });
  const [showSystem, setShowSystem] = useState(false);
  const load = useRef<Load>(props.load ?? loadActivity);
  load.current = props.load ?? loadActivity;

  useEffect(() => {
    const controller = new AbortController();
    const ask = async () => {
      try {
        const answer = await load.current(null, controller.signal);
        if (!controller.signal.aborted) setView(readyOrDenied(answer, []));
      } catch {
        if (!controller.signal.aborted) setView({ state: "error" });
      }
    };
    void ask();
    return () => controller.abort();
  }, []);

  const loadMore = useCallback(async () => {
    if (view.state !== "ready" || view.next === null || view.more === "loading") return;
    const current = view;
    setView({ ...current, more: "loading" });
    try {
      setView(readyOrDenied(await load.current(current.next), current.entries));
    } catch {
      setView({ ...current, more: "error" });
    }
  }, [view]);

  return (
    <PageSection
      title="Activity"
      description="What people did in this FluxIQ, newest first."
      actions={<label className="activity-system"><input type="checkbox" checked={showSystem} onChange={(event) => setShowSystem(event.target.checked)} /> Show system activity</label>}
    >
      <ActivityBody view={view} showSystem={showSystem} now={(props.now ?? Date.now)()} onMore={() => void loadMore()} />
    </PageSection>
  );
}

function ActivityBody(props: { view: ActivityState; showSystem: boolean; now: number; onMore: () => void }) {
  const { view } = props;
  if (view.state === "loading") return <SkeletonRows label="Loading activity" />;
  if (view.state === "denied") return <InlineNotice tone="info" message="You do not have access to this." />;
  if (view.state === "error") return <ErrorState title="Could not read the activity" message="Check that the engine is running, then reload." />;
  const entries = props.showSystem ? view.entries : view.entries.filter((entry) => !isSystemActivity(entry));
  const empty = entries.length === 0 && view.next === null;
  return (
    <>
      {empty ? <EmptyState title="Nothing has been recorded yet" description="What people do here shows up in this list." /> : <ActivityList entries={entries} now={props.now} />}
      {view.next !== null ? (
        <Button disabled={view.more === "loading"} onClick={props.onMore}>{view.more === "loading" ? "Loading…" : "Load more"}</Button>
      ) : empty ? null : <p className="security-muted">That is everything recorded.</p>}
      {view.more === "error" ? <InlineNotice tone="error" message="Could not read more activity. Try again." /> : null}
    </>
  );
}
