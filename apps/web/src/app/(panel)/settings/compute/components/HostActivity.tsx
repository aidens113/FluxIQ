"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, InlineNotice, StatusChip } from "../../../../../features/panel-kit";
import { computeRequest } from "./compute-request";
import { ComputeRequestError } from "./compute-request-error";
import { formatMoment } from "./format";
import type { ActivityRow } from "./types";

type Page = { activity: ActivityRow[]; more: boolean };

function problemOf(error: unknown): string {
  return error instanceof ComputeRequestError ? error.message : "The activity could not be read. Close this and open it again.";
}

/** A host's recent operations and the reconciler's repairs, newest 50 first, then "Show older". */
export function HostActivity(props: { hostId: string }) {
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [problem, setProblem] = useState("The activity could not be read. Close this and open it again.");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const load = useCallback(async (before?: number) => {
    const page = await computeRequest<Page>("GET", `/hosts/${encodeURIComponent(props.hostId)}/activity${before === undefined ? "" : `?before=${before}`}`);
    return page;
  }, [props.hostId]);
  useEffect(() => {
    let live = true;
    setState("loading");
    async function first() {
      try {
        const page = await load();
        if (!live) return;
        setRows(page.activity);
        setMore(page.more);
        setState("ready");
      } catch (error) {
        if (!live) return;
        setProblem(problemOf(error));
        setState("failed");
      }
    }
    void first();
    return () => {
      live = false;
    };
  }, [load]);
  async function older() {
    const last = rows[rows.length - 1];
    if (!last) return;
    setLoadingOlder(true);
    try {
      const page = await load(last.atMs);
      setRows((current) => [...current, ...page.activity]);
      setMore(page.more);
    } catch (error) {
      setProblem(problemOf(error));
      setState("failed");
    } finally {
      setLoadingOlder(false);
    }
  }
  if (state === "loading") return <p role="status">Loading activity</p>;
  if (state === "failed") return <InlineNotice tone="error" message={problem} />;
  if (rows.length === 0) return <p>Nothing has happened on this host yet.</p>;
  return (
    <div>
      <ul aria-label="Recent activity" className="compute-activity">
        {rows.map((row, index) => (
          <li key={`${row.atMs}-${index}`}>
            <StatusChip tone={row.ok ? "ok" : "danger"} label={row.ok ? "Done" : "Failed"} />
            <span>{row.detail}</span>
            <small>{formatMoment(row.atMs)}</small>
          </li>
        ))}
      </ul>
      {more ? <Button busy={loadingOlder} onClick={() => void older()}>Show older</Button> : null}
    </div>
  );
}
