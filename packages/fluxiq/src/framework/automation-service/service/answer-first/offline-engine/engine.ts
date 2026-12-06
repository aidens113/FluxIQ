// The offline engine (t1114, I-7): one Flow run against every counted recording of it, through
// `runAutomationStudioOfflineStateTrial` unchanged, in a world of its own (`./world.ts`) and under
// an empty purse (`./zero-calls.ts`).
//
// Each recording gets its own run, its own trace and its own answer (`./recording-result.ts`).
// A recording the engine cannot run on (no trace to read, a trace the engine refuses, a fault while
// it ran) is `not_run` with what stopped it: whether that fails the attempt is the caller's to say
// (`./after-draft.ts`). Recordings are run one after another: each one's run is the whole Flow, and
// the world's gateway holds one recorded client at a time.
//
// **What it shows a person.** The simulated run's own steps would read in the chat as steps done for
// real, so they are run in an activity frame that emits nothing; the engine's start and end are said
// in their own rows instead (`./activity.ts`).

import type { ClientGatewayTraceStateDomain } from "../../../../../client-gateway/index.ts";
import { automationStudioActivityStorage } from "../../../../../runtime/activity/index.ts";
import type { AutomationStudioFlowBuildPlan, AutomationStudioFlowBootstrapIssueLocator } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import type { AutomationStudioFlowCandidate } from "../../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import { automationStudioFlowDraftStepAnsweredInterruption, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioFlowRecording } from "../../flow-recordings/index.ts";
import { runAutomationStudioOfflineStateTrial, type AutomationStudioOfflineTrialSource, type AutomationStudioStateTrialReference } from "../../offline-trial/index.ts";
import type { AutomationStudioAnswerFirstOfflineRange, AutomationStudioAnswerFirstOfflineRecordingResult, AutomationStudioAnswerFirstOfflineReport } from "./contracts.ts";
import { automationStudioAnswerFirstOfflineReportOf } from "./report-of.ts";
import { automationStudioAnswerFirstOfflineRecordingResult } from "./recording-result.ts";
import type { AutomationStudioAnswerFirstOfflineRunSeen, AutomationStudioAnswerFirstOfflineWorld } from "./world.ts";
import { automationStudioAnswerFirstOfflineZeroCalls } from "./zero-calls.ts";

/** One recording the engine runs on, with what its own result is worth and whether it is the attempt's own. */
export type AutomationStudioAnswerFirstOfflineCounted = {
  recording: AutomationStudioFlowRecording;
  reference: AutomationStudioStateTrialReference;
  current: boolean;
  /** It does not hold its attempt's whole way (`./counted.ts`): its attempt never reached its result, or it lacks something the attempt did. It cannot vouch for a Flow, so none is run on it. */
  part?: "unfinished" | "cut" | undefined;
};

export type AutomationStudioAnswerFirstOfflineEngineInput = {
  candidate: AutomationStudioFlowCandidate;
  candidateId: string;
  /** The assembly the candidate was made from, and the steps it was made from: what each node's step is. */
  assembly: { buildPlan: AutomationStudioFlowBuildPlan; locator: AutomationStudioFlowBootstrapIssueLocator | undefined };
  steps: readonly AutomationStudioFlowDraftStep[];
  recordings: readonly AutomationStudioAnswerFirstOfflineCounted[];
  /** The trace a recording's run reads, or why there is none. */
  sourceOf(recording: AutomationStudioFlowRecording): Promise<AutomationStudioOfflineTrialSource | { why: string }>;
  domain: ClientGatewayTraceStateDomain;
  /** A fresh world for one recording's run, given that recording's trace; closed when the run ends. */
  world(source: AutomationStudioOfflineTrialSource, recording: AutomationStudioFlowRecording): AutomationStudioAnswerFirstOfflineWorld;
  /** Non-secret Flow inputs of the calling run, used only when a recording carries none. */
  fallbackInputs?: Readonly<Record<string, unknown>> | undefined;
  signal: AbortSignal;
  range?: AutomationStudioAnswerFirstOfflineRange | undefined;
  /** Whether the task asks for rows. One that asks for none, only acts, is never held to a read its recording made on the way. Absent, it does. */
  asksRows?: boolean | undefined;
};

const PART = {
  unfinished: "This recording holds only part of the way: its run stopped before it had the result and was not carried on, so it cannot vouch for the whole Flow.",
  cut: "This recording holds only part of its run: some of what the run did was not recorded, so it cannot vouch for the whole Flow."
} as const;

