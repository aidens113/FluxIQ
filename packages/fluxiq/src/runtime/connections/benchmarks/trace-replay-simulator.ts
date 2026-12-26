import { serializeCanonicalJson, type GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentActionNodeParams, environmentViewWithoutSecrets, withoutEnvironmentSecretValues,
  type Environment, type EnvironmentNode, type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeOptions } from "@fluxiq/contracts/fluxnode";
import {
  runSymbolicFluxNode, type SymbolicEndingCode, type SymbolicFluxNodeTraceRecording,
  type SymbolicLastingPermissionPort, type SymbolicOfflineVerifierPort,
  type SymbolicRepeatGuardConfig, type SymbolicRunStatus, type SymbolicStepDecider
} from "../adapter/index.ts";
import { compilePlainEnglishGoal } from "../goal-compiler/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../planner/index.ts";
import { createWorkingMemoryGroundingCache, ingestEnvironmentView } from "../working-memory/index.ts";

/** Current serialized schema version for `OfflineTraceBundle`. */
export const OFFLINE_TRACE_FORMAT_VERSION = 1 as const;
/** Sentinel stored when a parameter targets a secret-flagged node attribute. */
export const REDACTED_PARAM_SENTINEL = "[REDACTED]" as const;

export type OfflineRecordedTransition = {
  readonly stepIndex: number; readonly beforeStateSignature: string; readonly action: string;
  readonly targetRef?: string; readonly params: Readonly<Record<string, JsonValue>>;
  readonly redactedParamKeys?: readonly string[]; readonly ok: boolean;
  readonly afterView: EnvironmentView; readonly data?: JsonValue; readonly error?: string;
};
export type OfflineTraceBundle = {
  readonly formatVersion: typeof OFFLINE_TRACE_FORMAT_VERSION;
  readonly taskId: string; readonly environmentId: string;
  readonly goal: GoalSpec | string; readonly inputValues?: Readonly<Record<string, JsonValue>>;
  readonly initialView: EnvironmentView; readonly transitions: readonly OfflineRecordedTransition[];
  readonly recordedAtMs?: number;
};
export type BuildOfflineTraceBundleInput = {
  readonly taskId: string; readonly environmentId: string; readonly goal: GoalSpec | string;
  readonly inputValues?: Readonly<Record<string, JsonValue>>; readonly initialView?: EnvironmentView;
  readonly recordings: readonly SymbolicFluxNodeTraceRecording[]; readonly environment?: Environment;
  readonly targetRefsByStep?: Readonly<Record<number, string>>;
  readonly resolveTargetRef?: (recording: SymbolicFluxNodeTraceRecording, index: number) => string | undefined;
  readonly recordedAtMs?: number;
};
export type OfflineReplayOutcome = "achieved" | "branch_uncaptured" | "failed" | "waiting_for_person";
export type OfflineTransitionMatchMode = "exact" | "redacted_params" | "same_step_action_target";
export type OfflineBranchDivergence = {
  readonly stepIndex: number; readonly stateSignature: string; readonly action: string;
  readonly targetRef?: string; readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>; readonly ruleId?: string;
  readonly proofTreeId?: string; readonly recordedActionsAtState: readonly string[]; readonly reason: string;
};
export type OfflineMatchedStep = {
  readonly dispatchIndex: number; readonly recordedStepIndex: number;
  readonly action: string; readonly targetRef?: string; readonly matchMode: OfflineTransitionMatchMode;
};
export type OfflineReplayTaskReport = {
  readonly taskId: string; readonly environmentId: string; readonly outcome: OfflineReplayOutcome;
  readonly runStatus?: SymbolicRunStatus; readonly endingCode?: SymbolicEndingCode;
  readonly reasoningDecisions: number; readonly llmCalls: number;
  readonly matchedSteps: readonly OfflineMatchedStep[]; readonly decisionTimingsMs: readonly number[];
  readonly wallMs: number; readonly divergence?: OfflineBranchDivergence; readonly reason?: string;
};
export type ReplayOfflineTraceBundleInput = {
  readonly bundle: OfflineTraceBundle; readonly environment: Environment; readonly kb: CompiledKnowledgeBase;
  readonly options?: FluxNodeOptions; readonly decideStep?: SymbolicStepDecider;
  readonly onLastingPermission?: SymbolicLastingPermissionPort; readonly verifyOffline?: SymbolicOfflineVerifierPort;
  readonly repeatGuardConfig?: SymbolicRepeatGuardConfig; readonly clock?: () => number; readonly strictParams?: boolean;
};
export type ReplayOfflineTraceSuiteTask = ReplayOfflineTraceBundleInput;
export type ReplayOfflineTraceSuiteInput = {
  readonly tasks: readonly ReplayOfflineTraceSuiteTask[]; readonly options?: FluxNodeOptions;
  readonly decideStep?: SymbolicStepDecider; readonly onLastingPermission?: SymbolicLastingPermissionPort;
  readonly strictParams?: boolean;
};
export type OfflineReplaySuiteReport = {
  readonly totalTasks: number; readonly achieved: number; readonly branchUncaptured: number;
  readonly failed: number; readonly waitingForPerson: number;
  readonly decisionP50Ms: number; readonly decisionP95Ms: number;
  readonly wallMs: number; readonly totalLlmCalls: number; readonly tasks: readonly OfflineReplayTaskReport[];
};
export type OfflineReplaySuiteDiff = {
  readonly improvedTaskIds: readonly string[]; readonly regressedTaskIds: readonly string[];
  readonly newBranchesTaskIds: readonly string[]; readonly unchangedTaskIds: readonly string[];
  readonly addedTaskIds: readonly string[]; readonly removedTaskIds: readonly string[];
  readonly achievedDelta: number; readonly branchUncapturedDelta: number;
  readonly failedDelta: number; readonly waitingForPersonDelta: number;
  readonly decisionP50DeltaMs: number; readonly decisionP95DeltaMs: number; readonly wallDeltaMs: number;
};

