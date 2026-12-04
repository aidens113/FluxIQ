"use client";

import { DataTable, StatusBadge, SummaryStrip } from "../../programs/shared-ui";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CircleCheck } from "lucide-react";
import { RunHistory } from "./RunHistory";
import { RunControlBar } from "./RunControlBar";
import { useRunControl } from "./useRunControl";
import { commitRuntimeRunChanged } from "./run-commands";
import { flowRunSummary, PersonNeededModal, RUN_STARTING_STATE, runLiveStateAfter, usePersonAsk, WaitingRunCard, WaitingRuns, type PanelRunResult, type RunLiveState } from "../fluxnode-runs";
import { sortRuntimeRunsForDebugView } from "./run-detail-model";
import {
  buildAutomationRuntimeRunPayload,
  createRuntimeReadinessRequestGate,
  parseRuntimeRunInputDocument,
  runtimeFlowInputPorts,
  runtimeFlowReadinessIssues,
  runtimeRunInputValues,
  runtimeTypedInputError,
  runtimeTypedInputErrors,
  updateRuntimeRunInputText,
  type AutomationRuntimeUiRunMode,
  type RuntimeReadinessIssue
} from "./run-input-model";
import { useRuntimeExecutionCommands, type RuntimeExecutionCommands } from "./runtime-host";
import { subscribeToAutomationStudioMutations } from "../stores/mutation-transaction-store";
import { registerAutomationStudioRuntimeActions, updateAutomationStudioRuntimeActions } from "../workspace/studio-action-registry";
import { AUTOMATION_LLM_PROGRESS_LABELS } from "../authoring/blank-flow-authoring-model";
export type FlowRunViewProps = {
  projectId: string | null;
  /**
   * Whether this run panel is the visible one. Supplied by the canonical view
   * host, which owns the activity a mounted-but-hidden pane still has, so the
   * workspace header can resolve its Play and Stop to the panel in front of the
   * person rather than to the most recently registered one.
   */
  activeRef?: { current: boolean };
  flow?: any;
  pipelineArtifacts: any;
  timelines: any[];
  models: any[];
  policies: any[];
  runtimeSessions: any[];
  onOpenAdaptation?(flowId: string | undefined, adaptationId: string): void;
  onOpenReadinessTarget?(target: RuntimeReadinessIssue["target"]): void;
};
/** What each run mode asks of the Flow's FluxNode: exploring starts fresh; no LLM intervention replays only what was saved. */
function runChoiceOf(mode: AutomationRuntimeUiRunMode): { mode: "auto" | "explore"; budgetUsd?: number } {
  if (mode === "explore_and_adapt") return { mode: "explore" };
  if (mode === "no_llm_intervention") return { mode: "auto", budgetUsd: 0 };
  return { mode: "auto" };
}

export function FlowRunView(props: FlowRunViewProps) {
  const commands = useRuntimeExecutionCommands();
  return <FlowRunViewContent {...props} commands={commands} />;
}