export async function runAutomationStudioAnswerFirstOfflineEngine(input: AutomationStudioAnswerFirstOfflineEngineInput): Promise<AutomationStudioAnswerFirstOfflineReport> {
  const { value: recordings, providerCalls } = await automationStudioAnswerFirstOfflineZeroCalls(async () => {
    const results: AutomationStudioAnswerFirstOfflineRecordingResult[] = [];
    for (const counted of input.recordings) {
      input.signal.throwIfAborted();
      results.push(await oneRecording(input, counted));
    }
    return results;
  });
  return automationStudioAnswerFirstOfflineReportOf(recordings, providerCalls);
}

async function oneRecording(input: AutomationStudioAnswerFirstOfflineEngineInput, counted: AutomationStudioAnswerFirstOfflineCounted): Promise<AutomationStudioAnswerFirstOfflineRecordingResult> {
  const { recording } = counted;
  const base = { recordingId: recording.recordingId, place: recording.place, route: recording.route, at: recording.at, current: counted.current, steps: [] };
  if (counted.part) return { ...base, status: "not_covered", why: PART[counted.part], part: true };
  let source: AutomationStudioOfflineTrialSource | { why: string };
  try {
    source = await input.sourceOf(recording);
  } catch (error) {
    return { ...base, status: "not_run", why: `its recording could not be read: ${said(error)}` };
  }
  if ("why" in source) return { ...base, status: "not_run", why: source.why };
  const world = input.world(source, recording);
  const seen: AutomationStudioAnswerFirstOfflineRunSeen = { rowsByNode: new Map() };
  try {
    const { candidate } = input;
    // The run's own rows and steps are the engine's, never the chat's (header).
    const outcome = await automationStudioActivityStorage.run({ scope: { kind: "run", id: `offline.${recording.recordingId}`, projectId: "offline" }, pending: true }, () => runAutomationStudioOfflineStateTrial({
      request: { candidateId: input.candidateId, revision: candidate.revision, digest: candidate.digest, signal: input.signal, candidate: structuredClone(candidate) },
      ports: world.ports(seen),
      source,
      gateway: world.gateway,
      phase: "test",
      domain: input.domain,
      reference: counted.reference,
      asksRows: input.asksRows,
      excuseAbsentOptionalKeys: optionalInterruptionKeys(input.assembly, input.steps),
      ...(recording.inputs === undefined ? {} : { inputs: recording.inputs }),
      ...(input.fallbackInputs === undefined ? {} : { fallbackInputs: input.fallbackInputs })
    }));
    if (outcome.status === "refused") return { ...base, status: "not_run", why: `the engine refused its recording (${outcome.reasonCode}): ${outcome.detail}` };
    return automationStudioAnswerFirstOfflineRecordingResult({ base, outcome, seen, assembly: input.assembly, steps: input.steps, range: input.range });
  } catch (error) {
    if (input.signal.aborted) throw error;
    return { ...base, status: "not_run", why: `the engine stopped on a fault: ${said(error)}` };
  } finally {
    await world.close();
  }
}

/** What a fault says, by its kind and Core's own message, kept short. */
function said(error: unknown): string {
  if (!(error instanceof Error)) return "unknown fault";
  const words = `${error.name}: ${error.message}`;
  return words.length > 300 ? `${words.slice(0, 297)}...` : words;
}

function optionalInterruptionKeys(
  assembly: AutomationStudioAnswerFirstOfflineEngineInput["assembly"],
  steps: readonly AutomationStudioFlowDraftStep[]
): Set<string> {
  const keys = new Set<string>();
  const interruptionIds = new Set(steps.filter(automationStudioFlowDraftStepAnsweredInterruption).flatMap((step) => (step.id ? [step.id] : [])));
  const interruptionPositions = new Set(steps.filter(automationStudioFlowDraftStepAnsweredInterruption).map((step) => step.position));
  for (const [subflowIndex, subflow] of assembly.buildPlan.plan.subflows.entries()) {
    for (const [nodeIndex, node] of subflow.nodes.entries()) {
      const place = assembly.locator?.nodes[`${subflowIndex}.${nodeIndex}`];
      if (!place) continue;
      if ((place.draftStepId !== undefined && interruptionIds.has(place.draftStepId))
        || (place.draftStep !== undefined && interruptionPositions.has(place.draftStep))) {
        keys.add(node.key);
      }
    }
  }
  return keys;
}