type IndexedTransition = {
  readonly transition: OfflineRecordedTransition;
  readonly cleanedParams: Readonly<Record<string, JsonValue>>;
  readonly canonicalParams: string;
  readonly sanitizedAfterView: EnvironmentView;
};
class BranchUncapturedAbortError extends Error {
  readonly divergence: OfflineBranchDivergence;
  constructor(divergence: OfflineBranchDivergence) {
    super(divergence.reason);
    this.name = "BranchUncapturedAbortError";
    this.divergence = divergence;
  }
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const quantile = (sorted: readonly number[], p: number): number =>
  sorted.length === 0 ? 0 : (sorted[Math.floor((sorted.length - 1) * p)] ?? 0);

function collectVisibleNodes(nodes: readonly EnvironmentNode[], out: Map<string, EnvironmentNode>): void {
  for (const node of nodes) {
    if (node.hidden === true) continue;
    out.set(node.ref, node);
    if (node.children?.length) collectVisibleNodes(node.children, out);
  }
}
function stripTargetParams(params: Readonly<Record<string, JsonValue>>, targetRef: string | undefined, nodeParamKey: string | undefined): Record<string, JsonValue> {
  const cleaned: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(params)) {
    if (nodeParamKey !== undefined && k === nodeParamKey) continue;
    if (targetRef !== undefined && (k === "target" || k === "ref") && v === targetRef) continue;
    cleaned[k] = v;
  }
  return cleaned;
}
function sanitizeParamsForTarget(rawParams: Readonly<Record<string, JsonValue>>, targetNode: EnvironmentNode | undefined) {
  const stripped: Record<string, JsonValue> = { ...withoutEnvironmentSecretValues(structuredClone(rawParams)) };
  const secretNames = new Set(targetNode?.secret ?? []);
  if (secretNames.size === 0) return { params: stripped, redactedParamKeys: [] as string[] };
  const redactValueText = secretNames.has("value");
  const redactedParamKeys: string[] = [];
  for (const key of Object.keys(stripped)) {
    if (secretNames.has(key) || (redactValueText && (key === "text" || key === "value"))) {
      stripped[key] = REDACTED_PARAM_SENTINEL;
      redactedParamKeys.push(key);
    }
  }
  return { params: stripped, redactedParamKeys: redactedParamKeys.sort(cmp) };
}
function resolveRecordingTargetRef(
  recording: SymbolicFluxNodeTraceRecording, index: number, beforeView: EnvironmentView,
  visibleNodes: ReadonlyMap<string, EnvironmentNode>,
  groundingCache: ReturnType<typeof createWorkingMemoryGroundingCache>, input: BuildOfflineTraceBundleInput
): string | undefined {
  const explicit = input.targetRefsByStep?.[recording.stepIndex] ?? input.resolveTargetRef?.(recording, index);
  if (explicit !== undefined) return explicit;
  for (const key of ["target", "ref"] as const) {
    const raw = recording.action.params[key];
    if (typeof raw === "string" && visibleNodes.has(raw)) return raw;
  }
  if (recording.action.targetNodeId !== undefined && input.environment !== undefined) {
    const memory = ingestEnvironmentView({
      environment: input.environment, view: beforeView, lexicon: [], groundingCache,
      viewSequence: recording.stepIndex, observedAtMs: recording.recordedAtMs
    });
    const resolved = memory.resolveRef(recording.action.targetNodeId);
    if (resolved !== undefined) return resolved;
  }
  const attrs = recording.action.targetNodeAttributes;
  if (attrs === undefined) return undefined;
  const nodes = [...visibleNodes.values()];
  if (attrs.internalTag !== undefined) {
    const exact = nodes.find((n) => n.attributes.internalTag === attrs.internalTag);
    if (exact !== undefined) return exact.ref;
  }
  return nodes.find((n) => n.attributes.role === attrs.role && n.attributes.label === attrs.label)?.ref;
}

