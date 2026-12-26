// Symbolic Connections Engine runner for FluxNode runs (`reasoner: "symbolic"`):
// bridges FluxIQ's single FluxNode entry (`./run-fluxnode.ts`) into `runSymbolicFluxNode`
// without adding a second entry to the build/run engine. Preserves repeatPolicy,
// scope.acts / permittedConsequences enforcement, secret input stripping, settings provenance,
// progress events, and fail-closed offline-engine failure handling.

import { goalSpecSchema, type ExtractDataGoalSpec, type GoalSpec } from "@fluxiq/contracts/connections";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import {
  fluxNodeFieldSchemas,
  validateJsonValue,
  type FluxNodeActClass,
  type FluxNodeCost,
  type FluxNodeResolvedOptions,
  type FluxNodeResolvedOverrides,
  type FluxNodeRunEndingCode,
  type FluxNodeRunOffline,
  type FluxNodeRunResult,
  type FluxNodeRunStatus,
  type FluxNodeSpec,
  type FluxNodeVerdict
} from "@fluxiq/contracts/fluxnode";
import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioActionConsequence } from "../../../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioRuntimeView } from "../../../../../runtime/automation-runtimes/index.ts";
import type { AutomationStudioLlmModelCaller } from "../../../../../runtime/llm/index.ts";
import { runWithModelRouterActor } from "../../../../../runtime/models/router/index.ts";
import {
  createCachedGoalCompiler,
  createSymbolicActScope,
  groundAttributeText,
  ingestEnvironmentView,
  runSymbolicFluxNode,
  shapeSymbolicRunOutputs,
  type CompiledKnowledgeBase,
  type ExploratoryProgressSample,
  type KnowledgeGapResolution,
  type KnowledgeGapTeacherPort,
  type SymbolicActScope,
  type SymbolicActionDispatchPort,
  type SymbolicFluxNodeRunInput,
  type SymbolicFluxNodeRunOutcome,
  type SymbolicFluxNodeTraceRecording,
  type SymbolicLastingPermissionPort,
  type SymbolicOfflineGateOutcome,
  type SymbolicOfflineVerifierPort,
  type SymbolicRepeatGuard,
  type SymbolicRepeatGuardConfig,
  type SymbolicReplayPort,
  type SymbolicStepDecider
} from "../../../../../runtime/connections/index.ts";
import type { SymbolicLlmCompleter } from "./teacher-adapter.ts";
import { runWithAutomationStudioRunOverrides, type AutomationStudioRunOverrides } from "../../../../../runtime/run-overrides/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../runtime/run-secrets/index.ts";
import { runWithAutomationStudioRunSettings } from "../../../../../runtime/run-settings/index.ts";
import { SettingsCallerFrame, type SettingsCallerLayers } from "../../../../settings/index.ts";
import type { AutomationStudioOfflineSettingsResolved } from "../../flow-recordings/index.ts";
import { FLUXNODE_ACT_CONSEQUENCES } from "../act-consequences.ts";
import { fluxNodePermittedConsequences } from "../caller-options.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import type { FluxNodeHomes } from "../homes/index.ts";
import { FLUXNODE_OFFLINE_ENGINE_FAILED } from "../offline/index.ts";
import { fluxNodeInferredType } from "../outputs/index.ts";
import type { FluxNodeRegisteredSpec } from "../owner-flows.ts";
import { fluxNodeRunPin, type FluxNodePins } from "../pin/index.ts";

const NO_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;
const SAFE_STEP_ID_CHARS = /[^A-Za-z0-9._:-]/gu;
const ZERO_COST: FluxNodeCost = Object.freeze({ calls: 0, tokens: 0, usd: 0 });
const MAX_PERSON_TEXT = maxLengthOf(fluxNodeFieldSchemas.personText);
const MAX_SHORT_TEXT = maxLengthOf(fluxNodeFieldSchemas.shortText);

function maxLengthOf(schema: { readonly maxLength: number | null }): number {
  if (schema.maxLength === null) throw new Error("Expected a bounded string schema.");
  return schema.maxLength;
}

function stripSecretsFromGoalSpec(goalSpec: GoalSpec | undefined, secretNames: readonly string[]): GoalSpec | undefined {
  if (goalSpec === undefined || secretNames.length === 0 || goalSpec.inputBindings === undefined) return goalSpec;
  const secretSet = new Set(secretNames);
  const cleanedBindings: Record<string, JsonValue> = {};
  let removed = false;
  for (const [key, value] of Object.entries(goalSpec.inputBindings)) {
    if (secretSet.has(key)) {
      removed = true;
      continue;
    }
    cleanedBindings[key] = structuredClone(value);
  }
  if (!removed) return goalSpec;
  const { inputBindings: _omitted, ...rest } = goalSpec;
  return Object.keys(cleanedBindings).length > 0 ? { ...rest, inputBindings: cleanedBindings } : rest;
}

function sanitizeSpecForSymbolicHost(spec: FluxNodeSpec, secretNames: readonly string[]): FluxNodeSpec {
  const sanitizedGoalSpec = stripSecretsFromGoalSpec(spec.goalSpec, secretNames);
  if (sanitizedGoalSpec === spec.goalSpec) return spec;
  return { ...spec, ...(sanitizedGoalSpec !== undefined ? { goalSpec: sanitizedGoalSpec } : {}) };
}