export function FlowRunViewContent(props: FlowRunViewProps & { commands: RuntimeExecutionCommands }) {
  const orderedSessions = useMemo(() => sortRuntimeRunsForDebugView(props.runtimeSessions), [props.runtimeSessions]);
  const [inputText, setInputText] = useState("{}");
  const [runningMode, setRunningMode] = useState<string | null>(null);
  const [runError, setRunError] = useState("");
  const [lastRun, setLastRun] = useState<any | null>(null);
  const [lastResult, setLastResult] = useState<PanelRunResult | null>(null);
  const [localRunIds, setLocalRunIds] = useState<string[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRunStartedAt, setActiveRunStartedAt] = useState<number | null>(null);
  const [liveRunId, setLiveRunId] = useState<string | null>(null);
  const [lastMode, setLastMode] = useState<AutomationRuntimeUiRunMode>("fully_adaptive");
  const [liveState, setLiveState] = useState<RunLiveState>(RUN_STARTING_STATE);
  const person = usePersonAsk();
  const runGenerationRef = useRef(0);
  const [readiness, setReadiness] = useState<{ loading: boolean; instructions: any[]; router: any | null; subflowTotal: number; error: string; instructionReadiness?: { ready: boolean; instructionIds: string[] } }>({ loading: false, instructions: [], router: null, subflowTotal: 0, error: "" });
  const readinessRequestGateRef = useRef<ReturnType<typeof createRuntimeReadinessRequestGate> | null>(null);
  const studioRuntimeActionId = React.useId();
  if (!readinessRequestGateRef.current) readinessRequestGateRef.current = createRuntimeReadinessRequestGate();
  const runtimeRunCount = useMemo(() => {
    const persistedIds = new Set(props.runtimeSessions.map((session) => session?.runId).filter((runId): runId is string => typeof runId === "string"));
    return props.runtimeSessions.length + localRunIds.filter((runId) => !persistedIds.has(runId)).length;
  }, [localRunIds, props.runtimeSessions]);
  const rememberLocalRun = (runId: string) => setLocalRunIds((current) => current.includes(runId) ? current : [...current, runId]);
  const loadReadiness = useCallback(async () => {
    if (!props.projectId || !props.flow?.flowId) {
      readinessRequestGateRef.current!.invalidate();
      setReadiness({ loading: false, instructions: [], router: null, subflowTotal: 0, error: "" });
      return;
    }
    const requestId = readinessRequestGateRef.current!.begin();
    setReadiness((current) => ({ ...current, loading: true, error: "" }));
    const result = await props.commands.loadReadiness({ projectId: props.projectId, flowId: props.flow.flowId });
    if (!readinessRequestGateRef.current!.isCurrent(requestId)) return;
    setReadiness({ loading: false, ...result });
  }, [props.commands, props.flow?.flowId, props.projectId]);
  useEffect(() => {
    const defaults = Object.fromEntries(runtimeFlowInputPorts(props.flow).filter((port) => port.defaultValue !== undefined).map((port) => [port.id, port.defaultValue]));
    setInputText(JSON.stringify(defaults));
    setLocalRunIds([]);
    runGenerationRef.current += 1;
  }, [props.flow?.flowId, props.projectId]);
  useEffect(() => {
    void loadReadiness();
    if (!props.projectId || !props.flow?.flowId) return;
    return subscribeToAutomationStudioMutations(() => void loadReadiness(), {
      kinds: ["instruction.changed", "router.changed", "subflow.changed", "flow-settings.changed"],
      projectId: props.projectId,
      flowId: props.flow.flowId
    });
  }, [loadReadiness, props.flow?.flowId, props.projectId]);
  /**
   * Running a Flow starts its FluxNode and follows the run to its end. A run that needs the person asks them in a
   * window and goes on with their answer; a run that cannot go on without them ends waiting for them.
   */
  const runFlow = async (mode: AutomationRuntimeUiRunMode) => {
    const generation = ++runGenerationRef.current;
    setRunningMode(mode);
    setRunError("");
    const inputErrors = runtimeTypedInputErrors(props.flow, runtimeRunInputValues(inputText));
    if (inputErrors.length) { setRunError(inputErrors[0] ?? "Run inputs are invalid."); setRunningMode(null); return; }
    const payload = buildAutomationRuntimeRunPayload({ projectId: props.projectId, flowId: props.flow?.flowId, inputText });
    if (!payload.ok) { setRunError(payload.error); setRunningMode(null); return; }
    setLastMode(mode);
    const started = await props.commands.startRun({ projectId: payload.payload.projectId, flowId: payload.payload.flowId, inputs: payload.payload.inputs, ...runChoiceOf(mode) });
    if (!started.ok) { setRunningMode(null); setRunError(started.error); return; }
    await followStarted(started.run.runId, generation);
  };
  /** Follows a run just started, or one that carries an earlier run on, to its end. */
  const followStarted = async (runId: string, generation: number) => {
    setLastResult(null);
    rememberLocalRun(runId);
    commitRuntimeRunChanged({ projectId: props.projectId, flowId: props.flow?.flowId, runId });
    setActiveRunId(runId);
    setActiveRunStartedAt(Date.now());
    setLiveRunId(runId);
    setLiveState(RUN_STARTING_STATE);
    const ended = await props.commands.followRun(runId, {
      onEvent: (event) => { if (runGenerationRef.current === generation) setLiveState((current) => runLiveStateAfter(current, event)); },
      askPerson: person.ask
    });
    setRunningMode(null);
    setActiveRunId(null);
    setActiveRunStartedAt(null);
    commitRuntimeRunChanged({ projectId: props.projectId, flowId: props.flow?.flowId, runId });
    if (!ended.ok) { setRunError(ended.error); return; }
    setLastRun(flowRunSummary(ended.result));
    setLastResult(ended.result);
  };
  const carriedOn = (runId: string) => {
    setRunError("");
    setRunningMode(lastMode);
    void followStarted(runId, ++runGenerationRef.current);
  };
  const requestRun = (mode: AutomationRuntimeUiRunMode) => { void runFlow(mode); };
  const stopRun = async () => {
    if (!props.projectId || !activeRunId) return;
    const result = await props.commands.stop(activeRunId);
    if (!result.ok) setRunError(result.error);
    else commitRuntimeRunChanged({ projectId: props.projectId, flowId: props.flow?.flowId, runId: activeRunId });
  };
  // The run a person can take over: the one this panel started and is following.
  const runControl = useRunControl({ runId: activeRunId, live: liveState, commands: props.commands });
  const studioRuntimeActions = {
    // The header's Play and Stop drive the run panel a person is looking at, not
    // whichever one mounted last. The object-scoped view ids make a Run and test
    // tab per Flow routine, so without this the header answered an invisible
    // panel. `FlowGraphCanvas` resolves graph actions the same way.
    active: () => props.activeRef?.current ?? true,
    canPlay: Boolean(props.projectId && props.flow?.flowId && !runningMode && !activeRunId),
    canPause: runControl.canTakeOver,
    canStop: Boolean(props.projectId && activeRunId),
    play: () => { requestRun(lastMode); },
    pause: () => { void runControl.takeOver(); },
    stop: () => { void stopRun(); }
  };
  useEffect(() => registerAutomationStudioRuntimeActions(studioRuntimeActionId, studioRuntimeActions), [studioRuntimeActionId]);
  useEffect(() => updateAutomationStudioRuntimeActions(studioRuntimeActionId, studioRuntimeActions));
  return (
    <section className="automation-runtime-stage">
      <header className="automation-runtime-stage-header">
        <div>
          <span>Run and test</span>
          <strong>{props.flow?.name ?? props.flow?.flowId ?? "Select a Flow"}</strong>
          <p>Start a controlled run, then inspect its actions, decisions, and state changes.</p>
        </div>
        <span>{runtimeRunCount} {runtimeRunCount === 1 ? "run" : "runs"}</span>
      </header>
      <RuntimeRunControlPanel
        disabled={!props.projectId || !props.flow?.flowId || Boolean(runningMode)}
        readiness={readiness}
        flow={props.flow}
        inputText={inputText}
        runningMode={runningMode}
        onInputText={setInputText}
        onRun={requestRun}
        activeRunId={activeRunId}
        activeRunStartedAt={activeRunStartedAt}
        canRetry={Boolean(lastRun || runError)}
        onStop={() => void stopRun()}
        onRetry={() => requestRun(lastMode)}
        onRetryReadiness={() => void loadReadiness()}
        onOpenLiveLog={() => activeRunId && setLiveRunId(activeRunId)}
        {...(props.onOpenReadinessTarget ? { onOpenTarget: props.onOpenReadinessTarget } : {})}
      />
      {activeRunId ? <RunControlBar control={runControl} {...(props.onOpenReadinessTarget ? { onOpenInstructions: () => props.onOpenReadinessTarget?.("instructions") } : {})} /> : null}
      {runError ? <div role="alert"><p className="automation-runtime-message">{runError}</p>{props.onOpenReadinessTarget ? <button className="button" onClick={() => props.onOpenReadinessTarget?.("instructions")} type="button">Open task Instructions</button> : null}</div> : null}
      {lastRun ? <RuntimePostRunSummary result={lastRun} {...(props.onOpenAdaptation ? { onOpenAdaptation: props.onOpenAdaptation } : {})} /> : null}
      {lastResult ? <WaitingRunCard key={lastResult.runId} result={lastResult} onCarriedOn={carriedOn} /> : null}
      {props.flow?.flowId && !activeRunId ? <WaitingRuns flowId={props.flow.flowId} except={lastResult?.runId} onCarriedOn={carriedOn} /> : null}
      <PersonNeededModal ask={person} />
      <RuntimeHistoryAndReplays
        flowId={props.flow?.flowId}
        focusRunId={liveRunId ?? lastRun?.runtimeSession?.runId}
        projectId={props.projectId}
        replays={props.pipelineArtifacts?.replayResults ?? []}
        sessions={orderedSessions}
      />
    </section>
  );
}