/** Builds a sanitized, JSON-serializable `OfflineTraceBundle` from live symbolic recordings. */
export function buildOfflineTraceBundleFromRecordings(input: BuildOfflineTraceBundleInput): OfflineTraceBundle {
  const rawInitial = input.initialView ?? input.recordings[0]?.beforeView;
  if (rawInitial === undefined) throw new Error(`trace_replay.empty_bundle:${input.taskId}: Provide initialView or at least one recording.`);
  const groundingCache = createWorkingMemoryGroundingCache();
  const transitions: OfflineRecordedTransition[] = input.recordings.map((recording, index) => {
    const beforeView = environmentViewWithoutSecrets(recording.beforeView);
    const visibleNodes = new Map<string, EnvironmentNode>();
    collectVisibleNodes(beforeView.nodes, visibleNodes);
    const targetRef = resolveRecordingTargetRef(recording, index, beforeView, visibleNodes, groundingCache, input);
    const { params, redactedParamKeys } = sanitizeParamsForTarget(recording.action.params, targetRef !== undefined ? visibleNodes.get(targetRef) : undefined);
    const data = recording.dispatchResult.data !== undefined ? withoutEnvironmentSecretValues(structuredClone(recording.dispatchResult.data)) : undefined;
    return {
      stepIndex: recording.stepIndex, beforeStateSignature: recording.beforeStateSignature, action: recording.action.action,
      ...(targetRef !== undefined ? { targetRef } : {}), params,
      ...(redactedParamKeys.length > 0 ? { redactedParamKeys } : {}), ok: recording.dispatchResult.ok,
      afterView: environmentViewWithoutSecrets(structuredClone(recording.afterView)),
      ...(data !== undefined ? { data } : {}), ...(recording.dispatchResult.error !== undefined ? { error: recording.dispatchResult.error } : {})
    };
  });
  return {
    formatVersion: OFFLINE_TRACE_FORMAT_VERSION, taskId: input.taskId, environmentId: input.environmentId,
    goal: structuredClone(input.goal), ...(input.inputValues !== undefined ? { inputValues: structuredClone(input.inputValues) } : {}),
    initialView: environmentViewWithoutSecrets(structuredClone(rawInitial)), transitions,
    ...(input.recordedAtMs !== undefined ? { recordedAtMs: input.recordedAtMs } : {})
  };
}