/** Request handed to `FluxNodeSymbolicRuntimePort.prepare` with secrets already stripped. */
export type FluxNodeSymbolicRuntimeRequest = {
  readonly registered: FluxNodeRegisteredSpec;
  readonly spec: FluxNodeSpec;
  readonly runId: string;
  readonly flowId: string;
  readonly projectId: string;
  readonly actScope: string;
  /** Goal text with every declared secret input replaced by a non-secret placeholder reference. */
  readonly goalText: string;
  /** Inputs with every declared `format: "secret"` input removed. */
  readonly inputs: JsonObject;
  readonly options: FluxNodeResolvedOptions;
  readonly repeatPolicy: FluxNodeResolvedOverrides["repeatPolicy"];
  readonly permittedConsequences: readonly AutomationStudioActionConsequence[];
  readonly permittedActs: readonly FluxNodeActClass[];
  readonly confirmActsAtStart?: boolean | undefined;
  readonly budgetUsd?: number | undefined;
  readonly modelCaller?: AutomationStudioLlmModelCaller | undefined;
  readonly llmCompleter?: SymbolicLlmCompleter | undefined;
  readonly runtime?: AutomationStudioRuntimeView | undefined;
};

/** Metadata returned when `prepare()` resolved an ambiguous goal via translation or cache. */
export type FluxNodeSymbolicGoalTranslationInfo = {
  readonly source: "translator" | "cache";
  readonly cacheHit: boolean;
  readonly goalHash: string;
  readonly cost: FluxNodeCost;
};

/** Environment, knowledge base, goal, observation, dispatch, and offline ports for one symbolic run. */
export type FluxNodeSymbolicRuntimeBinding = {
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  /** Explicit compiled goal override; takes precedence over `spec.goalSpec`. */
  readonly goal?: GoalSpec | undefined;
  /** Pre-resolved goal failure from `prepare()` so goal compilation is never invoked twice. */
  readonly goalResolutionError?: string | undefined;
  /** Translation provenance when `prepare()` resolved an ambiguous goal. */
  readonly goalTranslation?: FluxNodeSymbolicGoalTranslationInfo | undefined;
  /** Optional goal compiler used when neither `goal` nor `spec.goalSpec` is present. */
  readonly compileGoal?: ((request: { readonly goalText: string; readonly inputs: JsonObject; readonly spec: FluxNodeSpec }) => Promise<GoalSpec> | GoalSpec) | undefined;
  readonly getView: () => Promise<EnvironmentView> | EnvironmentView;
  readonly dispatch: SymbolicActionDispatchPort;
  readonly savedReplay?: SymbolicReplayPort | undefined;
  readonly verifyOffline?: SymbolicOfflineVerifierPort | undefined;
  readonly onSaveRecording?: ((recordings: readonly SymbolicFluxNodeTraceRecording[]) => Promise<void> | void) | undefined;
  readonly onExploratoryProgress?: ((sample: ExploratoryProgressSample) => Promise<void> | void) | undefined;
  readonly onLastingPermission?: SymbolicLastingPermissionPort | undefined;
  readonly teacherPort?: KnowledgeGapTeacherPort | undefined;
  readonly gapRecordings?: readonly SymbolicFluxNodeTraceRecording[] | undefined;
  readonly onGapResolution?: ((resolution: KnowledgeGapResolution) => void | Promise<void>) | undefined;
  readonly getLlmCost?: (() => FluxNodeCost) | undefined;
  readonly decideStep?: SymbolicStepDecider | undefined;
  readonly repeatGuardConfig?: SymbolicRepeatGuardConfig | undefined;
  readonly repeatGuard?: SymbolicRepeatGuard | undefined;
  readonly actScope?: SymbolicActScope | undefined;
  readonly clock?: (() => number) | undefined;
  /** Optional cleanup hook invoked when the symbolic run finishes (for example closing a native session). */
  readonly close?: (() => Promise<void> | void) | undefined;
};

/** Host port supplying a symbolic runtime binding when a FluxNode resolves `reasoner: "symbolic"`. */
export type FluxNodeSymbolicRuntimePort = {
  readonly prepare: (request: FluxNodeSymbolicRuntimeRequest) => Promise<FluxNodeSymbolicRuntimeBinding> | FluxNodeSymbolicRuntimeBinding;
};

export type FluxNodeSymbolicRunInput = {
  readonly context: {
    readonly flows: Pick<FluxNodeHomes, "instruct">;
    readonly pins?: Pick<FluxNodePins, "begin" | "settleUnpinned"> | undefined;
    readonly symbolic?: FluxNodeSymbolicRuntimePort | undefined;
    readonly llmCompleter?: SymbolicLlmCompleter | undefined;
    readonly now: () => number;
  };
  readonly modelCaller?: AutomationStudioLlmModelCaller | undefined;
  readonly run: FluxNodeRun;
  readonly registered: FluxNodeRegisteredSpec;
  readonly on: FluxNodeRegisteredSpec;
  readonly spec: FluxNodeSpec;
  readonly goalText: string;
  readonly strippedInputs: JsonObject;
  readonly secretNames: readonly string[];
  readonly secretValues: Readonly<Record<string, string>>;
  readonly callerLayers: SettingsCallerLayers;
  readonly resolvedSettings: ResolvedSettings;
  readonly frame: AutomationStudioRunOverrides;
  readonly options: FluxNodeResolvedOptions;
  readonly resolvedOverrides: FluxNodeResolvedOverrides;
  readonly actScope: string;
  readonly runtime?: AutomationStudioRuntimeView | undefined;
  readonly offlineSettings: AutomationStudioOfflineSettingsResolved;
  readonly pinned: Awaited<ReturnType<FluxNodePins["begin"]>>;
  readonly resumeHandle: string;
  readonly judgeDigest: string;
};