function runtimeModeDescription(mode: AutomationRuntimeUiRunMode): string {
  if (mode === "diagnosis_only") return "Ask the assistant once to explain what went wrong. It changes nothing, retries nothing, and publishes nothing.";
  if (mode === "diagnose_and_adapt") return "Work out what went wrong and write one suggested fix, held for you to approve. Nothing is applied on its own.";
  if (mode === "explore_and_adapt") return "If a step fails, look at the live page to find a fix and hold it for you to approve. Anything with a lasting effect asks you first.";
  if (mode === "manual_approval") return "Let the assistant help, but hold every change it suggests for you to approve.";
  if (mode === "no_llm_intervention") return "Run only the saved steps. No assistance, and no changes suggested.";
  return "Run it, and let it fix itself when the page changes. Safe, checked fixes are applied for you.";
}

export function RuntimeRunControlPanel(props: {
  disabled: boolean;
  flow: any;
  inputText: string;
  runningMode: string | null;
  readiness: { loading: boolean; instructions: any[]; router: any | null; subflowTotal: number; error: string; instructionReadiness?: { ready: boolean; instructionIds: string[] } };
  activeRunId: string | null;
  activeRunStartedAt: number | null;
  canRetry: boolean;
  onStop(): void;
  onRetry(): void;
  onRetryReadiness(): void;
  onOpenLiveLog(): void;
  onOpenTarget?(target: RuntimeReadinessIssue["target"]): void;
  onInputText(value: string): void;
  onRun(mode: AutomationRuntimeUiRunMode): void;
}) {
  const [selectedMode, setSelectedMode] = useState<AutomationRuntimeUiRunMode>("fully_adaptive");
  const runModes: Array<{ mode: AutomationRuntimeUiRunMode; label: string }> = [
    { mode: "fully_adaptive", label: "Fully adaptive" },
    { mode: "manual_approval", label: "Manual approval" },
    { mode: "no_llm_intervention", label: "No LLM intervention" },
    { mode: "diagnosis_only", label: "LLM diagnosis" },
    { mode: "diagnose_and_adapt", label: "Diagnose and propose adaptation" },
    { mode: "explore_and_adapt", label: "Explore and adapt" }
  ];
  const warnings = [
    props.flow?.metadata?.trainingMode === "continuous_adaptive" ? "Continuous adaptive mode can create runtime adaptations." : "",
    props.flow?.metadata?.adaptationPolicySettings?.preset === "autonomous" ? "Autonomous policy can promote eligible validated adaptations." : ""
  ].filter(Boolean);
  const declaredInputs = runtimeFlowInputPorts(props.flow);
  const inputValues = runtimeRunInputValues(props.inputText);
  const inputErrors = runtimeTypedInputErrors(props.flow, inputValues);
  const inputDocument = parseRuntimeRunInputDocument(props.inputText);
  const readinessIssues = runtimeFlowReadinessIssues(props.flow, props.readiness, selectedMode);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => { if (!props.activeRunStartedAt) { setElapsedSeconds(0); return; } const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - props.activeRunStartedAt!) / 1000))); update(); const timer = window.setInterval(update, 1000); return () => window.clearInterval(timer); }, [props.activeRunStartedAt]);
  return (
    <section className="automation-runtime-run-panel">
      <header>
        <div>
          <strong>New run</strong>
          <span>Try this automation and watch what it does.</span>
        </div>
        {!props.readiness.loading && !props.readiness.error && !readinessIssues.length ? <span className="automation-runtime-ready"><CircleCheck size={15} aria-hidden />Ready</span> : null}
      </header>
      {warnings.length ? <div className="automation-runtime-message">{warnings.join(" ")}</div> : null}
      <div className="automation-runtime-run-command">
        <div className="automation-runtime-mode-summary">
          <strong>{runModes.find((mode) => mode.mode === selectedMode)?.label ?? ""}</strong>
          <span>{runtimeModeDescription(selectedMode)}</span>
        </div>
        <div className="automation-runtime-run-actions">
          <button className="button button-primary" disabled={props.disabled || props.readiness.loading || Boolean(props.readiness.error) || readinessIssues.length > 0 || inputErrors.length > 0 || !inputDocument.ok} onClick={() => props.onRun(selectedMode)} type="button">
            {props.runningMode === "diagnose_and_adapt" ? `${AUTOMATION_LLM_PROGRESS_LABELS.generatingProposal}...` : props.runningMode === "explore_and_adapt" ? `${AUTOMATION_LLM_PROGRESS_LABELS.inspectingLiveTarget}...` : props.runningMode ? "Running..." : "Run"}
          </button>
        </div>
      </div>
      <details className="automation-runtime-advanced-mode">
        <summary>Advanced</summary>
        <fieldset className="automation-runtime-mode-control">
          <legend>Change how it runs</legend>
          <div>{runModes.map((mode) => <button aria-pressed={selectedMode === mode.mode} className={selectedMode === mode.mode ? "selected" : ""} disabled={Boolean(props.runningMode)} key={mode.mode} onClick={() => setSelectedMode(mode.mode)} type="button">{mode.label}</button>)}</div>
          <small>{runtimeModeDescription(selectedMode)}</small>
        </fieldset>
      </details>
      {props.readiness.loading ? <div className="automation-runtime-readiness-check"><span aria-hidden className="automation-inline-spinner" /><span>Checking whether this is ready to run...</span></div> : props.readiness.error ? <div className="automation-runtime-readiness" role="alert"><AlertTriangle size={17} aria-hidden /><div><strong>We could not check this automation</strong><span>{props.readiness.error}</span></div><div><button className="button" onClick={props.onRetryReadiness} type="button">Retry</button></div></div> : readinessIssues.length ? <div className="automation-runtime-readiness" role="status"><AlertTriangle size={17} aria-hidden /><div><strong>Not ready yet</strong>{readinessIssues.map((issue) => <span key={issue.label}>{issue.label}</span>)}</div><div>{readinessIssues.map((issue) => <button className="button" key={issue.target} onClick={() => props.onOpenTarget?.(issue.target)} type="button">{issue.action}</button>)}</div></div> : null}
      {declaredInputs.length ? <div className="automation-runtime-input-fields">
        <header><strong>Values to use</strong><span>Fill these in before the run starts</span></header>
        <div>
          {declaredInputs.map((port) => {
            const value = inputValues[port.id];
            const kind = port.valueType?.kind ?? "json";
            const error = runtimeTypedInputError(port, value);
            return <label key={port.id}><span>{port.name}{port.required ? " (required)" : ""}</span>{kind === "boolean" ? <select aria-invalid={Boolean(error)} value={value === true ? "true" : value === false ? "false" : ""} onChange={(event) => props.onInputText(updateRuntimeRunInputText(props.inputText, port.id, event.target.value === "" ? undefined : event.target.value === "true"))}><option value="">Choose</option><option value="true">Yes</option><option value="false">No</option></select> : kind === "number" ? <input aria-invalid={Boolean(error)} type="number" value={typeof value === "number" ? value : ""} onChange={(event) => props.onInputText(updateRuntimeRunInputText(props.inputText, port.id, event.target.value === "" ? undefined : Number(event.target.value)))} /> : kind === "string" ? <input aria-invalid={Boolean(error)} value={typeof value === "string" ? value : ""} onChange={(event) => props.onInputText(updateRuntimeRunInputText(props.inputText, port.id, event.target.value))} /> : <textarea aria-invalid={Boolean(error)} rows={3} value={value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value, null, 2)} onChange={(event) => { let next: any = event.target.value; try { next = JSON.parse(event.target.value); } catch {} props.onInputText(updateRuntimeRunInputText(props.inputText, port.id, next)); }} />}{port.description ? <small>{port.description}</small> : null}{error ? <small className="automation-field-error">{error}</small> : null}</label>;
          })}
        </div>
      </div> : <div className="automation-runtime-input-preview">
        <strong>Nothing to fill in</strong>
        <span>This automation runs with the values already saved on it.</span>
      </div>}
      {props.activeRunId ? <div className="automation-runtime-live-control" role="status"><span className="automation-inline-spinner" aria-hidden /><div><strong>Run in progress</strong><span>{elapsedSeconds}s elapsed | {props.activeRunId}</span></div><button className="button" onClick={props.onOpenLiveLog} type="button">Open Live Log</button><button className="button danger" onClick={props.onStop} type="button">Stop</button></div> : props.canRetry ? <div className="automation-runtime-retry-control"><span>Run it again with the same values.</span><button className="button" disabled={props.disabled} onClick={props.onRetry} type="button">Retry Run</button></div> : null}
      <details className="automation-runtime-advanced-inputs">
        <summary>Raw values</summary>
        <label><span>Every value for this run, as JSON</span><textarea aria-invalid={!inputDocument.ok} rows={8} spellCheck={false} value={props.inputText} onChange={(event) => props.onInputText(event.target.value)} />{!inputDocument.ok ? <small className="automation-field-error" role="alert">{inputDocument.error}</small> : <small>This stays in step with the fields above.</small>}</label>
      </details>
    </section>
  );
}