/** Parses a serialized JSON trace bundle and re-sanitizes all embedded views, params, and data. */
export function parseOfflineTraceBundle(json: string): OfflineTraceBundle {
  const parsed = JSON.parse(json) as Partial<OfflineTraceBundle>;
  if (parsed === null || typeof parsed !== "object" || parsed.formatVersion !== OFFLINE_TRACE_FORMAT_VERSION) {
    throw new Error(`trace_replay.unsupported_format_version:${String(parsed?.formatVersion)}`);
  }
  const validGoal = typeof parsed.goal === "string" || (typeof parsed.goal === "object" && parsed.goal !== null);
  if (typeof parsed.taskId !== "string" || typeof parsed.environmentId !== "string" || !validGoal || parsed.initialView === undefined || !Array.isArray(parsed.transitions)) {
    throw new Error("trace_replay.invalid_bundle_shape");
  }
  return {
    ...parsed, formatVersion: OFFLINE_TRACE_FORMAT_VERSION, taskId: parsed.taskId,
    environmentId: parsed.environmentId, goal: parsed.goal as GoalSpec | string,
    initialView: environmentViewWithoutSecrets(parsed.initialView),
    transitions: parsed.transitions.map((t) => ({
      ...t, params: { ...withoutEnvironmentSecretValues(t.params) }, afterView: environmentViewWithoutSecrets(t.afterView),
      ...(t.data !== undefined ? { data: withoutEnvironmentSecretValues(t.data) } : {})
    }))
  };
}

function resolveBundleGoal(bundle: OfflineTraceBundle, kb: CompiledKnowledgeBase) {
  if (typeof bundle.goal !== "string") {
    const inputBindings = bundle.inputValues !== undefined ? { ...(bundle.goal.inputBindings ?? {}), ...bundle.inputValues } : bundle.goal.inputBindings;
    return { ok: true as const, goal: inputBindings !== undefined ? { ...bundle.goal, inputBindings } : bundle.goal };
  }
  const compiled = compilePlainEnglishGoal({ text: bundle.goal, kb, ...(bundle.inputValues !== undefined ? { inputValues: bundle.inputValues } : {}) });
  return compiled.ok ? { ok: true as const, goal: compiled.goal } : { ok: false as const, reason: `goal_compilation_failed:${compiled.code}:${compiled.reason}` };
}

function indexBundleTransitions(bundle: OfflineTraceBundle, environment: Environment) {
  const nodeParamKeys = new Map<string, string | undefined>();
  for (const [action, def] of Object.entries(environment.actions)) nodeParamKeys.set(action, environmentActionNodeParams(def)[0]);
  const byState = new Map<string, number[]>();
  const indexed: IndexedTransition[] = bundle.transitions.map((t, idx) => {
    const cleanedParams = stripTargetParams(t.params, t.targetRef, nodeParamKeys.get(t.action));
    const list = byState.get(t.beforeStateSignature);
    if (list !== undefined) list.push(idx); else byState.set(t.beforeStateSignature, [idx]);
    return { transition: t, cleanedParams, canonicalParams: serializeCanonicalJson(cleanedParams), sanitizedAfterView: environmentViewWithoutSecrets(t.afterView) };
  });
  return { nodeParamKeys, byState, indexed };
}

