// One offline trial of a candidate against one exploration's recording, by page position
// and acts done (Answer First, the Simulation): the candidate trial runner, unchanged, with
// its environment that recording, and the state engine in the matcher's place. Everything
// else is the offline trial's own session (`../matcher-session.ts`): the phase, a live
// source, the trace environment on a virtual clock, the session view, the replay scope, and
// the detach however the run ended. The old matcher is untouched and stays for what uses it.
//
// The answer is pure: no judge decides it. The caller's `ports.judge` is asked, as the
// runner asks it, and the result does not read its verdict; hand it one that calls no model
// (`AutomationStudioOfflineCandidateTrialInput["ports"]`). Wired into no live path.
//
// **A recording holds each secret input as a binding to it**, never its value
// (`runtime/recording/gateway-trace/secret-inputs/`). The trial reads a memory-only copy in which
// each binding holds the value the run it runs in gives that input, so the Flow's sends are held to
// what that run would send, whatever the recording's own run typed. The stored trace is only read.

import type { ClientGatewayTraceStateDomain, ClientGatewayTraceStateEngineReport, ClientGatewayTraceStateRecordedCall, ClientGatewayTraceStateReceipt } from "../../../../../client-gateway/index.ts";
import { ClientGatewayTraceStateEngine, type ClientGatewayTraceMatcherSessionView } from "../../../../../client-gateway/index.ts";
import type { JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioFlowArtifact, AutomationStudioTrialEvidenceResult } from "../../../../../flows/authoring/model/index.ts";
import { automationStudioGatewayTraceSecretInputsBound, AutomationStudioGatewayTraceRecordingInputs } from "../../../../../runtime/recording/gateway-trace/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioTrialExecutedSteps, runAutomationStudioCandidateTrial, type AutomationStudioCandidateTrialOutcome } from "../../candidate-trial/index.ts";
import type { AutomationStudioGraphExecutionTrace } from "../../../executor/index.ts";
import { runAutomationStudioDetachedCandidate } from "../../../../../runtime/flow-authoring/bootstrap/verification/index.ts";
import type { AutomationStudioOfflineCandidateTrialInput, AutomationStudioOfflineTrialNormalization, AutomationStudioOfflineTrialRefusal } from "../contracts.ts";
import { automationStudioOfflineTrialTraceSession } from "../matcher-session.ts";
import { automationStudioStateTrialEvidenceResult, type AutomationStudioStateTrialReference } from "./evidence-result.ts";
import { automationStudioStateTrialStepGaps, type AutomationStudioOfflineStateTrialStepGap } from "./step-gaps.ts";

/** The goal contract a candidate with no original instructions digest is bound to, as the trial runner binds it (`../../candidate-trial/run.ts`). */
const UNBOUND_GOAL = "candidate.requirements.unbound";

export type AutomationStudioOfflineStateTrialInput = Omit<AutomationStudioOfflineCandidateTrialInput, "reevaluator"> & {
  /** The domain's half of the rule. */
  domain: ClientGatewayTraceStateDomain;
  /** Whether the recording's own result had a live yes. Without one the result is `inconclusive`: fitting it shows nothing. */
  reference: AutomationStudioStateTrialReference;
  /** Whether the recording ends at the trace's first trial, as a saved build's exploration needs. */
  upToFirstChild?: boolean | undefined;
  /** Receipts for recorded acts, by a call's ordinal among the calls the recording holds. */
  receipts?: ((calls: readonly ClientGatewayTraceStateRecordedCall[]) => ReadonlyMap<number, ClientGatewayTraceStateReceipt>) | undefined;
  /** Whether the task asked for rows: one that asked for none has no result read in the recording to end on. Absent, it did. */
  asksRows?: boolean | undefined;
  /** Non-secret Flow inputs recorded for the trace; used instead of reading them from the manifest when given. */
  inputs?: Readonly<Record<string, unknown>> | undefined;
  /** Non-secret Flow inputs of the calling run, used only when the recording carries none. */
  fallbackInputs?: Readonly<Record<string, unknown>> | undefined;
  /** Plan symbolic keys of optional interruption steps (no instructed acts) whose absent target may be skipped without recording a gap. */
  excuseAbsentOptionalKeys?: ReadonlySet<string> | undefined;
};

export type AutomationStudioOfflineStateTrialRan = {
  status: "ran";
  /** Every gap of the run, in order, each with its step. */
  stepGaps: AutomationStudioOfflineStateTrialStepGap[];
  trial: AutomationStudioCandidateTrialOutcome;
  evidence: AutomationStudioTrialEvidenceResult;
  engine: ClientGatewayTraceStateEngineReport;
  sessionView: ClientGatewayTraceMatcherSessionView["source"];
  normalizations: AutomationStudioOfflineTrialNormalization[];
};

export type AutomationStudioOfflineStateTrialOutcome = AutomationStudioOfflineTrialRefusal | AutomationStudioOfflineStateTrialRan;

