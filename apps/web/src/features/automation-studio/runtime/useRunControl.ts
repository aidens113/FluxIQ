"use client";

// A live run's take-over and hand-back, as the run panel drives them.
//
// A FluxNode run's control is the run's own: the person takes the page (the run holds, touching nothing) and hands
// it back (the run goes on). The server answers each with success or a refusal, and does not describe a held
// state, so who has the page is what the last accepted call said, never what a button press suggested. Whether the
// run is working live or checking itself offline comes from the run's own events.

import { useCallback, useEffect, useRef, useState } from "react";
import type { RunLiveState } from "../fluxnode-runs";
import type { RuntimeRunControlAnswer } from "./run-commands";
import type { RuntimeExecutionCommands } from "./runtime-host";

export type RunControlHandle = {
  /** Whether this host can hand a run's page over at all. */
  available: boolean;
  answer: RuntimeRunControlAnswer | null;
  busy: boolean;
  error: string;
  canTakeOver: boolean;
  takeOver(): Promise<void>;
  handBack(): Promise<void>;
};

export function useRunControl(input: { runId: string | null; live: RunLiveState; commands: Pick<RuntimeExecutionCommands, "takeOver" | "handBack"> }): RunControlHandle {
  const { runId, live, commands } = input;
  const [holder, setHolder] = useState<"fluxiq" | "person">("fluxiq");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Answers for a run the panel has moved on from are dropped.
  const currentRef = useRef<string | null>(null);
  currentRef.current = runId;
  const available = Boolean(commands.takeOver && commands.handBack);

  useEffect(() => {
    setHolder("fluxiq");
    setError("");
  }, [runId]);

  const send = useCallback(async (call: ((id: string) => Promise<{ ok: boolean; error?: string }>) | undefined, next: "fluxiq" | "person") => {
    if (!runId || !call) return;
    setBusy(true);
    try {
      const result = await call(runId);
      if (currentRef.current !== runId) return;
      if (result.ok) { setHolder(next); setError(""); }
      else setError(result.error ?? "The run's controls could not be reached.");
    } catch {
      if (currentRef.current === runId) setError("The run's controls could not be reached.");
    } finally {
      setBusy(false);
    }
  }, [runId]);

  const takeOver = useCallback(() => send(commands.takeOver, "person"), [commands.takeOver, send]);
  const handBack = useCallback(() => send(commands.handBack, "fluxiq"), [commands.handBack, send]);

  const answer: RuntimeRunControlAnswer | null = runId
    ? { runId, live: true, holder, progress: { label: holder === "person" ? "You have the page" : live.label, ...(holder === "person" ? { detail: "FluxIQ touches nothing until you return control." } : live.detail ? { detail: live.detail } : {}) } }
    : null;
  const canTakeOver = Boolean(available && runId && !busy && holder === "fluxiq");
  return { available, answer, busy, error, canTakeOver, takeOver, handBack };
}