function matchRecordedTransition(
  initialView: EnvironmentView, nodeParamKeys: ReadonlyMap<string, string | undefined>,
  byState: ReadonlyMap<string, readonly number[]>, indexed: readonly IndexedTransition[],
  consumed: ReadonlySet<number>, cursor: number, stateSignature: string, currentView: EnvironmentView,
  action: string, targetRef: string | undefined, reqParams: JsonObject, strictParams: boolean
): { readonly index: number; readonly entry: IndexedTransition; readonly matchMode: OfflineTransitionMatchMode } | undefined {
  const reqCleaned = stripTargetParams(reqParams, targetRef, nodeParamKeys.get(action));
  const reqCanonical = serializeCanonicalJson(reqCleaned);
  const stateIndices = byState.get(stateSignature) ?? [];
  const pick = (ids: number[]): number | undefined =>
    ids.find((i) => i >= cursor && !consumed.has(i)) ?? ids.find((i) => !consumed.has(i)) ?? ids[0];

  const exactIdx = pick(stateIndices.filter((i) => {
    const item = indexed[i]!;
    return item.transition.action === action && item.transition.targetRef === targetRef && item.canonicalParams === reqCanonical;
  }));
  if (exactIdx !== undefined) return { index: exactIdx, entry: indexed[exactIdx]!, matchMode: "exact" };

  const redactedIdx = pick(stateIndices.filter((i) => {
    const item = indexed[i]!;
    if (item.transition.action !== action || item.transition.targetRef !== targetRef || !item.transition.redactedParamKeys?.length) return false;
    const redacted = new Set(item.transition.redactedParamKeys);
    for (const key of new Set([...Object.keys(item.cleanedParams), ...Object.keys(reqCleaned)])) {
      if (redacted.has(key)) continue;
      if (Object.hasOwn(item.cleanedParams, key) !== Object.hasOwn(reqCleaned, key)) return false;
      if (serializeCanonicalJson(item.cleanedParams[key] ?? null) !== serializeCanonicalJson(reqCleaned[key] ?? null)) return false;
    }
    return true;
  }));
  if (redactedIdx !== undefined) return { index: redactedIdx, entry: indexed[redactedIdx]!, matchMode: "redacted_params" };

  if (!strictParams && cursor < indexed.length && !consumed.has(cursor)) {
    const item = indexed[cursor]!;
    if (item.transition.action === action && item.transition.targetRef === targetRef) {
      const stepBefore = cursor === 0 ? initialView : indexed[cursor - 1]!.sanitizedAfterView;
      if (item.transition.beforeStateSignature === stateSignature || serializeCanonicalJson(currentView) === serializeCanonicalJson(stepBefore)) {
        return { index: cursor, entry: item, matchMode: "same_step_action_target" };
      }
    }
  }
  return undefined;
}

