// One engine run over an attempt's draft as it stands (t1114, I-7), for the check after the draft
// (`./after-draft.ts`) and the model's tool (`./tool-call.ts`) alike.
//
// **The Flow it runs is exactly the Flow that is saved** (t1114 B10c): the draft's steps made into
// it by the one assembly the saved draft uses (`../draft-assembly/assembled.ts`), inputs bound, loop
// copies left out, the result's processing written in and stated toggles stamped, and made a
// candidate the one way (`../draft-assembly/candidate.ts`). Nothing on the attempt changes.
//
// **The recordings it counts** are the Flow's own (`list`) and this attempt's so far
// (`currentRecording`), each worth what `./counted.ts` says.
//
// **What it holds the Flow to** is the task's: one that asks for no rows (`set_result_processing` with none) is
// held to its acts and where it ends, never to a read its recording made on the way.
//
// **Three answers.** `ran`, with the report. `nothing`: there is nothing to run on, or nothing to
// run (no recordings yet, recordings turned off, a domain with no half of the state engine, steps
// that are no Flow yet), said plainly. `failed`: there are recordings the engine should be able to
// run the Flow on and cannot (no Flow runtime, a recording store that cannot be read). Whether a `not_run` recording in a report
// fails the attempt is `./after-draft.ts`'s to say.

import { ClientGatewayTraceMemoryStore } from "../../../../../client-gateway/index.ts";
import { AutomationStudioOfflineEngineActsRegistry } from "../../../../../runtime/automation-runtimes/index.ts";
import { automationStudioGatewayTraceSecretInputsBound, AutomationStudioGatewayTraceRecordingInputs } from "../../../../../runtime/recording/gateway-trace/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioFlowRecordingNoteInputs, AutomationStudioFlowRecordingTraces, type AutomationStudioAnswerFirstOfflineInput, type AutomationStudioFlowRecording } from "../../flow-recordings/index.ts";
import { AutomationStudioServiceTrialCollaboratorRegistry } from "../../trial-ports/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstDraftAssembled, automationStudioAnswerFirstDraftCandidate, type AutomationStudioAnswerFirstDraftAssembly } from "../draft-assembly/index.ts";
import type { AutomationStudioAnswerFirstOfflineRange, AutomationStudioAnswerFirstOfflineReport } from "./contracts.ts";
import { automationStudioAnswerFirstOfflineCountedOf } from "./counted.ts";
import { runAutomationStudioAnswerFirstOfflineEngine } from "./engine.ts";
import { automationStudioAnswerFirstOfflineWorld } from "./world.ts";

export type AutomationStudioAnswerFirstOfflineChecked =
  | {
    kind: "ran";
    report: AutomationStudioAnswerFirstOfflineReport;
    recordings: readonly AutomationStudioFlowRecording[];
    /** The current view's budget the report is shown within (`./presented.ts`): the domain's own where it declared one. */
    viewChars: number | undefined;
  }
  | { kind: "nothing"; note: string }
  | { kind: "failed"; cause: string };

type Run = AutomationStudioAnswerFirstAttemptRun;

/** What the assembly is told the Flow is; not part of the Flow, which is the same whatever it says. */
const SUMMARY = "What the attempt did, as a Flow.";

