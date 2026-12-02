"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { PersonNeededModal, usePersonAsk } from "../fluxnode-runs";
import { AUTOMATION_LLM_PROGRESS_LABELS, blankFlowAuthoringRequest, blankFlowExplorationRequest, type BlankFlowAuthoringReadiness } from "./blank-flow-authoring-model";
import type { FlowAuthoringAnswer, FlowAuthoringRequest } from "./authoring-commands";

const WEBSITE_EXPLORATION_INSTRUCTION_MAX_LENGTH = 4_000;

// What ends a website exploration. Core picks how many calls it may make, so
// the panel never promises a call count; it names the bounds instead.
const EXPLORATION_BOUNDS_TEXT = "The model is asked as many times as the exploration needs. "
  + "It stops when it has what you asked for, when you stop it, or at the spending limit set for this automation, whichever comes first.";

export type BlankFlowAuthoringCommands = {
  /** Builds from the Flow's active instructions by running its FluxNode, and waits for the run to end. */
  buildByRun(payload: FlowAuthoringRequest): Promise<FlowAuthoringAnswer>;
  saveGenerationInstruction(payload: { projectId: string; flowId: string; instruction: string; instructionId?: string; linkedRecordingIds?: string[] }): Promise<any>;
  /** Explores the website anew for the person's own task, as a FluxNode run, and waits for the run to end. */
  exploreByRun(payload: FlowAuthoringRequest): Promise<FlowAuthoringAnswer>;
};

