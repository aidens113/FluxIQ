// A later attempt's first stage: the saved Flow, run live and judged, before any round (design,
// "The shape"). A whole run judged yes is the result, with no exploration at all. Anything else
// goes on to the rounds, told what happened, from the page the run left. Only a person's Stop or
// an emptied purse ends the attempt here, as they would anywhere else.
//
// **The before-state first.** The change is what is judged, so the witness is read before the
// engine runs whenever a saved step declares something lasting; the engine's acts pass no call
// chain to read it for them.
//
// **The look after a run stays where the run left the page.** The tools the attempt opened with
// go to the start location, which would take the judge's last look somewhere else.
//
// **A run that sent nothing did not happen**, whether a person said no, the steps could not be
// assembled or the engine would not start: the attempt is an exploration, as it would have been.
//
// **A failure here never stops a task.** Whatever is thrown leaves the rounds to go on.
//
// **A robot check is put to the person in place**, and the run goes on from that step once they
// press Continue; the attempt reads `waiting_for_person` / `person_only_check` while it stands, and
// ends so, to be carried on, where the wait for them ended with no answer (t1131 finding 16).
//
// **A purse of nothing is replay only** (fluxnode-plan N5, a caller's `budgetUsd: 0`): the saved Flow
// still runs, since a run calls no model. A check of the caller's own, or checking turned off, can
// then end it with no model call at all; anything that needs one (a judge) meets the empty purse and
// ends `budget_out` with what the run read. A task with no saved Flow to run goes to the rounds, which
// end at once on the same purse (`./rounds.ts`), so nothing anywhere asks a model.
//
// **A carried-on attempt never comes here**: the Flow is never run again from its start. Save one that had not begun
// (`../carry-on/not-begun.ts`: it waited at its start for a client, or ended waiting for the permission it asked for),
// whose Flow never ran: it runs now, as it would have.
//
// **A run its client left is a wait, not a Flow that failed** (`../client-wait/`): the attempt waits for the person to
// connect one, and where the run stopped is held against nothing the task keeps.
//
// **A person's Run again runs it as any later attempt does, states checked first** (`../run-again/`):
// what it changes is the act record, which starts empty, so a count's add presses again. A control
// already in its asked-for state is checked and not pressed: a person who asked for it saved wants it
// saved, and a press that flipped it back would answer the opposite of what they asked.
//
// **The row is written once the first step goes out**, so a process that dies mid-run leaves an
// attempt that can be seen and carried on. Not before: a run that sent nothing did not happen.
//
// **The run's root inputs are sealed where their origin is known** (t905 unit B): it opens one input-use session over
// the layers it assembles, scoped to the attempt's project, task and authenticated principal (`inputUseOf`), and keeps
// the session's observation, a sealed reference or an unknown code and never a value, on `flowRun.inputUse`. An origin
// nothing authenticates stays unknown. Either way the run does and answers exactly what it would without it.