export async function runAutomationStudioOfflineStateTrial(given: AutomationStudioOfflineStateTrialInput): Promise<AutomationStudioOfflineStateTrialOutcome> {
  given.request.signal.throwIfAborted();
  // The recording with this run's secret values in its bindings (header): what every reader of it below reads.
  const boundSource = { ...given.source, ...(await automationStudioGatewayTraceSecretInputsBound(given.source, automationStudioRunSecrets())) };
  const input: AutomationStudioOfflineStateTrialInput = { ...given, source: boundSource };
  const { request, ports, source, gateway, domain } = input;
  const recordedInputs = input.inputs !== undefined
    ? AutomationStudioGatewayTraceRecordingInputs.withoutRunSecrets(input.inputs)
    : AutomationStudioGatewayTraceRecordingInputs.withoutRunSecrets(
      AutomationStudioGatewayTraceRecordingInputs.fromManifest(await boundSource.store.readManifest(boundSource.traceId))
    );
  const resolvedInputs = recordedInputs ?? AutomationStudioGatewayTraceRecordingInputs.withoutRunSecrets(input.fallbackInputs);
  const trialPorts = resolvedInputs === undefined ? ports : withRecordingInputs(ports, resolvedInputs);
  let executed: AutomationStudioGraphExecutionTrace | undefined;
  let executedGraph: AutomationStudioFlowArtifact | undefined;
  const execute: typeof runAutomationStudioDetachedCandidate = async (run) => {
    const result = await (ports.execute ?? runAutomationStudioDetachedCandidate)(run);
    executed = result.trace;
    executedGraph = result.graph;
    return result;
  };
  const session = await automationStudioOfflineTrialTraceSession(input, (clock, contractVersions) => ClientGatewayTraceStateEngine.load({
    store: source.store,
    traceId: source.traceId,
    gateway,
    clock,
    contractVersions,
    domain,
    ...(source.sessionRef === undefined ? {} : { sessionRef: source.sessionRef }),
    ...(input.upToFirstChild === undefined ? {} : { upToFirstChild: input.upToFirstChild }),
    ...(input.receipts === undefined ? {} : { receipts: input.receipts }),
    ...(input.asksRows === undefined ? {} : { asksRows: input.asksRows })
  }), (environment) => runAutomationStudioCandidateTrial(request, { ...trialPorts, execute, environment, now: environment.now }));
  if (session.status === "refused") return session;
  const { trial, report: engine, sessionView, normalizations, sourceEpisodeId } = session;
  const declared = domain.normalisations.map((normalisation) => ({ field: normalisation.id, reason: normalisation.why }));
  const executedSteps = automationStudioTrialExecutedSteps(executed?.attempts ?? []);
  const rawStepGaps = automationStudioStateTrialStepGaps({ steps: executedSteps, commands: engine.commandActions, gaps: engine.gaps });
  const excusedStepNumbers = excusedOptionalSteps(executedSteps, executedGraph, input.excuseAbsentOptionalKeys);
  const keepIndices = rawStepGaps.flatMap((gap, index) => (gap.reason === "missing_transition" && gap.step !== null && excusedStepNumbers.has(gap.step) ? [] : [index]));
  const stepGaps = keepIndices.map((index) => rawStepGaps[index]!);
  const filteredEngine = keepIndices.length === engine.gaps.length
    ? engine
    : { ...engine, gaps: keepIndices.flatMap((index) => (engine.gaps[index] ? [engine.gaps[index]!] : [])) };
  const evidence = automationStudioStateTrialEvidenceResult({
    trial,
    engine: filteredEngine,
    sourceEpisodeId,
    reference: input.reference,
    goalContractVersion: input.goalContractVersion ?? request.candidate.originalInstructionsDigest ?? UNBOUND_GOAL
  });
  return { status: "ran", trial, evidence, engine: filteredEngine, stepGaps, sessionView, normalizations: [...normalizations, ...declared] };
}

function excusedOptionalSteps(
  executedSteps: ReturnType<typeof automationStudioTrialExecutedSteps>,
  graph: AutomationStudioFlowArtifact | undefined,
  keys: ReadonlySet<string> | undefined
): Set<number> {
  const out = new Set<number>();
  if (!keys?.size || !graph) return out;
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const [index, entry] of executedSteps.entries()) {
    if (entry.attempt.skipped?.reason !== "target_absent") continue;
    const key = nodesById.get(entry.attempt.nodeId)?.metadata?.bootstrapSymbolicKey;
    if (typeof key === "string" && keys.has(key)) out.add(index + 1);
  }
  return out;
}

function withRecordingInputs(
  ports: AutomationStudioOfflineStateTrialInput["ports"],
  recorded: Readonly<Record<string, JsonValue>>
): AutomationStudioOfflineStateTrialInput["ports"] {
  return {
    ...ports,
    graphOptions: (graphInput) => {
      const base = ports.graphOptions(graphInput);
      const existing = AutomationStudioGatewayTraceRecordingInputs.withoutRunSecrets(base.inputs);
      const inputs = existing === undefined ? { ...recorded } : { ...recorded, ...existing };
      return { ...base, inputs };
    }
  };
}
