"use client";

import React, { useCallback, useEffect, useState } from "react";
import { panelFluxNodeClient } from "../panel-client";
import type { PanelRunResult } from "../run-types";
import { loadWaitingRuns } from "./load-waiting-runs";
import { WaitingRunCard } from "./WaitingRunCard";
import "./waiting-run.css";

/**
 * The person's runs that wait for their secret inputs, each with its form: all of them, or one Flow's. Draws nothing while
 * there are none. `except` is a run shown beside this already; `onCarriedOn` hears which run carries one on.
 */
export function WaitingRuns(props: { flowId?: string | undefined; except?: string | undefined; onCarriedOn?(runId: string): void }) {
  const { flowId } = props;
  const [runs, setRuns] = useState<PanelRunResult[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [problem, setProblem] = useState("");
  const load = useCallback(async (from: string | undefined, stale: () => boolean) => {
    try {
      const page = await loadWaitingRuns(await panelFluxNodeClient(), { flowId, cursor: from });
      if (stale()) return;
      setRuns((was) => (from === undefined ? page.runs : [...was, ...page.runs]));
      setCursor(page.nextCursor);
      setProblem("");
    } catch {
      if (!stale()) setProblem("The runs waiting for your secret inputs could not be read. Reload to try again.");
    }
  }, [flowId]);
  useEffect(() => {
    let left = false;
    void load(undefined, () => left);
    return () => { left = true; };
  }, [load]);
  const shown = runs.filter((result) => result.runId !== props.except);
  if (shown.length === 0 && cursor === undefined && problem === "") return null;
  return (
    <section className="waiting-runs" aria-label="Runs waiting for their secret inputs">
      {shown.map((result) => (
        <React.Fragment key={result.runId}>
          {flowId === undefined ? <strong>{result.name}</strong> : null}
          <WaitingRunCard
            result={result}
            onCarriedOn={(runId) => {
              setRuns((was) => was.filter((each) => each.runId !== result.runId));
              props.onCarriedOn?.(runId);
            }}
          />
        </React.Fragment>
      ))}
      {cursor === undefined ? null : <button type="button" className="button" onClick={() => void load(cursor, () => false)}>Look at earlier waiting runs</button>}
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}