export function BlankFlowAuthoringPanel(props: {
  projectId: string | null;
  flow: any;
  readiness: BlankFlowAuthoringReadiness;
  commands: BlankFlowAuthoringCommands;
}) {
  const buildRequest = useMemo(() => blankFlowAuthoringRequest(props.projectId, props.flow, props.readiness), [props.flow, props.projectId, props.readiness]);
  const explorationRequest = useMemo(() => blankFlowExplorationRequest(props.projectId, props.flow, props.readiness), [props.flow, props.projectId, props.readiness]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answerLine, setAnswerLine] = useState("");
  const [instruction, setInstruction] = useState("");
  const [start, setStart] = useState("");
  const [explorationPhase, setExplorationPhase] = useState<"idle" | "authorizing" | "exploring">("idle");
  const [explorationElapsedSeconds, setExplorationElapsedSeconds] = useState(0);
  const person = usePersonAsk();
  const scopeKey = JSON.stringify([props.projectId, props.flow?.flowId]);
  const scopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
  if (scopeRef.current !== scopeKey) { scopeRef.current = scopeKey; generationRef.current += 1; }
  useEffect(() => () => { generationRef.current += 1; }, []);

  useEffect(() => {
    setError("");
    setAnswerLine("");
    setExplorationPhase("idle");
  }, [buildRequest, explorationRequest]);

  useEffect(() => {
    setInstruction("");
    setStart("");
    setAnswerLine("");
    setBusy(false);
  }, [props.projectId, props.flow?.flowId]);
  useEffect(() => {
    if (explorationPhase !== "exploring") { setExplorationElapsedSeconds(0); return; }
    const startedAt = Date.now();
    const updateElapsed = () => setExplorationElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)));
    updateElapsed();
    const interval = globalThis.setInterval(updateElapsed, 1_000);
    return () => globalThis.clearInterval(interval);
  }, [explorationPhase]);

  if (!explorationRequest.ok && !buildRequest.ok) return null;
  const generate = async (mode: "build" | "explore") => {
    const request = mode === "build" ? buildRequest : explorationRequest;
    const normalizedInstruction = instruction.trim();
    if (!request.ok || (mode === "explore" && !normalizedInstruction)) return;
    setBusy(true);
    const generation = ++generationRef.current;
    const current = () => generationRef.current === generation;
    setError("");
    setAnswerLine("");
    if (mode === "explore") setExplorationPhase("authorizing");
    try {
      if (mode === "explore") {
        const saved = await props.commands.saveGenerationInstruction({ projectId: request.payload.projectId, flowId: request.payload.flowId, instruction: normalizedInstruction });
        if (!current()) return;
        if (!saved.ok || saved.payload?.instruction?.status !== "active") { setExplorationPhase("idle"); setError("The website task could not be saved for exploration."); return; }
        setExplorationPhase("exploring");
      }
      const asked = { projectId: request.payload.projectId, flowId: request.payload.flowId, ...(start.trim() ? { start: start.trim() } : {}), askPerson: person.ask };
      const answer = mode === "explore"
        ? await props.commands.exploreByRun(asked)
        : await props.commands.buildByRun(asked);
      if (!current()) return;
      if (mode === "explore") setExplorationPhase("idle");
      if (!answer.ok) { setError(answer.error); return; }
      setAnswerLine(answer.flowId === request.payload.flowId ? answer.line : `${answer.line} It is saved as the Flow ${answer.flowId}.`);
    } catch {
      if (!current()) return;
      if (mode === "explore") setExplorationPhase("idle");
      setError("Something went wrong while building this. Try again.");
    } finally {
      if (current()) setBusy(false);
    }
  };

  return <section aria-label="Tell FluxIQ what to automate" className="automation-runtime-run-panel automation-flow-authoring-panel">
    <header><div><strong>Tell FluxIQ what to automate</strong><span className="automation-flow-authoring-description">{explorationRequest.ok ? "Write the job in your own words. FluxIQ opens the website, tries it out, and works out the steps. What it learns is saved for the next run." : "FluxIQ will work this automation out from the notes already written for it. What it learns is saved for the next run."}</span></div></header>
    <label className="automation-flow-exploration-task"><span>Start address</span><input aria-label="Start address" disabled={busy} onChange={(event) => { setStart(event.target.value); setError(""); }} placeholder="https://www.example.com/ (only needed the first time)" type="url" value={start} /></label>
    {explorationRequest.ok ? <><label className="automation-flow-exploration-task"><span>Website task</span><textarea aria-describedby="website-task-help" aria-label="Website task" disabled={busy} maxLength={WEBSITE_EXPLORATION_INSTRUCTION_MAX_LENGTH} onChange={(event) => { setInstruction(event.target.value); setError(""); setExplorationPhase("idle"); }} placeholder="For example: Find a product, add it to the cart, and capture the order total." rows={4} value={instruction} /><small id="website-task-help">{instruction.length}/{WEBSITE_EXPLORATION_INSTRUCTION_MAX_LENGTH} characters. What you write here is kept with the automation so you can see what was asked for.</small></label>
    <div className="automation-runtime-run-command"><div><small>Browser actions happen on the connected website while FluxIQ tries this out.</small><small>{EXPLORATION_BOUNDS_TEXT}</small></div><button className="button button-primary" disabled={busy || !instruction.trim()} onClick={() => void generate("explore")} type="button">{explorationPhase === "authorizing" ? "Preparing exploration..." : explorationPhase === "exploring" ? `${AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget}...` : "Explore and build"}</button></div></> : null}
    {explorationPhase === "authorizing" ? <div className="automation-flow-exploration-progress"><progress aria-label="Preparing website exploration" /> <span aria-atomic="true" aria-live="polite" role="status">Preparing the exploration.</span></div> : null}
    {explorationPhase === "exploring" ? <div className="automation-flow-exploration-progress"><progress aria-label={AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget} /> <span aria-atomic="true" aria-live="polite" role="status"><strong>{AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget}.</strong> Keep the browser and target tab connected.</span> <span aria-hidden="true">({explorationElapsedSeconds}s elapsed)</span></div> : null}
    {buildRequest.ok ? <div className="automation-runtime-run-command"><div><small>Or work it out from the notes already written for this automation, without opening a website.</small></div><button className="button" disabled={busy} onClick={() => void generate("build")} type="button">{busy && explorationPhase === "idle" ? `${AUTOMATION_LLM_PROGRESS_LABELS.generatingProposal}...` : "Build from active instructions"}</button></div> : null}
    {answerLine ? <p className="automation-runtime-message" role="status">{answerLine}</p> : null}
    {error ? <p className="automation-runtime-message" role="alert">{error}</p> : null}
    <PersonNeededModal ask={person} busy={false} />
  </section>;
}