function RuntimeHistoryAndReplays(props: { projectId: string | null; flowId?: string; focusRunId?: string | null; sessions: any[]; replays: any[] }) {
  const [section, setSection] = useState<"runs" | "replays">("runs");
  const replays = props.flowId
    ? props.replays.filter((replay) => !replay.flowId || replay.flowId === props.flowId)
    : props.replays;
  return <section className="automation-runtime-history">
    <header><div><strong>{section === "runs" ? "Previous Runs" : "Replay History"}</strong><span>{section === "runs" ? "Inspect previous executions" : "Compare recording replays"}</span></div><div aria-label="Runtime history type" className="automation-runs-view-control" role="tablist"><button aria-selected={section === "runs"} className={section === "runs" ? "active" : ""} onClick={() => setSection("runs")} role="tab" type="button">Runs</button><button aria-selected={section === "replays"} className={section === "replays" ? "active" : ""} onClick={() => setSection("replays")} role="tab" type="button">Replays</button></div></header>
    <div className="automation-runtime-history-body" role="tabpanel">{section === "runs" ? <RunHistory {...(props.flowId ? { flowId: props.flowId } : {})} {...(props.focusRunId ? { focusRunId: props.focusRunId } : {})} projectId={props.projectId} initialSessions={props.sessions} /> : <div className="automation-runs-replay-view"><DataTable label="Replay validation history" columns={["Replay", "Status", "Recording", "Flow", "Matched", "Warnings"]} rows={replays.map((replay: any) => [replay.replayId, <StatusBadge key={replay.replayId} value={replay.status ?? "unknown"} />, replay.recordingId, replay.policyId ?? replay.flowId ?? "-", `${replay.matchedActions ?? 0}/${replay.expectedActions ?? 0}`, replay.timingWarnings?.length ?? 0])} empty="No replay validations generated yet." /></div>}</div>
  </section>;
}