/** Replays a single sanitized `OfflineTraceBundle` through `runSymbolicFluxNode` with zero LLM calls. */
export async function replayOfflineTraceBundle(input: ReplayOfflineTraceBundleInput): Promise<OfflineReplayTaskReport> {
  const startWall = performance.now();
  const { bundle, environment, kb } = input;
  const resolvedGoal = resolveBundleGoal(bundle, kb);
  if (!resolvedGoal.ok) {
    return { taskId: bundle.taskId, environmentId: bundle.environmentId, outcome: "failed", reasoningDecisions: 0, llmCalls: 0, matchedSteps: [], decisionTimingsMs: [], wallMs: performance.now() - startWall, reason: resolvedGoal.reason };
  }
  const initialView = environmentViewWithoutSecrets(bundle.initialView);
  const { nodeParamKeys, byState, indexed } = indexBundleTransitions(bundle, environment);
  const decisionTimingsMs: number[] = [];
  const matchedSteps: OfflineMatchedStep[] = [];
  const consumed = new Set<number>();
  const baseDecide = input.decideStep ?? decideNextSymbolicStep;
  const offlineEngine = input.options?.offlineEngine ?? false;
  let currentView = initialView, cursor = 0, lastSig = "";
  let lastRuleId: string | undefined, lastProofTreeId: string | undefined;

  try {
    const out = await runSymbolicFluxNode({
      environment, kb, goal: resolvedGoal.goal,
      options: { ...input.options, offlineEngine, recordings: input.options?.recordings ?? offlineEngine, teacherOnGap: "off" },
      getView: () => currentView,
      onLastingPermission: input.onLastingPermission ?? (() => ({ allowed: true })),
      ...(input.verifyOffline !== undefined ? { verifyOffline: input.verifyOffline } : {}),
      ...(input.repeatGuardConfig !== undefined ? { repeatGuardConfig: input.repeatGuardConfig } : {}),
      ...(input.clock !== undefined ? { clock: input.clock } : {}),
      decideStep: (stepInput) => {
        const t0 = performance.now();
        const decision = baseDecide(stepInput);
        decisionTimingsMs.push(performance.now() - t0);
        lastSig = stepInput.workingMemory.stateSignature;
        lastRuleId = decision.proofTree.winner?.ruleId;
        lastProofTreeId = decision.proofTree.id;
        return decision;
      },
      dispatch: (req) => {
        const matched = matchRecordedTransition(initialView, nodeParamKeys, byState, indexed, consumed, cursor, lastSig, currentView, req.action, req.targetRef, req.params, input.strictParams === true);
        if (matched === undefined) {
          const recordedActionsAtState = (byState.get(lastSig) ?? []).map((i) => {
            const t = indexed[i]!.transition;
            return t.targetRef !== undefined ? `${t.action}(${t.targetRef})` : t.action;
          });
          throw new BranchUncapturedAbortError({
            stepIndex: matchedSteps.length, stateSignature: lastSig, action: req.action,
            ...(req.targetRef !== undefined ? { targetRef: req.targetRef } : {}),
            ...(req.targetNodeId !== undefined ? { targetNodeId: req.targetNodeId } : {}),
            params: { ...withoutEnvironmentSecretValues(structuredClone(req.params)) },
            ...(lastRuleId !== undefined ? { ruleId: lastRuleId } : {}),
            ...(lastProofTreeId !== undefined ? { proofTreeId: lastProofTreeId } : {}),
            recordedActionsAtState,
            reason: `branch_uncaptured: model chose "${req.action}"${req.targetRef !== undefined ? ` on "${req.targetRef}"` : ""}${lastRuleId !== undefined ? ` (rule "${lastRuleId}")` : ""} at state "${lastSig}" (recorded: [${recordedActionsAtState.join(", ")}]).`
          });
        }
        consumed.add(matched.index);
        while (cursor < indexed.length && consumed.has(cursor)) cursor += 1;
        matchedSteps.push({ dispatchIndex: matchedSteps.length, recordedStepIndex: matched.entry.transition.stepIndex, action: req.action, ...(req.targetRef !== undefined ? { targetRef: req.targetRef } : {}), matchMode: matched.matchMode });
        currentView = matched.entry.sanitizedAfterView;
        return {
          ok: matched.entry.transition.ok, view: currentView,
          ...(matched.entry.transition.data !== undefined ? { data: structuredClone(matched.entry.transition.data) } : {}),
          ...(matched.entry.transition.error !== undefined ? { error: matched.entry.transition.error } : {})
        };
      }
    });
    const outcome: OfflineReplayOutcome = out.status === "achieved" ? "achieved" : out.status === "waiting_for_person" ? "waiting_for_person" : "failed";
    return { taskId: bundle.taskId, environmentId: bundle.environmentId, outcome, runStatus: out.status, endingCode: out.endingCode, reasoningDecisions: out.reasoningDecisions, llmCalls: out.llmCalls, matchedSteps, decisionTimingsMs, wallMs: performance.now() - startWall, ...(out.reason !== undefined ? { reason: out.reason } : {}) };
  } catch (err) {
    if (err instanceof BranchUncapturedAbortError) {
      return { taskId: bundle.taskId, environmentId: bundle.environmentId, outcome: "branch_uncaptured", reasoningDecisions: decisionTimingsMs.length, llmCalls: 0, matchedSteps, decisionTimingsMs, wallMs: performance.now() - startWall, divergence: err.divergence, reason: err.divergence.reason };
    }
    throw err;
  }
}

