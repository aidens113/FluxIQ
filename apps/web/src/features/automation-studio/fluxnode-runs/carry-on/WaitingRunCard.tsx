"use client";

import React, { useState } from "react";
import type { PanelRunResult } from "../run-types";
import { carryOnBudget, carryOnRun } from "./carry-on-run";
import { SecretInputsView } from "./SecretInputsView";
import "./waiting-run.css";

/**
 * A run that can be carried on: what it waits for in Core's words, the secret inputs it needs given again where it needs
 * any, and the one button that carries it on. Draws nothing for a run with neither a wait nor secrets to give.
 */
export function WaitingRunCard(props: { result: PanelRunResult; onCarriedOn(runId: string): void }) {
  const { result } = props;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const needed = result.secretInputsNeeded;
  if (result.resumeHandle === undefined || (needed === undefined && result.status !== "waiting_for_person")) return null;
  const addUsd = carryOnBudget(result);
  const words = addUsd > 0 ? `Add $${addUsd.toFixed(2)} and carry on` : "Carry on";
  const go = async (inputs?: Record<string, unknown>): Promise<{ ok: true } | { ok: false; sentence: string }> => {
    const answer = await carryOnRun(result, inputs);
    if (!answer.ok) return { ok: false, sentence: `It could not be carried on. ${answer.sentence}` };
    props.onCarriedOn(answer.runId);
    return { ok: true };
  };
  const press = async () => {
    setBusy(true);
    setProblem("");
    const answer = await go();
    setBusy(false);
    if (!answer.ok) setProblem(answer.sentence);
  };
  return (
    <section className="waiting-run" aria-label={`${result.name} waits for you`}>
      <p>{result.waitingFor ?? "FluxIQ restarted and never keeps secret inputs, such as passwords. Give them again to carry this on."}</p>
      {needed ? <SecretInputsView needed={needed} words={words} send={go} /> : <button type="button" className="button" disabled={busy} onClick={() => void press()}>{words}</button>}
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  );
}