/** Maps FluxNode `repeatPolicy` overrides into `SymbolicRepeatGuardConfig`. */
export function deriveSymbolicRepeatGuardConfig(
  repeatPolicy: FluxNodeResolvedOverrides["repeatPolicy"],
  bindingConfig?: SymbolicRepeatGuardConfig
): SymbolicRepeatGuardConfig {
  const detectShortCycles = bindingConfig?.detectShortCycles ?? (repeatPolicy.mode === "off" ? false : true);
  const allowRepeatableActions =
    bindingConfig?.allowRepeatableActions ??
    (repeatPolicy.allowSameViewActionRepeat !== undefined ? repeatPolicy.allowSameViewActionRepeat : true);
  return { detectShortCycles, allowRepeatableActions };
}

/** Runs one FluxNode attempt through the deterministic symbolic Connections Engine. */
export async function runFluxNodeSymbolic(
  input: FluxNodeSymbolicRunInput
): Promise<{ result: FluxNodeRunResult; judgeDigest?: string | undefined }> {
  const { context, run, on, spec, offlineSettings, resumeHandle, judgeDigest } = input;
  const symbolicHost = context.symbolic;
  if (symbolicHost === undefined) {
    const cause = 'symbolic_runtime_unavailable: FluxNode option reasoner is "symbolic", but FluxNodeRunContext.symbolic is not configured. Configure a symbolic runtime host or set reasoner to "llm".';
    run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.runtime_unavailable", label: "Symbolic reasoner requested, but no symbolic runtime host is configured.", state: "failed" });
    return {
      result: buildBaseResult({
        run, status: "failed", path: "explored", verdict: { label: "unverified" }, endedAt: context.now(),
        offline: notStartedOffline(offlineSettings, "The run did not start because no symbolic runtime host is configured."),
        endingCode: "run_failed", endingCause: safePersonText(cause)
      }),
      judgeDigest
    };
  }

  if (run.stopRequested) {
    return {
      result: buildBaseResult({
        run, status: "stopped", path: "explored", verdict: { label: "unverified" }, endedAt: context.now(),
        offline: notStartedOffline(offlineSettings, "The run was stopped before symbolic execution started.")
      }),
      judgeDigest
    };
  }

  const permittedConsequences = fluxNodePermittedConsequences(spec.scope.acts);
  const permittedSet = new Set(permittedConsequences);
  const confirmActsAtStart = run.carried.context?.confirmActs === "at_start";
  const timer = input.options.timeoutMs === undefined ? undefined : setTimeout(() => run.stop("The run's time ran out."), input.options.timeoutMs);

  let outcome: SymbolicFluxNodeRunOutcome | undefined;
  let goalFailure: string | undefined;
  let resolvedGoal: GoalSpec | undefined;
  let stoppedDuringRun = false;
  let activeBinding: FluxNodeSymbolicRuntimeBinding | undefined;

  try {
    const routerActor = input.modelCaller?.actorSessionId
      ? { userId: input.modelCaller.actorUserId, sessionId: input.modelCaller.actorSessionId }
      : undefined;
    outcome = await runWithModelRouterActor(routerActor, async () =>
      await SettingsCallerFrame.within(input.callerLayers, async () =>
        await runWithAutomationStudioRunSettings(input.resolvedSettings, async () =>
          await runWithAutomationStudioRunSecrets(input.secretValues, async () =>
            await runWithAutomationStudioRunOverrides(input.frame, async () => {
            await context.flows.instruct(on, input.goalText, run.carried.context?.evidence?.recordingIds);
            if (run.stopRequested) {
              stoppedDuringRun = true;
              return undefined;
            }
            run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.run", label: "Running with the symbolic connections engine.", state: "started" });

            const sanitizedSpec = sanitizeSpecForSymbolicHost(spec, input.secretNames);
            const sanitizedRegistered: FluxNodeRegisteredSpec = sanitizedSpec === spec ? on : { ...on, spec: sanitizedSpec };
            const binding = await symbolicHost.prepare({
              registered: sanitizedRegistered, spec: sanitizedSpec, runId: run.runId, flowId: on.flowId, projectId: on.projectId,
              actScope: input.actScope, goalText: input.goalText, inputs: structuredClone(input.strippedInputs),
              options: input.options, repeatPolicy: structuredClone(input.resolvedOverrides.repeatPolicy),
              permittedConsequences, permittedActs: [...spec.scope.acts],
              budgetUsd: input.options.budgetUsd,
              ...(input.modelCaller !== undefined ? { modelCaller: input.modelCaller } : {}),
              ...(context.llmCompleter !== undefined ? { llmCompleter: context.llmCompleter } : {}),
              ...(confirmActsAtStart ? { confirmActsAtStart: true } : {}),
              ...(input.runtime !== undefined ? { runtime: input.runtime } : {})
            });
            activeBinding = binding;
            if (binding.goalTranslation !== undefined) {
              run.tell({
                type: "step",
                flowId: on.flowId,
                stepId: "symbolic.goal_translated",
                label: binding.goalTranslation.cacheHit
                  ? "Loaded translated symbolic goal from cache with 0 model calls."
                  : "Translated ambiguous goal into a validated symbolic GoalSpec.",
                state: "succeeded"
              });
            }
            if (run.stopRequested) {
              stoppedDuringRun = true;
              return undefined;
            }

            if (binding.goalResolutionError !== undefined) {
              goalFailure = binding.goalResolutionError;
              return undefined;
            }

            const goalResolution = await resolveSymbolicGoal({ spec, goalText: input.goalText, strippedInputs: input.strippedInputs, secretNames: input.secretNames, binding });
            if (!goalResolution.ok) {
              goalFailure = goalResolution.cause;
              return undefined;
            }
            resolvedGoal = goalResolution.goal;

            const onLastingPermission = createScopedLastingPermissionPort({
              permittedSet, hasAnyActGrant: spec.scope.acts.length > 0, confirmActsAtStart, hostPermission: binding.onLastingPermission
            });

            let stepCounter = 0;
            let teacherStepCounter = 0;
            const onGapResolution: NonNullable<SymbolicFluxNodeRunInput["onGapResolution"]> = async (resolution) => {
              if (resolution.status === "resolved" && resolution.source === "teacher") {
                teacherStepCounter += 1;
                run.tell({
                  type: "step",
                  flowId: on.flowId,
                  stepId: safeStepId(`symbolic.teacher_escalation.${teacherStepCounter}`),
                  label: safeShortText(`Teacher resolved knowledge gap with action: ${resolution.action}`),
                  state: "succeeded"
                });
              } else if (resolution.status === "waiting_for_person" && resolution.teacherAttempted) {
                teacherStepCounter += 1;
                run.tell({
                  type: "step",
                  flowId: on.flowId,
                  stepId: safeStepId(`symbolic.teacher_escalation.${teacherStepCounter}`),
                  label: safeShortText(
                    resolution.invalidProposalReason !== undefined
                      ? "Teacher proposal rejected by symbolic validation."
                      : "Teacher declined to resolve the knowledge gap."
                  ),
                  state: "failed"
                });
              }
              if (binding.onGapResolution !== undefined) {
                await binding.onGapResolution(resolution);
              }
            };
            const dispatch: SymbolicActionDispatchPort = async (request) => {
              if (run.stopRequested) {
                stoppedDuringRun = true;
                return { ok: false, error: run.stopReason ?? "The run was stopped before dispatch." };
              }
              stepCounter += 1;
              const stepId = safeStepId(`symbolic.step.${stepCounter}.${request.action}`);
              run.tell({ type: "step", flowId: on.flowId, stepId, label: safeShortText(`Symbolic action: ${request.action}`), state: "started" });
              const dispatched = await binding.dispatch(request);
              run.tell({
                type: "step", flowId: on.flowId, stepId, state: dispatched.ok ? "succeeded" : "failed",
                label: safeShortText(dispatched.ok ? `Symbolic action completed: ${request.action}` : `Symbolic action failed: ${request.action}`)
              });
              return dispatched;
            };

            const symbolicActScope = binding.actScope ?? createSymbolicActScope();
            const repeatGuardConfig = deriveSymbolicRepeatGuardConfig(input.resolvedOverrides.repeatPolicy, binding.repeatGuardConfig);

            return await runSymbolicFluxNode({
              environment: binding.environment,
              kb: binding.kb,
              goal: goalResolution.goal,
              options: {
                reasoner: "symbolic", recordings: input.options.recordings, offlineEngine: input.options.offlineEngine,
                mode: input.options.mode, budgetUsd: input.options.budgetUsd, judge: input.options.judge,
                retries: input.options.retries, prediction: input.options.prediction,
                ...(input.options.model !== undefined ? { model: input.options.model } : {}),
                ...(input.options.timeoutMs !== undefined ? { timeoutMs: input.options.timeoutMs } : {}),
                ...(input.options.humanness !== undefined ? { humanness: input.options.humanness } : {}),
                ...(input.options.teacherOnGap !== undefined ? { teacherOnGap: input.options.teacherOnGap } : {})
              },
              getView: async () => await binding.getView(),
              dispatch,
              ...(binding.savedReplay !== undefined ? { savedReplay: binding.savedReplay } : {}),
              onLastingPermission,
              ...(binding.verifyOffline !== undefined ? { verifyOffline: binding.verifyOffline } : {}),
              ...(binding.onSaveRecording !== undefined ? { onSaveRecording: binding.onSaveRecording } : {}),
              ...(binding.teacherPort !== undefined ? { teacherPort: binding.teacherPort } : {}),
              ...(binding.gapRecordings !== undefined ? { gapRecordings: binding.gapRecordings } : {}),
              onGapResolution,
              ...(binding.repeatGuard !== undefined ? { repeatGuard: binding.repeatGuard } : { repeatGuardConfig }),
              actScope: symbolicActScope,
              ...(binding.decideStep !== undefined ? { decideStep: binding.decideStep } : {}),
              ...(binding.onExploratoryProgress !== undefined ? { onExploratoryProgress: binding.onExploratoryProgress } : {}),
              ...(binding.clock !== undefined ? { clock: binding.clock } : {})
            });
          })
        )
      )
    )
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (activeBinding?.close !== undefined) {
      await activeBinding.close();
    }
  }

  const runCost = resolveRunCost(activeBinding, outcome);
  if (runCost.calls > 0) {
    run.tell({ type: "cost", cost: runCost, budgetUsd: run.budgetUsd ?? input.options.budgetUsd });
  }

  if (goalFailure !== undefined) {
    run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.goal_unavailable", label: "Symbolic reasoner could not resolve a structured goal.", state: "failed" });
    return {
      result: buildBaseResult({
        run, status: "failed", path: "explored", verdict: { label: "unverified" }, endedAt: context.now(),
        cost: runCost,
        offline: notStartedOffline(offlineSettings, "The run did not start because no structured symbolic goal could be resolved."),
        endingCode: "run_failed", endingCause: safePersonText(goalFailure)
      }),
      judgeDigest
    };
  }

  if (outcome === undefined || stoppedDuringRun) {
    return {
      result: buildBaseResult({
        run, status: "stopped", path: outcome?.path ?? "explored", verdict: { label: "unverified" }, endedAt: context.now(),
        cost: runCost,
        offline: mapOfflineOutcome(outcome?.offline, offlineSettings, false),
        ...(run.stoppedByPerson ? { resumeHandle } : {})
      }),
      judgeDigest
    };
  }

  emitOfflineEvent(run, outcome.offline);
  const offline = mapOfflineOutcome(outcome.offline, offlineSettings, true);
  const mapped = await mapSymbolicOutcomeToResult({
    run, on, spec, strippedInputs: input.strippedInputs, outcome, cost: runCost, offline, resumeHandle, endedAt: context.now(),
    goal: resolvedGoal, environment: activeBinding?.environment, kb: activeBinding?.kb
  });
  const pin = await fluxNodeRunPin({ run, registered: input.registered, pins: context.pins, pinned: input.pinned, path: mapped.path, mode: input.options.mode });
  return { result: pin ? { ...mapped, pinned: pin } : mapped, judgeDigest };
}

function createScopedLastingPermissionPort(given: {
  readonly permittedSet: ReadonlySet<AutomationStudioActionConsequence>;
  readonly hasAnyActGrant: boolean;
  readonly confirmActsAtStart: boolean;
  readonly hostPermission: SymbolicLastingPermissionPort | undefined;
}): SymbolicLastingPermissionPort {
  return async (request) => {
    if (request.lastingClass === "lasting") {
      if (!given.hasAnyActGrant) {
        return { allowed: false, waitForPerson: true, reason: `Lasting action "${request.action}" is outside this FluxNode's scope.acts grant.` };
      }
      if (given.hostPermission !== undefined) return await given.hostPermission(request);
      return { allowed: false, waitForPerson: true, reason: `Lasting action "${request.action}" requires explicit permission before dispatch.` };
    }
    const grantedByScope = FLUXNODE_ACT_CONSEQUENCES[request.lastingClass].every((consequence) => given.permittedSet.has(consequence));
    if (!grantedByScope) {
      return { allowed: false, waitForPerson: true, reason: `Lasting action "${request.action}" (${request.lastingClass}) is outside this FluxNode's scope.acts grant.` };
    }
    if (given.hostPermission !== undefined) return await given.hostPermission(request);
    if (given.confirmActsAtStart) {
      return { allowed: false, waitForPerson: true, reason: `Lasting action "${request.action}" (${request.lastingClass}) requires confirmation before dispatch.` };
    }
    return { allowed: true };
  };
}

/** Resolves and validates the run's structured `GoalSpec` with secret inputs removed. */
export async function resolveSymbolicGoal(given: {
  readonly spec: FluxNodeSpec;
  readonly goalText: string;
  readonly strippedInputs: JsonObject;
  readonly secretNames: readonly string[];
  readonly binding: FluxNodeSymbolicRuntimeBinding;
}): Promise<{ ok: true; goal: GoalSpec } | { ok: false; cause: string }> {
  const { spec, goalText, strippedInputs, secretNames, binding } = given;
  let candidate: GoalSpec;
  if (binding.goal !== undefined) candidate = binding.goal;
  else if (spec.goalSpec !== undefined) candidate = spec.goalSpec;
  else if (binding.compileGoal !== undefined) {
    try {
      candidate = await binding.compileGoal({ goalText, inputs: structuredClone(strippedInputs), spec });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Goal compilation failed.";
      return { ok: false, cause: detail };
    }
  } else {
    try {
      const compiled = await createCachedGoalCompiler().compile({
        goal: goalText,
        ...(spec.inputs !== undefined ? { inputs: spec.inputs } : {}),
        inputValues: strippedInputs
      });
      candidate = compiled.goalSpec;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "No structured goal was supplied.";
      return { ok: false, cause: `symbolic_goal_unavailable: No native goalSpec or compileGoal port was provided and deterministic goal compilation did not match (${detail}).` };
    }
  }

  const parsed = goalSpecSchema.safeParse(candidate);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join(".") || "goalSpec"}: ${issue.message}`).join("; ");
    return { ok: false, cause: `symbolic_goal_invalid: ${detail}` };
  }
  return { ok: true, goal: attachNonSecretInputBindings(parsed.data, strippedInputs, new Set(secretNames)) };
}

function attachNonSecretInputBindings(goal: GoalSpec, strippedInputs: JsonObject, secretNames: ReadonlySet<string>): GoalSpec {
  const mergedBindings: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(strippedInputs)) {
    if (!secretNames.has(key)) mergedBindings[key] = structuredClone(value);
  }
  if (goal.inputBindings !== undefined) {
    for (const [key, value] of Object.entries(goal.inputBindings)) {
      if (!secretNames.has(key)) mergedBindings[key] = structuredClone(value);
    }
  }
  const base = { ...goal };
  delete base.inputBindings;
  const withBindings: GoalSpec = Object.keys(mergedBindings).length > 0 ? { ...base, inputBindings: mergedBindings } : base;
  return stripNestedGoalSecrets(withBindings, secretNames);
}

function stripSecretsFromGoal(goal: GoalSpec, secretNames: ReadonlySet<string>): GoalSpec {
  const base = { ...goal };
  if (goal.inputBindings !== undefined) {
    const filtered: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(goal.inputBindings)) {
      if (!secretNames.has(key)) filtered[key] = structuredClone(value);
    }
    if (Object.keys(filtered).length > 0) base.inputBindings = filtered;
    else delete base.inputBindings;
  }
  return stripNestedGoalSecrets(base, secretNames);
}

function stripNestedGoalSecrets(goal: GoalSpec, secretNames: ReadonlySet<string>): GoalSpec {
  if (goal.kind === "sequence") return { ...goal, steps: goal.steps.map((step) => stripSecretsFromGoal(step, secretNames)) };
  if (goal.kind === "any_of") return { ...goal, alternatives: goal.alternatives.map((alt) => stripSecretsFromGoal(alt, secretNames)) };
  if (goal.kind === "for_each") {
    return {
      ...goal,
      source: stripSecretsFromGoal(goal.source, secretNames) as ExtractDataGoalSpec,
      itemGoal: stripSecretsFromGoal(goal.itemGoal, secretNames)
    };
  }
  return goal;
}

async function mapSymbolicOutcomeToResult(given: {
  readonly run: FluxNodeRun;
  readonly on: FluxNodeRegisteredSpec;
  readonly spec: FluxNodeSpec;
  readonly strippedInputs: JsonObject;
  readonly outcome: SymbolicFluxNodeRunOutcome;
  readonly cost: FluxNodeCost;
  readonly offline: FluxNodeRunOffline;
  readonly resumeHandle: string;
  readonly endedAt: number;
  readonly goal?: GoalSpec | undefined;
  readonly environment?: Environment | undefined;
  readonly kb?: CompiledKnowledgeBase | undefined;
}): Promise<FluxNodeRunResult> {
  const { run, on, spec, outcome, cost, offline, resumeHandle, endedAt } = given;

  if (outcome.offline.status === "failed" || outcome.endingCode === "offline_engine_failed") {
    const cause = outcome.offline.status === "failed" ? outcome.offline.reason : outcome.reason ?? "The offline engine could not verify the symbolic recordings.";
    run.tell({ type: "step", flowId: on.flowId, stepId: FLUXNODE_OFFLINE_ENGINE_FAILED, label: "This run failed because the offline engine could not verify its symbolic recordings.", state: "failed" });
    return buildBaseResult({ run, status: "failed", path: outcome.path, verdict: { label: "unverified" }, endedAt, cost, offline, endingCode: "offline_engine_failed", endingCause: safePersonText(cause) });
  }

  if (outcome.status === "achieved") {
    const rawOutputs = shapeSymbolicOutputs(outcome.dataReturned, {
      goal: given.goal, finalView: outcome.finalView, environment: given.environment, kb: given.kb, inputBindings: given.strippedInputs, sourceDataEndIndex: outcome.sourceDataEndIndex
    });
    const fitsDeclaredType = spec.outputs === undefined || (rawOutputs !== undefined && validateJsonValue(spec.outputs, rawOutputs).length === 0);
    const outputs = fitsDeclaredType ? rawOutputs : undefined;
    const outputsType = outputs !== undefined && spec.outputs === undefined ? fluxNodeInferredType(outputs) : undefined;

    if (spec.hasCheck) {
      const answer = await run.waitFor({ type: "check_needed", eventId: run.nextEventId(), outputs: outputs ?? null, inputs: structuredClone(given.strippedInputs) });
      if (answer?.type !== "check_answer") {
        run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.run", label: run.stopRequested ? "Symbolic run stopped before its check answered." : "Symbolic run check gave no answer.", state: "failed" });
        return buildBaseResult({
          run, status: "stopped", path: outcome.path, verdict: { label: "unverified" }, endedAt, cost, offline,
          ...(outputs !== undefined ? { outputs } : {}), ...(outputsType !== undefined ? { outputsType } : {}),
          ...(run.stoppedByPerson ? { resumeHandle } : {})
        });
      }
      if (!answer.pass) {
        const reason = safePersonText(answer.reason ?? "The program's check did not pass the symbolic result.");
        run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.run", label: "Symbolic run result was rejected by the check.", state: "failed" });
        return buildBaseResult({
          run, status: "failed", path: outcome.path, verdict: { label: "refuted", by: "check", reason }, endedAt, cost, offline,
          ...(outputs !== undefined ? { outputs } : {}), ...(outputsType !== undefined ? { outputsType } : {}),
          endingCode: "run_failed", endingCause: reason
        });
      }
      run.tell({ type: "step", flowId: on.flowId, stepId: "symbolic.run", label: "Symbolic run achieved its goal and passed the check.", state: "succeeded" });
      return buildBaseResult({
        run, status: "achieved", path: outcome.path, verdict: { label: "confirmed", by: "check" }, endedAt, cost, offline,
        ...(outputs !== undefined ? { outputs } : {}), ...(outputsType !== undefined ? { outputsType } : {})
      });
    }

    const verdict: FluxNodeVerdict = spec.outputs !== undefined && outputs !== undefined ? { label: "confirmed", by: "type" } : { label: "unverified" };
    run.tell({
      type: "step", flowId: on.flowId, stepId: "symbolic.run",
      label: cost.calls === 0 ? "Symbolic run achieved its goal with zero model calls." : `Symbolic run achieved its goal (${cost.calls} hybrid model call${cost.calls === 1 ? "" : "s"}).`,
      state: "succeeded"
    });
    return buildBaseResult({
      run, status: "achieved", path: outcome.path, verdict, endedAt, cost, offline,
      ...(outputs !== undefined ? { outputs } : {}), ...(outputsType !== undefined ? { outputsType } : {})
    });
  }

  if (outcome.status === "waiting_for_person" || outcome.status === "knowledge_gap") {
    const isGapPause = outcome.status === "knowledge_gap" || outcome.gap !== undefined;
    const waitText = outcome.reason ?? outcome.gap?.summary ?? (isGapPause ? "The symbolic engine reached a knowledge gap and needs guidance to continue." : "The symbolic engine needs your OK before continuing.");
    run.tell({
      type: "step", flowId: on.flowId,
      stepId: isGapPause ? "symbolic.knowledge_gap" : "symbolic.waiting",
      label: safeShortText(isGapPause ? "Symbolic run paused at a knowledge gap." : "Symbolic run waiting for permission."),
      state: "failed"
    });
    return buildBaseResult({
      run, status: "waiting_for_person", path: outcome.path, verdict: { label: "unverified" }, endedAt, cost, offline,
      resumeHandle, waitingFor: safePersonText(waitText), waitingReason: "person"
    });
  }

  const failureDetail = safePersonText(`${outcome.endingCode}: ${outcome.reason ?? "Symbolic run could not complete."}`);
  run.tell({ type: "step", flowId: on.flowId, stepId: safeStepId(`symbolic.${outcome.endingCode}`), label: safeShortText(`Symbolic run failed: ${outcome.endingCode}`), state: "failed" });
  return buildBaseResult({ run, status: "failed", path: outcome.path, verdict: { label: "unverified" }, endedAt, cost, offline, endingCode: "run_failed", endingCause: failureDetail });
}

function shapeSymbolicOutputs(
  dataReturned: readonly JsonValue[],
  context?: {
    readonly goal?: GoalSpec | undefined;
    readonly finalView?: EnvironmentView | undefined;
    readonly environment?: Environment | undefined;
    readonly kb?: CompiledKnowledgeBase | undefined;
    readonly inputBindings?: JsonObject | undefined;
    readonly sourceDataEndIndex?: number | undefined;
  }
): JsonValue | undefined {
  const needsVm =
    context?.finalView !== undefined &&
    context.environment !== undefined &&
    context.kb !== undefined &&
    context.goal !== undefined &&
    context.goal.kind !== "achieve_facts";
  const workingMemory = needsVm
    ? ingestEnvironmentView({
        environment: context.environment!,
        view: context.finalView!,
        lexicon: context.kb!.lexicon,
        groundText: (input) => groundAttributeText({ nodeId: input.nodeId, attribute: input.attribute, text: input.text, lexicon: input.lexicon ?? context.kb!.lexicon, stepIndex: input.stepIndex, observedAtMs: input.observedAtMs })
      })
    : undefined;
  return shapeSymbolicRunOutputs(dataReturned, {
    goal: context?.goal,
    workingMemory,
    kb: context?.kb,
    inputBindings: context?.inputBindings,
    sourceDataEndIndex: context?.sourceDataEndIndex
  });
}

function emitOfflineEvent(run: FluxNodeRun, gate: SymbolicOfflineGateOutcome): void {
  if (gate.status === "verified") {
    run.tell({
      type: "offline", phase: "ended", scope: "after_draft",
      outcome: { verdict: "passed", passed: gate.checkedRecordings, failed: 0, notCovered: 0 },
      note: safePersonText(gate.summary ?? `All ${String(gate.checkedRecordings)} symbolic recordings passed.`)
    });
    return;
  }
  if (gate.status === "failed") {
    run.tell({
      type: "offline", phase: "ended", scope: "after_draft",
      outcome: { verdict: "failed", passed: 0, failed: 1, notCovered: 0 },
      note: safePersonText(gate.reason)
    });
    return;
  }
  run.tell({ type: "offline", phase: "ended", scope: "after_draft", note: safePersonText(gate.reason) });
}

function notStartedOffline(settings: AutomationStudioOfflineSettingsResolved, note: string): FluxNodeRunOffline {
  return { ran: false, passed: 0, failed: 0, notCovered: 0, note, settings: cloneOfflineSettings(settings) };
}

function mapOfflineOutcome(gate: SymbolicOfflineGateOutcome | undefined, settings: AutomationStudioOfflineSettingsResolved, started: boolean): FluxNodeRunOffline {
  const clonedSettings = cloneOfflineSettings(settings);
  if (gate === undefined) {
    return {
      ran: false, passed: 0, failed: 0, notCovered: 0,
      note: started ? "The offline engine did not run before symbolic execution ended." : "The run did not start symbolic execution, so the offline engine had nothing to check.",
      settings: clonedSettings
    };
  }
  if (gate.status === "verified") {
    return {
      ran: true, verdict: "Every recording passed.", passed: gate.checkedRecordings, failed: 0, notCovered: 0,
      ...(gate.summary !== undefined ? { note: safePersonText(gate.summary) } : {}), settings: clonedSettings
    };
  }
  if (gate.status === "failed") {
    return { ran: true, verdict: "Some recordings failed.", passed: 0, failed: 1, notCovered: 0, note: safePersonText(gate.reason), settings: clonedSettings };
  }
  return { ran: false, passed: 0, failed: 0, notCovered: 0, note: safePersonText(gate.reason), settings: clonedSettings };
}

function resolveRunCost(
  binding: FluxNodeSymbolicRuntimeBinding | undefined,
  outcome: SymbolicFluxNodeRunOutcome | undefined
): FluxNodeCost {
  if (binding?.getLlmCost !== undefined) {
    const tracked = binding.getLlmCost();
    return {
      calls: Math.max(0, Math.trunc(tracked.calls)),
      tokens: Math.max(0, Math.trunc(tracked.tokens)),
      usd: Number.isFinite(tracked.usd) && tracked.usd >= 0 ? tracked.usd : 0
    };
  }
  if (outcome !== undefined && outcome.llmCalls > 0) {
    return { calls: outcome.llmCalls, tokens: 0, usd: 0 };
  }
  return { ...ZERO_COST };
}

function buildBaseResult(given: {
  readonly run: FluxNodeRun;
  readonly status: FluxNodeRunStatus;
  readonly path: FluxNodeRunResult["path"];
  readonly verdict: FluxNodeVerdict;
  readonly endedAt: number;
  readonly cost?: FluxNodeCost | undefined;
  readonly offline: FluxNodeRunOffline;
  readonly outputs?: JsonValue | undefined;
  readonly outputsType?: FluxNodeRunResult["outputsType"];
  readonly resumeHandle?: string | undefined;
  readonly waitingFor?: string | undefined;
  readonly waitingReason?: FluxNodeRunResult["waitingReason"];
  readonly endingCode?: FluxNodeRunEndingCode | undefined;
  readonly endingCause?: string | undefined;
}): FluxNodeRunResult {
  const { run } = given;
  const endedAt = Math.max(run.startedAt, given.endedAt);
  const cost = given.cost ?? ZERO_COST;
  return {
    runId: run.runId, name: run.target.name, specHash: run.target.specHash, flowId: run.target.flowId, flowPath: run.target.flowPath,
    status: given.status,
    ...(given.outputs !== undefined ? { outputs: given.outputs } : {}),
    ...(given.outputsType !== undefined ? { outputsType: given.outputsType } : {}),
    verdict: given.verdict, path: given.path, cost: { calls: cost.calls, tokens: cost.tokens, usd: cost.usd },
    timings: { startedAt: run.startedAt, endedAt, durationMs: Math.max(0, endedAt - run.startedAt) },
    ...(given.resumeHandle !== undefined ? { resumeHandle: given.resumeHandle } : {}),
    ...(given.waitingFor !== undefined ? { waitingFor: given.waitingFor } : {}),
    ...(given.waitingReason !== undefined ? { waitingReason: given.waitingReason } : {}),
    ...(given.endingCode !== undefined ? { endingCode: given.endingCode } : {}),
    ...(given.endingCause !== undefined ? { endingCause: given.endingCause } : {}),
    projectId: run.target.projectId,
    ...(run.carried.correlationId !== undefined ? { correlationId: run.carried.correlationId } : {}),
    ...(run.overridesDigest !== undefined ? { overridesDigest: run.overridesDigest } : {}),
    offline: given.offline,
    ...(run.settings !== undefined ? { settings: structuredClone(run.settings) } : {})
  };
}

function cloneOfflineSettings(settings: AutomationStudioOfflineSettingsResolved): AutomationStudioOfflineSettingsResolved {
  return { recordings: { ...settings.recordings }, offlineEngine: { ...settings.offlineEngine } };
}

function safePersonText(text: string): string {
  const cleaned = [...text.replace(NO_CONTROL, " ").trim()].slice(0, MAX_PERSON_TEXT).join("");
  return cleaned || "The symbolic run stopped without additional details.";
}

function safeShortText(text: string): string {
  const cleaned = [...text.replace(NO_CONTROL, " ").trim()].slice(0, MAX_SHORT_TEXT).join("");
  return cleaned || "Symbolic step";
}

function safeStepId(raw: string): string {
  let cleaned = raw.replace(SAFE_STEP_ID_CHARS, ".");
  while (cleaned.length > 0 && !fluxNodeFieldSchemas.id.safeParse(cleaned).success) {
    cleaned = cleaned.slice(0, cleaned.length - 1);
  }
  return cleaned || "symbolic.step";
}
