"use client";

import { useCallback, useRef, useState } from "react";
import { RUN_STARTING_STATE, runLiveStateAfter, usePersonAsk, type PanelRunResult, type RunLiveState } from "../../automation-studio/fluxnode-runs";
import { followRuntimeRun, handBackRuntimeRun, startRuntimeRun, stopRuntimeRun, takeOverRuntimeRun } from "../../automation-studio/runtime";
import { runEnding, type RunEnding } from "./run-ending";

/** Where the Run button is: nothing yet, asking for inputs, a run going, or how it ended. */
export type RunState =
  | { state: "idle" }
  | { state: "asking" }
  | { state: "running"; runId: string; live: RunLiveState; holder: "fluxiq" | "person" }
  | ({ state: "ended"; runId: string; result: PanelRunResult } & RunEnding)
  | { state: "lost"; runId: string }
  | { state: "refused"; reason: string; runId?: string };

/**
 * A whole run of the Flow from its start, as a run of the Flow's FluxNode through the FluxNode API with the
 * panel session. The run is named as soon as it starts, so the page links to it in Runs while it goes, and it is
 * followed to its end, as is a run that carries one on (`follow`). Stop, Take control and Return control are the run's
 * own; whether it is working live or checking itself offline is the run's own events. A run that needs the person asks them in a window; when the
 * page stops following, it says the run may still be going rather than calling it failed.
 */
export function useRun(flow: { projectId: string; flowId: string }, onEnded: () => void) {
  const [run, setRun] = useState<RunState>({ state: "idle" });
  const person = usePersonAsk();
  const current = useRef<string | null>(null);
  const ask = useCallback(() => setRun({ state: "asking" }), []);
  const cancel = useCallback(() => setRun({ state: "idle" }), []);
  const follow = useCallback(async (runId: string) => {
    current.current = runId;
    setRun({ state: "running", runId, live: RUN_STARTING_STATE, holder: "fluxiq" });
    const ended = await followRuntimeRun(runId, {
      onEvent: (event) => setRun((was) => (was.state === "running" && was.runId === runId ? { ...was, live: runLiveStateAfter(was.live, event) } : was)),
      askPerson: person.ask
    });
    current.current = null;
    if (ended.ok) setRun({ state: "ended", runId, result: ended.result, ...runEnding(ended.result) });
    else setRun({ state: "lost", runId });
    onEnded();
  }, [onEnded, person.ask]);
  const start = useCallback(async (inputs: Record<string, unknown>) => {
    const started = await startRuntimeRun({ ...flow, inputs });
    if (!started.ok) {
      setRun({ state: "refused", reason: started.error || "The Flow could not be run." });
      return;
    }
    await follow(started.run.runId);
  }, [flow, follow]);
  const stop = useCallback(async () => {
    const runId = current.current;
    if (!runId) return;
    const stopped = await stopRuntimeRun(runId);
    if (!stopped.ok) setRun((was) => (was.state === "running" ? { state: "refused", reason: stopped.error, runId } : was));
  }, []);
  const hold = useCallback(async (holder: "fluxiq" | "person") => {
    const runId = current.current;
    if (!runId) return;
    const answered = await (holder === "person" ? takeOverRuntimeRun(runId) : handBackRuntimeRun(runId));
    if (answered.ok) setRun((was) => (was.state === "running" && was.runId === runId ? { ...was, holder } : was));
    else setRun((was) => (was.state === "running" ? { state: "refused", reason: answered.error, runId } : was));
  }, []);
  const takeControl = useCallback(() => hold("person"), [hold]);
  const returnControl = useCallback(() => hold("fluxiq"), [hold]);
  return { run, ask, cancel, start, follow, stop, takeControl, returnControl, person };
}