import { isJsonObject } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioInputUseObservation } from "../../../../../engine/automation/input-use/index.ts";
import { DEFAULT_PREPARE_HINT_TTL_MS, computeIntentKey, type PredictionActionTemplate, type PredictionIntentContext, type PredictionStateSnapshot } from "../../../../../runtime/next-action-prediction/index.ts";
import { automationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { automationStudioProcessingInputs } from "../../../../../components/automation/index.ts";
import { automationStudioFlowDraftDeclaresLasting, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioInputScope } from "../../../../../runtime/input-basis/index.ts";
import { AutomationStudioLlmModelPacing } from "../../../../../runtime/models/retry/index.ts";
import { readAutomationStudioFlowBootstrapGenerationRequest } from "../../flow-bootstrap-commands/index.ts";
import { AutomationStudioInputUseExecutions } from "../../input-basis/index.ts";
import { automationStudioAnswerFirstNotBegun } from "../carry-on/index.ts";
import { automationStudioAnswerFirstClientMissing, automationStudioAnswerFirstStepsNeedClient } from "../client-wait/index.ts";
import { automationStudioAnswerFirstFlowRun, automationStudioAnswerFirstFlowRunEngineOf, automationStudioAnswerFirstSourceAuthority, type AutomationStudioAnswerFirstFlowRunPorts } from "../flow-run/index.ts";
import type { AutomationStudioAnswerFirstSavedFlow } from "../task-memory/index.ts";
import { automationStudioAnswerFirstBestEffort } from "./best-effort.ts";
import { automationStudioAnswerFirstKeep } from "./keep.ts";
import type { AutomationStudioAnswerFirstRoundsEnding } from "./rounds.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";
import { automationStudioAnswerFirstTrailsOf } from "../trail/index.ts";
import { automationStudioAnswerFirstSay } from "./say.ts";

type FlowRun = NonNullable<AutomationStudioAnswerFirstAttemptRun["flowRun"]>;

/** The producer the run's input evidence is issued under in the durable input owner (`../../input-basis/`). */
const INPUT_USE_PRODUCER = "answer-first.flow-run";

/** What a completion by a whole run says of itself: the check reads no more of it than its answer and notes, and it has neither. */
const WHOLE_RUN = "The saved Flow ran from its start to its end.";

/** The stage's ending, or nothing where the rounds go on. Never throws. */
export async function automationStudioAnswerFirstFlowStage(run: AutomationStudioAnswerFirstAttemptRun, start?: (classes: readonly string[]) => Promise<void>): Promise<AutomationStudioAnswerFirstRoundsEnding | undefined> {
  const { route } = run;
  if (route.kind !== "use" || (run.prior && !automationStudioAnswerFirstNotBegun(run.prior))) return undefined;
  run.clientNeeded = automationStudioAnswerFirstStepsNeedClient(route.saved.steps, run.input.binding);
  const staged = await automationStudioAnswerFirstBestEffort(() => stage(run, route.saved, start));
  if (staged.ok) return staged.value;
  run.path = run.flowRun?.wentOut ? "run_flow_then_repair" : "explore";
  return undefined;
}

async function stage(run: AutomationStudioAnswerFirstAttemptRun, saved: Pick<AutomationStudioAnswerFirstSavedFlow, "steps" | "stepsDigest" | "stated" | "candidateId">, start?: (classes: readonly string[]) => Promise<void>): Promise<AutomationStudioAnswerFirstRoundsEnding | undefined> {
  // Saved routing (repeat/on_failed included) references siblings in this flat array.
  // Check every contributing configuration before an earlier lasting action can run.
  for (const step of saved.steps) {
    const nested = step.input.parameters;
    const parameters = nested && typeof nested === "object" && !Array.isArray(nested) ? nested : step.input;
    const output = parameters.recordOutput;
    if (!output || typeof output !== "object" || Array.isArray(output)) continue;
    const process = output.process;
    if (!process || typeof process !== "object" || Array.isArray(process) || !Object.hasOwn(process, "declaration")) continue;
    const current = automationStudioProcessingInputs({ process, schema: output.schema, inputs: run.input.caller?.inputs });
    if (!current.ok) {
      run.flowRun = { outcome: { kind: "not_assembled", codes: ["answer_first.processing_inputs_unavailable"] }, wentOut: false };
      run.path = "explore";
      return undefined;
    }
  }
  const { input } = run;
  const sentBefore = run.liveSteps;
  let personStopped = false;
  let personUnanswered = false;
  // Pages the run told the result since the row was last written (`../flow-run/live-pages.ts`).
  let pagedSinceKept = false;
  const result: Pick<typeof run.result, "batches"> = { batches: (entries) => {
    run.result.batches(entries);
    pagedSinceKept = true;
  } };
  run.path = "run_flow";
  // The task's own level as it stands now, a person's change since the attempt opened included; unread, it reads as none and the next source decides (`../flow-run/flow-run.ts`).
  const kept = await automationStudioAnswerFirstBestEffort(() => run.memory.get(input.projectId, run.taskId));
  const taskHumanness = kept.ok ? kept.value?.humanness : undefined;
  const evidence: { inputUse?: AutomationStudioInputUseObservation } = {};
  const inputUse = inputUseOf(run, (observation) => { evidence.inputUse = observation; });
  const journal = automationStudioAnswerFirstTrailsOf(input.owner);
  const semantic = { ...journal.capability(run.trail, input.binding), projectJudgeEvidence: input.binding?.projectJudgeEvidence, deniedEvidenceKeys: input.binding?.deniedEvidenceKeys };
  const onBeforeNextStep = flowPredictionHook(run);
  const outcome = await automationStudioAnswerFirstFlowRun({
    input, runId: run.runId, record: run.record, sink: run.sink, result, permissions: run.permissions,
    // A person's take over holds the saved Flow's run at its next step, as it holds the rounds (`../run-control/`).
    ...(run.control ? { runControl: run.control } : {}),
    ...(onBeforeNextStep ? { onBeforeNextStep } : {}),
    starting: async (classes) => {
      await start?.(classes);
      if (saved.steps.some(declaresLasting)) await run.witnesses.beforeFirstLastingAct();
    },
    ...(taskHumanness !== undefined ? { storedHumanness: { task: taskHumanness } } : {}),
    inputUse,
    // The row is written as the first step goes out, and again before any later step once the run has read a page
    // since: a Core that dies mid-press then still holds what the run read, and carrying on needs no read again.
    stepped: async () => {
      run.liveSteps += 1;
      if (run.liveSteps !== sentBefore + 1 && !pagedSinceKept) return;
      pagedSinceKept = false;
      await automationStudioAnswerFirstKeep(run);
    },
    arrived: () => { run.arrived = true; },
    // What the run did, to the attempt's trail for its judge (`../flow-run/flow-run.ts`, t963).
    trail: { viewKeys: input.harnessOptions.observedStateKeys, semantic, add: async (steps) => {
      run.trail.push(...steps);
      const checkpoint = journal.checkpoint(run.trail, run.witnesses.readings(), { ...semantic, resultEvidence: run.result.sourceProof() });
      if (checkpoint !== undefined) {
        try { journal.recovered(run.trail, await run.store.saveJudgeEvidence(input.projectId, input.flowId, run.attemptId, checkpoint, { sourceOwner: journal.sourceOwner(run.trail) })); }
        catch { automationStudioAnswerFirstSay("Part of the record was not written", "The Flow's semantic evidence could not be saved for a restart. Its actual outcome remains in this attempt; I will try saving its record again."); }
      }
    } },
    engine: () => automationStudioAnswerFirstFlowRunEngineOf(input),
    sourceAuthority: automationStudioAnswerFirstSourceAuthority({ projectId: input.projectId, flowId: input.flowId, owner: input.owner, drafts: input.stores.drafts }),
    // A check only a person can clear is put to them on the Flow's thread, and the attempt says it waits for one while it stands (`../flow-run/person-check-port.ts`).
    ...(input.personAsk ? { personCheck: { port: input.personAsk.port, stopped: () => { personStopped = true; }, unanswered: () => { personUnanswered = true; }, waiting: (state: "started" | "ended", waitedMs: number) => {
      run.waitingFor = state === "started" ? "person_only_check" : undefined;
      run.waitedMs += waitedMs;
      void automationStudioAnswerFirstKeep(run);
    } } } : {})
  }, saved);
  const flowRun: FlowRun = { outcome, wentOut: run.liveSteps > sentBefore, ...(evidence.inputUse ? { inputUse: evidence.inputUse } : {}) };
  run.flowRun = flowRun;
  if (run.arrived) run.options = input.continuingOptions();
  await automationStudioAnswerFirstKeep(run);
  // Stop on a check is the person's Stop of the attempt: no judge call, no round, nothing more spent.
  if (personStopped) return "stopped_by_person";
  if (personUnanswered) return "waiting_for_check";
  if (outcome.kind === "ran" && outcome.reachedEnd) await judged(run, flowRun);
  const ending = endedBy(run);
  if (ending) return ending;
  if (run.clientNeeded && automationStudioAnswerFirstClientMissing(run)) {
    if (outcome.kind === "ran" && !outcome.reachedEnd) flowRun.clientLeft = true;
    return "waiting_for_client";
  }
  run.path = flowRun.wentOut ? "run_flow_then_repair" : "explore";
  run.result.clearRowHandles?.();
  await automationStudioAnswerFirstKeep(run);
  return undefined;
}

/** One Flow-less judge call on what the run left. A refusal by the purse says so on the check's state, which `endedBy` reads. */
async function judged(run: AutomationStudioAnswerFirstAttemptRun, flowRun: FlowRun): Promise<void> {
  const { check, state } = run.completion;
  // Asked as the rounds ask, so a check that gets no answer is waited for before they ask (`../../../../../runtime/models/retry/asks.ts`).
  await automationStudioAnswerFirstBestEffort(() => AutomationStudioLlmModelPacing.within(run.pacing, () => check({ summary: WHOLE_RUN })));
  if (state.achieved) flowRun.judged = "yes";
  else if (state.refused) flowRun.judged = state.refused.verdict;
}

function endedBy(run: AutomationStudioAnswerFirstAttemptRun): AutomationStudioAnswerFirstRoundsEnding | undefined {
  if (run.input.cancellation.signal()?.aborted === true) return "stopped_by_person";
  if (run.completion.state.achieved) return "achieved";
  if (run.completion.state.takenUnverified) return "taken_unverified";
  return run.completion.state.purseRefused || run.input.creation.purse.refusal !== undefined ? "budget_out" : undefined;
}

/**
 * The run's graph-entry input authority (t905 unit B, `../../input-basis/execution/`), under a scope from the attempt's
 * authenticated owners only: its project, its task, and the principal the generation was made for (`caller.actorUserId`:
 * the person or owner the FluxNode service resolved from the authenticated caller, `../../fluxnode/callers/`). It is read with the reader the service read the
 * request with before the attempt opened (`readAutomationStudioFlowBootstrapGenerationRequest`), so it cannot fail here;
 * if it ever did, the stage's best effort would leave the rounds to go on. No request body names any part of the scope.
 */
function inputUseOf(run: AutomationStudioAnswerFirstAttemptRun, observed: (observation: AutomationStudioInputUseObservation) => void): NonNullable<AutomationStudioAnswerFirstFlowRunPorts["inputUse"]> {
  const { stores } = run.input;
  const principalId = readAutomationStudioFlowBootstrapGenerationRequest(run.input.request as Record<string, unknown>).caller.actorUserId;
  const scope: AutomationStudioInputScope = { projectId: run.input.projectId, taskId: run.taskId, principalId, producerId: INPUT_USE_PRODUCER };
  const executions = AutomationStudioInputUseExecutions.of({ projectPaths: stores.paths, projects: stores.projects, runDatasets: stores.datasets });
  return { open: (entry) => executions.open(scope, entry), observed };
}

function declaresLasting(step: AutomationStudioFlowDraftStep): boolean {
  const nested = step.input.parameters;
  const inner = typeof nested === "object" && nested !== null && !Array.isArray(nested) ? nested.consequences : undefined;
  return automationStudioFlowDraftDeclaresLasting(step.input.consequences) || automationStudioFlowDraftDeclaresLasting(inner);
}

function flowPredictionHook(
  run: AutomationStudioAnswerFirstAttemptRun
): AutomationStudioAnswerFirstFlowRunPorts["onBeforeNextStep"] {
  const controller = run.prediction;
  if (!controller) return undefined;
  const { input } = run;
  const secretKeys = new Set(Object.keys(automationStudioRunSecrets() ?? {}));
  let lastSnapshot: PredictionStateSnapshot = {};
  let lastIntent: PredictionIntentContext = {};
  let hintSeq = 0;
  return ({ node, outgoingTargetNodeIds, outgoingTargetDefinitionIds }) => {
    const currentSnapshot = input.binding?.predictionStateSnapshot?.({ projectId: input.projectId, flowId: input.flowId }) ?? {};
    const template: PredictionActionTemplate = {
      toolId: node.definitionId,
      ...(typeof node.metadata?.actionId === "string" ? { actionId: node.metadata.actionId } : {}),
      params: isJsonObject(node.parameterValues) ? node.parameterValues : {}
    };
    void controller
      .recordActualChoice(lastSnapshot, lastIntent, template, "flow", undefined, undefined, {
        isSecretParamName: (name) => secretKeys.has(name)
      })
      .catch(() => {
        /* best-effort: flow prediction warming must never disrupt Flow replay */
      });
    const nextAction = outgoingTargetDefinitionIds?.[0] ?? outgoingTargetNodeIds[0];
    if (
      nextAction !== undefined &&
      (controller.effectiveMode === "speculate_prep" || controller.effectiveMode === "speculate_exec") &&
      input.binding?.preparePrediction
    ) {
      hintSeq += 1;
      const nowMs = Date.now();
      try {
        void Promise.resolve(
          input.binding.preparePrediction({
            hintId: `flow_hint_${String(nowMs)}_${String(hintSeq)}`,
            taskId: run.taskId,
            predictedAction: nextAction,
            targetIdentityDigests: [],
            confidence: 1,
            matchTier: "settled",
            expiresAtMs: nowMs + DEFAULT_PREPARE_HINT_TTL_MS
          })
        ).catch(() => {
          /* best-effort: advisory prepare hint must never disrupt Flow replay */
        });
      } catch {
        /* best-effort: advisory prepare hint must never disrupt Flow replay */
      }
    }
    const priorIntentKey = computeIntentKey(lastIntent);
    lastIntent = {
      lastToolId: node.definitionId,
      ...(typeof node.metadata?.actionId === "string" ? { lastActionId: node.metadata.actionId } : {}),
      lastEffectApplied: true,
      priorIntentKey
    };
    lastSnapshot = currentSnapshot;
  };
}
