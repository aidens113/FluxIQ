"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { PersonNeededModal, usePersonAsk } from "../fluxnode-runs";
import { AUTOMATION_LLM_PROGRESS_LABELS, type BlankFlowAuthoringReadiness } from "./blank-flow-authoring-model";
import { existingFlowImprovementRequest, IMPROVEMENT_INSTRUCTION_MAX_LENGTH } from "./existing-flow-improvement";
import type { FlowImprovementCommands } from "./improvement-host";

type Phase = "idle" | "preparing" | "improving";

/**
 * Improving an automation that already has steps, in the person's own words.
 *
 * FluxIQ saves what they said as one more instruction on the Flow, then runs the
 * Flow's FluxNode: it replays what it has learned, takes the new instruction in,
 * and saves what it learns for the next run.
 */
export function ImproveFlowPanel(props: {
  projectId: string | null;
  flow: any;
  readiness: BlankFlowAuthoringReadiness;
  commands: FlowImprovementCommands;
}) {
  const request = useMemo(() => existingFlowImprovementRequest(props.projectId, props.flow, props.readiness), [props.flow, props.projectId, props.readiness]);
  const [text, setText] = useState("");
  const [start, setStart] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [answerLine, setAnswerLine] = useState("");
  const [error, setError] = useState("");
  const person = usePersonAsk();
  const saved = useRef<{ instructionId: string; text: string } | null>(null);
  const flowKey = `${props.projectId ?? ""}/${props.flow?.flowId ?? ""}`;
  const scopeRef = useRef(flowKey);
  const generationRef = useRef(0);
  if (scopeRef.current !== flowKey) { scopeRef.current = flowKey; generationRef.current += 1; }
  useEffect(() => () => { generationRef.current += 1; }, []);

  useEffect(() => {
    setText("");
    setStart("");
    setPhase("idle");
    setAnswerLine("");
    setError("");
    saved.current = null;
  }, [flowKey]);

  if (!request.ok) return null;
  const busy = phase === "preparing" || phase === "improving";
  const wording = text.trim();

  const improve = async () => {
    if (!wording) return;
    const { projectId, flowId } = request.payload;
    const generation = ++generationRef.current;
    const current = () => generationRef.current === generation;
    setError("");
    setAnswerLine("");
    setPhase("preparing");
    try {
      // Saved once per wording. A reworded request updates the instruction it
      // replaces, so the Flow is never left asked for two versions of it.
      if (saved.current?.text !== wording) {
        const stored = await props.commands.saveImprovementInstruction({ projectId, flowId, instruction: wording, ...(saved.current ? { instructionId: saved.current.instructionId } : {}) });
        if (!current()) return;
        const instructionId = stored?.payload?.instruction?.instructionId;
        if (!stored?.ok || typeof instructionId !== "string" || stored.payload.instruction.status !== "active") {
          setPhase("idle");
          setError(stored?.error ? `What you asked for could not be saved: ${stored.error}` : "What you asked for could not be saved.");
          return;
        }
        saved.current = { instructionId, text: wording };
      }
      setPhase("improving");
      const answer = await props.commands.improveByRun({ projectId, flowId, ...(start.trim() ? { start: start.trim() } : {}), askPerson: person.ask });
      if (!current()) return;
      setPhase("idle");
      if (!answer.ok) { setError(answer.error); return; }
      setAnswerLine(answer.flowId === flowId ? answer.line : `${answer.line} It is saved as the Flow ${answer.flowId}.`);
    } catch (failure) {
      if (!current()) return;
      setPhase("idle");
      const reported = failure instanceof Error && failure.message ? failure.message : String(failure);
      setError(`Something went wrong while improving this automation: ${reported}`);
    }
  };

  return <section aria-label="Improve this automation" className="automation-runtime-run-panel automation-flow-authoring-panel">
    <header><div><strong>Improve this automation</strong><span className="automation-flow-authoring-description">Say what it should do differently, in your own words. FluxIQ runs it with the new instruction, works out the change, and keeps what it learns for the next run.</span></div></header>
    <label className="automation-flow-exploration-task"><span>What should change</span><textarea aria-describedby="improvement-help" aria-label="What should change" disabled={busy} maxLength={IMPROVEMENT_INSTRUCTION_MAX_LENGTH} onChange={(event) => { setText(event.target.value); setError(""); }} placeholder="For example: Sometimes a What's new window covers the page. When it is showing, close it first; when it is not, carry on as before." rows={4} value={text} /><small id="improvement-help">{text.length}/{IMPROVEMENT_INSTRUCTION_MAX_LENGTH} characters. This is kept with the automation as one more thing it has been asked to do.</small></label>
    <label className="automation-flow-exploration-task"><span>Start address</span><input aria-label="Start address" disabled={busy} onChange={(event) => { setStart(event.target.value); setError(""); }} placeholder="https://www.example.com/ (only needed if it asks)" type="url" value={start} /></label>
    <div className="automation-runtime-run-command"><div><small>Run with the new instruction, starting from what it already knows.</small></div><button className="button button-primary" disabled={busy || !wording} onClick={() => void improve()} type="button">{phase === "preparing" ? "Getting ready..." : phase === "improving" ? `${AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget}...` : "Improve automation"}</button></div>
    {phase === "improving" ? <div className="automation-flow-exploration-progress"><progress aria-label={AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget} /> <span aria-atomic="true" aria-live="polite" role="status"><strong>{AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget}.</strong> Keep the browser and the website's tab connected.</span></div> : null}
    {answerLine ? <p className="automation-runtime-message" role="status">{answerLine}</p> : null}
    {error ? <p className="automation-runtime-message" role="alert">{error}</p> : null}
    <PersonNeededModal ask={person} busy={false} />
  </section>;
}