const PATH_LINES: Readonly<Record<string, string>> = Object.freeze({
  replayed: "This run replayed the steps it had already learned.",
  repaired: "This run repaired the steps it had learned where the page had changed, and kept the repair for next time.",
  explored: "This run explored the site and kept what it learned for next time."
});

/** The run's ending: how it ended, how it got there and what it cost. */
export function RuntimePostRunSummary(props: {
  result: any;
  onOpenAdaptation?(flowId: string | undefined, adaptationId: string): void;
}) {
  const session = props.result.runtimeSession ?? {};
  const adaptationIds = Array.isArray(props.result.createdAdaptationIds) ? props.result.createdAdaptationIds : [];
  const learning = PATH_LINES[props.result.path] ?? "How this run got its result is not available.";
  return (
    <section className="automation-runtime-log-section">
      <header><strong>Last Run</strong><span>{session.runId ?? "-"}</span></header>
      <p className="automation-runtime-message" role="status">{learning}</p>
      <SummaryStrip items={[
        ["Status", session.status ?? "-"],
        ["Path", props.result.path ?? "-"],
        ["Cost", typeof props.result.costUsd === "number" ? `$${props.result.costUsd.toFixed(2)}` : "-"],
        ["Adaptations", adaptationIds.length]
      ]} />
      <DataTable label="Run result summary" columns={["Field", "Value"]} rows={[
        ["Terminal reason", props.result.terminalReason ?? session.status ?? "-"],
        ["Run detail", props.result.runDetailLink?.runId ?? session.runId ?? "-"],
        ["Adaptations", adaptationIds.length ? adaptationIds.map((adaptationId: string) => <button aria-label={`Review ${adaptationId}`} className="automation-runtime-row-action" key={adaptationId} onClick={() => props.onOpenAdaptation?.(props.result.runSummary?.flowId ?? session.flowId, adaptationId)} type="button">Review {adaptationId}</button>) : "-"]
      ]} empty="No run result." />
    </section>
  );
}