/** Replays a suite of sanitized offline trace bundles and aggregates outcome and latency metrics. */
export async function replayOfflineTraceSuite(input: ReplayOfflineTraceSuiteInput): Promise<OfflineReplaySuiteReport> {
  const startWall = performance.now();
  const tasks: OfflineReplayTaskReport[] = [], allTimings: number[] = [];
  let achieved = 0, branchUncaptured = 0, failed = 0, waitingForPerson = 0, totalLlmCalls = 0;
  for (const task of input.tasks) {
    const options = input.options !== undefined || task.options !== undefined ? { ...input.options, ...task.options } : undefined;
    const decideStep = task.decideStep ?? input.decideStep;
    const onLastingPermission = task.onLastingPermission ?? input.onLastingPermission;
    const strictParams = task.strictParams ?? input.strictParams;
    const report = await replayOfflineTraceBundle({
      ...task, ...(options !== undefined ? { options } : {}), ...(decideStep !== undefined ? { decideStep } : {}),
      ...(onLastingPermission !== undefined ? { onLastingPermission } : {}), ...(strictParams !== undefined ? { strictParams } : {})
    });
    tasks.push(report);
    allTimings.push(...report.decisionTimingsMs);
    totalLlmCalls += report.llmCalls;
    if (report.outcome === "achieved") achieved += 1;
    else if (report.outcome === "branch_uncaptured") branchUncaptured += 1;
    else if (report.outcome === "waiting_for_person") waitingForPerson += 1;
    else failed += 1;
  }
  allTimings.sort((a, b) => a - b);
  return { totalTasks: tasks.length, achieved, branchUncaptured, failed, waitingForPerson, decisionP50Ms: quantile(allTimings, 0.5), decisionP95Ms: quantile(allTimings, 0.95), wallMs: performance.now() - startWall, totalLlmCalls, tasks };
}

const sameDivergence = (a: OfflineBranchDivergence | undefined, b: OfflineBranchDivergence | undefined): boolean =>
  a?.action === b?.action && a?.targetRef === b?.targetRef && a?.ruleId === b?.ruleId;

/** Diffs baseline vs candidate offline replay reports for regressions, improvements, new branches, and latency deltas. */
export function diffOfflineReplayReports(baseline: OfflineReplaySuiteReport, candidate: OfflineReplaySuiteReport): OfflineReplaySuiteDiff {
  const baseById = new Map(baseline.tasks.map((t) => [t.taskId, t])), candById = new Map(candidate.tasks.map((t) => [t.taskId, t]));
  const improvedTaskIds: string[] = [], regressedTaskIds: string[] = [], newBranchesTaskIds: string[] = [];
  const unchangedTaskIds: string[] = [], addedTaskIds: string[] = [], removedTaskIds: string[] = [];
  for (const [taskId, cand] of candById) {
    const base = baseById.get(taskId);
    if (base === undefined) {
      addedTaskIds.push(taskId);
      if (cand.outcome === "branch_uncaptured") newBranchesTaskIds.push(taskId);
      continue;
    }
    const improved = base.outcome !== "achieved" && cand.outcome === "achieved";
    const regressed = base.outcome === "achieved" && cand.outcome !== "achieved";
    const newBranch = cand.outcome === "branch_uncaptured" && (base.outcome !== "branch_uncaptured" || !sameDivergence(base.divergence, cand.divergence));
    if (improved) improvedTaskIds.push(taskId);
    if (regressed) regressedTaskIds.push(taskId);
    if (newBranch) newBranchesTaskIds.push(taskId);
    if (!improved && !regressed && !newBranch && base.outcome === cand.outcome) unchangedTaskIds.push(taskId);
  }
  for (const taskId of baseById.keys()) if (!candById.has(taskId)) removedTaskIds.push(taskId);
  for (const ids of [improvedTaskIds, regressedTaskIds, newBranchesTaskIds, unchangedTaskIds, addedTaskIds, removedTaskIds]) ids.sort(cmp);
  return {
    improvedTaskIds, regressedTaskIds, newBranchesTaskIds, unchangedTaskIds, addedTaskIds, removedTaskIds,
    achievedDelta: candidate.achieved - baseline.achieved, branchUncapturedDelta: candidate.branchUncaptured - baseline.branchUncaptured,
    failedDelta: candidate.failed - baseline.failed, waitingForPersonDelta: candidate.waitingForPerson - baseline.waitingForPerson,
    decisionP50DeltaMs: candidate.decisionP50Ms - baseline.decisionP50Ms, decisionP95DeltaMs: candidate.decisionP95Ms - baseline.decisionP95Ms,
    wallDeltaMs: candidate.wallMs - baseline.wallMs
  };
}