/** The engine over `run`'s draft, against its Flow's recordings (header). `confirmed`: this attempt's own result was achieved and confirmed. */
export async function automationStudioAnswerFirstOfflineCheck(run: Run, offline: AutomationStudioAnswerFirstOfflineInput, options: { confirmed: boolean; range?: AutomationStudioAnswerFirstOfflineRange | undefined; started?: (() => void) | undefined }): Promise<AutomationStudioAnswerFirstOfflineChecked> {
  const { input } = run;
  const { projectId, flowId } = input;
  automationStudioFlowRecordingNoteInputs(offline, input.caller?.inputs);
  let stored: readonly AutomationStudioFlowRecording[];
  try {
    stored = await offline.recordings.list(projectId, flowId);
  } catch (error) {
    return { kind: "failed", cause: `The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (${error instanceof Error ? error.name : "unknown fault"}).` };
  }
  const current = offline.currentRecording();
  // The attempt's own as it stands is in place of what is kept of it so far.
  const recordings = [...stored.filter((each) => each.recordingId !== current?.recordingId), ...(current ? [current] : [])];
  if (recordings.length === 0) return { kind: "nothing", note: offline.settings.recordings.value ? "This Flow has no recordings yet, so the offline engine had nothing to run it on." : `Recordings are turned off (set by ${offline.settings.recordings.setBy}), so the offline engine had nothing to run the Flow on.` };
  const domain = offline.traceStateDomain;
  // A domain with no half of the state engine has no way for it to read a recording: the engine was never able to, so this is no failure.
  if (!domain) return { kind: "nothing", note: "This Flow's domain gives the offline engine no way to read its recordings, so the Flow was not checked against them." };
  const collaborators = AutomationStudioServiceTrialCollaboratorRegistry.of(input.owner);
  if (!collaborators) return { kind: "failed", cause: "This Flow has recordings, but this service gives the offline engine nothing to run a Flow with, so the engine cannot run the Flow on them." };
  let made: AutomationStudioAnswerFirstDraftAssembly;
  try {
    made = await automationStudioAnswerFirstDraftAssembled(run, SUMMARY, { upTo: options.range?.to, quiet: true });
  } catch (error) {
    return { kind: "nothing", note: `The steps could not be made into a Flow (${error instanceof Error ? error.name : "unknown fault"}), so there was nothing for the offline engine to run.` };
  }
  if (!made.ok) return { kind: "nothing", note: `The steps do not make a Flow yet (${made.codes.join(", ") || "no reason given"}), so there was nothing for the offline engine to run.` };
  const counted = await automationStudioAnswerFirstOfflineCountedOf(run, stored, current, options.confirmed);
  const binding = input.binding;
  // A domain whose acts Core itself sends gives the engine those acts on its own gateway (`./world.ts`).
  const acts = AutomationStudioOfflineEngineActsRegistry.of(domain);
  // Said only now: the engine runs (`./activity.ts`).
  options.started?.();
  const currentInputs = AutomationStudioGatewayTraceRecordingInputs.nonSecret(input.caller?.inputs);
  const report = await runAutomationStudioAnswerFirstOfflineEngine({
    candidate: automationStudioAnswerFirstDraftCandidate(run, made.summary, made.buildPlan),
    candidateId: `offline.${run.attemptId}`,
    assembly: { buildPlan: made.buildPlan, locator: made.locator },
    steps: made.steps,
    recordings: counted,
    ...(currentInputs === undefined ? {} : { fallbackInputs: currentInputs }),
    // A copy of its own, closed, for every run: the engine never reads a trace still being written. A recording holds
    // each secret input as a binding to it, so the copy is given this run's values: the Flow sends what this run would.
    // The trial gives them back itself (`../../offline-trial/state/run.ts`); they are given here too because the
    // environment's acts read the view the recording began in from this same copy (`world` below).
    sourceOf: async (recording) => {
      const copy = await AutomationStudioFlowRecordingTraces.traceOf(recording, { asTraceId: recording.recordingId, into: new ClientGatewayTraceMemoryStore() });
      return copy === undefined ? { why: "This recording carries no trace the offline engine can read." } : await automationStudioGatewayTraceSecretInputsBound(copy, automationStudioRunSecrets());
    },
    domain,
    world: (source, recording) => {
      const made = automationStudioAnswerFirstOfflineWorld({
        collaborators, projectId, flowId, sourceInstructionIds: input.instructionIds, startLocation: input.startLocation, registry: input.registry, resolution: input.resolution,
        deniedEvidenceKeys: binding?.deniedEvidenceKeys, observedStateKeys: binding?.observedStateKeys,
        ...(recording.inputs === undefined ? {} : { inputs: recording.inputs }),
        ...(acts ? { acts: (gateway) => acts({ gateway, source, projectId }) } : {})
      });
      // The run asks of the base the draft was written on, which is the one this attempt ran on.
      return { ...made, ports: (seen) => ({ ...made.ports(seen), currentBaseDigest: async () => input.baseDependencyDigest }) };
    },
    signal: input.cancellation.signal() ?? new AbortController().signal,
    range: options.range,
    asksRows: run.result.processingDeclaration()?.task !== null
  });
  return { kind: "ran", report, recordings, viewChars: run.options.pageChannel?.budgetChars };
}
