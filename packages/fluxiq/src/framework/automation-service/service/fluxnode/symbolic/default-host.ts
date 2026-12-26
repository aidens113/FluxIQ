// Reusable production host for FluxNode runs with `reasoner: "symbolic"`.
// Mounts a live `LayeredModelDatabase` (`.fxkm` zero-copy mmap) or a pre-compiled
// `CompiledKnowledgeBase`, accelerates decisions via Rust `createFxkmRuntimeSession`
// with automatic fallback to `decideNextSymbolicStep`, compiles and offline-verifies
// exploration recordings with zero stubs, and persists compiled Flows for native-speed
// `replayCompiledSymbolicFlow` replay with 0 reasoning decisions and 0 model calls.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ContrastiveProofTree, ContrastiveRunnerUp, GoalSpec, KnowledgeGap, RuleProvenance, ScoreBreakdown, ScoreContribution } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams, environmentViewWithoutSecrets, type Environment, type EnvironmentActions, type EnvironmentNode, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { fluxNodeSecretInputs } from "@fluxiq/contracts/fluxnode";
import type { FxkmDecodedBreakdown } from "@fluxiq/fxkm";
import { compileKnowledgeBase, compilePlainEnglishGoal, compilePlainEnglishGoalAsync, compileSymbolicTraceToFlow, computeViewStateDiff, createCachedGoalCompiler, createSymbolicStepIdentityRecord, createWorkingMemoryGroundingCache, decideNextSymbolicStep, groundAttributeText, ingestEnvironmentView, replayCompiledSymbolicFlow, runStratifiedInference, verifyCompiledFlowOffline, type CompiledKnowledgeBase, type CompiledSymbolicFlow, type ExploratoryProgressSample, type GoalTranslator, type InferenceState, type KnowledgeGapResolution, type KnowledgeGapTeacherPort, type OfflineFlowRecording, type ResolveSymbolicStepInput, type SymbolicActScope, type SymbolicActionDispatchPort, type SymbolicActionDispatchRequest, type SymbolicDecision, type SymbolicFlowDispatchCall, type SymbolicFluxNodeTraceRecording, type SymbolicLastingClass, type SymbolicLastingPermissionPort, type SymbolicOfflineVerificationResult, type SymbolicRecordedStep, type SymbolicRepeatGuardConfig, type SymbolicReplayResult, type WorkingMemoryGroundingCache, type WorkingMemoryState } from "../../../../../runtime/connections/index.ts";
import { createFxkmKbQueryProvider, createFxkmRuntimeSession, openLayeredModelDatabase, type FxkmRuntimeDecision, type FxkmRuntimeSessionBridge, type LayeredModelDatabase, type OpenLayeredModelDatabaseInput } from "../../../../persistence/automation/connections/model-db/index.ts";
import { FLUXNODE_ACT_CONSEQUENCES } from "../act-consequences.ts";
import { buildFieldAliasKb, buildTriggeredFallbackKb, clearFallbackKbCache, collectActiveInputBindings, type FallbackKbCache } from "./default-host-fallback.ts";
import { createExploratoryProgressHandler, learnToL25FromRecordings, type GuidedDemoStepInput } from "./default-host-learning.ts";
import { createSymbolicGoalTranslatorAdapter } from "./goal-translator-adapter.ts";
import { resolveSymbolicGoal, type FluxNodeSymbolicGoalTranslationInfo, type FluxNodeSymbolicRuntimeBinding, type FluxNodeSymbolicRuntimePort, type FluxNodeSymbolicRuntimeRequest } from "./symbolic-run.ts";
import { createSymbolicLlmCostLedger, createSymbolicTeacherAdapter, type SymbolicLlmCompleter } from "./teacher-adapter.ts";

const EMPTY_KB: CompiledKnowledgeBase = compileKnowledgeBase([]);
const FX10K_SCALE = 10_000;
const RUST_ACTION_MASK_BITS = 64;
const RUST_FORMULA_VERSION = "fxkm-v1";
const FALLBACK_STEP_CACHE_MAX_VIEWS = 8;
const FALLBACK_STEP_CACHE_MAX_BINDINGS = 4;
const FALLBACK_GROUNDING_CACHE_MAX_LEXICONS = 4;
const CAUSAL_DIFF_PREDICATES = new Set(["appeared_node", "disappeared_node", "changed_attr"]);
const kbUsesCausalDiffCache = new WeakMap<CompiledKnowledgeBase, boolean>();
type CachedGroundedWmEntry = {
  groundedWm: WorkingMemoryState;
  hadStructuralDiff: boolean;
  dataReturnedKey: string;
  readonly infByBindings: Map<string, InferenceState>;
};
function kbUsesCausalDiff(kb: CompiledKnowledgeBase): boolean {
  const cached = kbUsesCausalDiffCache.get(kb);
  if (cached !== undefined) return cached;
  const uses = kb.factRules.some((r) => r.when.some((c) => CAUSAL_DIFF_PREDICATES.has(c.atom.predicate)));
  kbUsesCausalDiffCache.set(kb, uses);
  return uses;
}
function restrictViewToWorkingMemory(view: EnvironmentView, wm: WorkingMemoryState): EnvironmentView {
  if (wm.nodes.size === 0) return view;
  const allowed = new Set<string>();
  for (const nodeId of wm.nodes.keys()) {
    const ref = wm.resolveRef(nodeId);
    if (ref !== undefined) allowed.add(ref);
  }
  if (allowed.size === 0) return view;
  let droppedAny = false;
  let retainedAny = false;
  const filterNodes = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] => {
    const out: EnvironmentNode[] = [];
    for (const node of nodes) {
      if (node.hidden === true) continue;
      const children = node.children !== undefined && node.children.length > 0 ? filterNodes(node.children) : undefined;
      if (!allowed.has(node.ref)) {
        droppedAny = true;
        if (children !== undefined) out.push(...children);
        continue;
      }
      retainedAny = true;
      const next = children !== node.children && children !== undefined
        ? (children.length > 0 ? { ...node, children } : { ref: node.ref, attributes: node.attributes, ...(node.secret !== undefined ? { secret: node.secret } : {}), ...(node.actions !== undefined ? { actions: node.actions } : {}) })
        : node;
      out.push(next);
    }
    return out;
  };
  const nodes = filterNodes(view.nodes);
  return droppedAny && retainedAny ? { ...view, nodes } : view;
}

function lruSet<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}
function hasStructuralDiff(diff: WorkingMemoryState["diffFromPrevious"]): boolean {
  return diff !== undefined && (diff.nodesAdded.length > 0 || diff.nodesRemoved.length > 0 || diff.attrsChanged.length > 0 || diff.contextChanged.length > 0);
}
const ZERO_PROVENANCE: RuleProvenance = Object.freeze({
  supportCount: 0, distinctContextCount: 0, logicalCounterexampleCount: 0, environmentFaultCount: 0,
  specificity: 0, recencyMs: 0, linguisticMatchStrength: 0, supportIds: [], logicalCounterexampleIds: []
});

/** Key identifying a persisted compiled symbolic Flow across runs. */
export type SymbolicCompiledFlowStoreKey = { readonly flowId: string; readonly environmentId: string; readonly goalId: string };

/** Persistence port for verified `CompiledSymbolicFlow` records. */
export type SymbolicCompiledFlowStore = {
  readonly get: (key: SymbolicCompiledFlowStoreKey) => Promise<CompiledSymbolicFlow | undefined> | CompiledSymbolicFlow | undefined;
  readonly set: (key: SymbolicCompiledFlowStoreKey, flow: CompiledSymbolicFlow) => Promise<void> | void;
  readonly delete?: (key: SymbolicCompiledFlowStoreKey) => Promise<void> | void;
};

/** Which symbolic execution path ran. */
export type FluxNodeSymbolicEngineKind = "rust_fxkm" | "ts_reference" | "compiled_flow_replay" | "compiled_flow_verifier";

/** Structured engine selection, fallback, and verification log entry. */
export type FluxNodeSymbolicEngineLog = {
  readonly event: "engine_selected" | "fallback" | "replay_fallback" | "verify_offline" | "l25_learned";
  readonly engine: FluxNodeSymbolicEngineKind;
  readonly flowId: string;
  readonly environmentId: string;
  readonly goalId?: string | undefined;
  readonly reason?: string | undefined;
  readonly ok?: boolean | undefined;
  readonly stepsExecuted?: number | undefined;
  readonly stepsVerified?: number | undefined;
  readonly reasoningDecisions?: number | undefined;
  readonly rulesLearned?: number | undefined;
  readonly rulesPromoted?: number | undefined;
  readonly ruleIds?: readonly string[] | undefined;
};

/** Per-request environment and live I/O ports resolved by the host embedding FluxIQ. */
export type SymbolicHostSessionPorts = {
  readonly environment: Environment;
  readonly getView: () => Promise<EnvironmentView> | EnvironmentView;
  readonly dispatch: SymbolicActionDispatchPort;
  readonly goal?: GoalSpec | undefined;
  readonly compileGoal?: FluxNodeSymbolicRuntimeBinding["compileGoal"];
  readonly goalTranslator?: GoalTranslator | undefined;
  readonly teacherPort?: KnowledgeGapTeacherPort | undefined;
  readonly llmCompleter?: SymbolicLlmCompleter | undefined;
  readonly gapRecordings?: readonly SymbolicFluxNodeTraceRecording[] | undefined;
  readonly onGapResolution?: ((resolution: KnowledgeGapResolution) => void | Promise<void>) | undefined;
  readonly kb?: CompiledKnowledgeBase | undefined;
  readonly modelDb?: LayeredModelDatabase | undefined;
  readonly onLastingPermission?: SymbolicLastingPermissionPort | undefined;
  readonly onSaveRecording?: (recordings: readonly SymbolicFluxNodeTraceRecording[]) => Promise<void> | void;
  readonly repeatGuardConfig?: SymbolicRepeatGuardConfig | undefined;
  readonly actScope?: SymbolicActScope | undefined;
  readonly enableL25Learning?: boolean | undefined;
  readonly clock?: (() => number) | undefined;
};

/** Options accepted by `createFluxNodeSymbolicHost`. */
export type CreateFluxNodeSymbolicHostOptions = {
  readonly modelDb?: LayeredModelDatabase | undefined;
  readonly modelDbPaths?: OpenLayeredModelDatabaseInput | undefined;
  readonly kb?: CompiledKnowledgeBase | undefined;
  readonly flowStore?: SymbolicCompiledFlowStore | undefined;
  readonly resolveEnvironment: (request: FluxNodeSymbolicRuntimeRequest) => Promise<SymbolicHostSessionPorts> | SymbolicHostSessionPorts;
  readonly enableSpeculative?: boolean | undefined;
  readonly warmHotSet?: boolean | undefined;
  readonly onEngineLog?: ((entry: FluxNodeSymbolicEngineLog) => void) | undefined;
  readonly onEncodedDelta?: ((bytes: Uint8Array) => void) | undefined;
  readonly onSaveRecording?: (request: FluxNodeSymbolicRuntimeRequest, recordings: readonly SymbolicFluxNodeTraceRecording[]) => Promise<void> | void;
  readonly onLastingPermission?: SymbolicLastingPermissionPort | undefined;
  readonly llmCompleter?: SymbolicLlmCompleter | undefined;
  readonly goalTranslator?: GoalTranslator | undefined;
  readonly teacherPort?: KnowledgeGapTeacherPort | undefined;
  readonly teacherMaxTokens?: number | undefined;
  readonly goalMaxTokens?: number | undefined;
  readonly enableL25Learning?: boolean | undefined;
  readonly clock?: (() => number) | undefined;
};

/** Reusable `FluxNodeSymbolicRuntimePort` with lifecycle cleanup and flow-store access. */
export type FluxNodeSymbolicHost = FluxNodeSymbolicRuntimePort & {
  readonly flowStore: SymbolicCompiledFlowStore;
  readonly close: () => Promise<void>;
};

function flowStoreKeyString(key: SymbolicCompiledFlowStoreKey): string {
  return JSON.stringify([key.flowId, key.environmentId, key.goalId]);
}

/** Creates an isolated in-memory `SymbolicCompiledFlowStore` keyed by `flowId`, `environmentId`, and `goalId`. */
export function createMemorySymbolicCompiledFlowStore(): SymbolicCompiledFlowStore {
  const entries = new Map<string, CompiledSymbolicFlow>();
  return {
    get: (key) => {
      const found = entries.get(flowStoreKeyString(key));
      return found !== undefined ? structuredClone(found) : undefined;
    },
    set: (key, flow) => { entries.set(flowStoreKeyString(key), structuredClone(flow)); },
    delete: (key) => { entries.delete(flowStoreKeyString(key)); }
  };
}
function defaultEngineLogger(entry: FluxNodeSymbolicEngineLog): void {
  if (entry.event === "fallback" || entry.event === "replay_fallback") console.warn("[fluxnode:symbolic]", JSON.stringify(entry));
  else console.debug("[fluxnode:symbolic]", JSON.stringify(entry));
}
function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (!Array.isArray(value)) {
    if (value === null || typeof value !== "object") return undefined;
    const record: Record<string, string> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v !== "string") return undefined;
      record[k] = v;
    }
    return record;
  }
  const strings = value.filter((item): item is string => typeof item === "string");
  return strings.length === value.length ? strings : undefined;
}
function toAttributeMap(attributes: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const out: EnvironmentNodeAttributeMap = {};
  for (const [k, v] of Object.entries(attributes)) {
    const converted = toAttributeValue(v);
    if (converted !== undefined) out[k] = converted;
  }
  return out;
}

function findGoalRustParityGap(goal: GoalSpec): string | undefined {
  if (goal.kind === "for_each") return 'Goal uses kind "for_each", which is evaluated by the TS reference planner.';
  if (goal.kind === "extract_data") {
    if (goal.fromPattern !== undefined) return "Goal uses extract_data.fromPattern, which is evaluated by the TS reference planner.";
    if (goal.filter !== undefined) return "Goal uses extract_data.filter, which is evaluated by the TS reference planner.";
    const ext = goal.extraction;
    if (ext !== undefined) for (const key of ["batchLimit", "rowLimit", "dedupeBy", "optionalFields", "minFieldCoverage", "sort", "sourceHint", "preserveOrder"] as const) {
      if (ext[key] !== undefined) return `Goal uses extract_data.extraction.${key}, which is evaluated by the TS reference planner.`;
    }
    return undefined;
  }
  if (goal.kind === "sequence") {
    if (goal.latchCompleted === true) return "Goal uses latched sequence (latchCompleted: true), which is evaluated by the TS reference planner.";
    for (const step of goal.steps) {
      const nested = findGoalRustParityGap(step);
      if (nested !== undefined) return nested;
    }
    return undefined;
  }
  if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) {
      const nested = findGoalRustParityGap(alt);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

function findRustParityGap(environment: Environment, goal: GoalSpec): string | undefined {
  if (Object.keys(environment.actions).length > RUST_ACTION_MASK_BITS) {
    return "Environment declares more than 64 actions (exceeds FXKD 64-bit actionMask).";
  }
  return findGoalRustParityGap(goal);
}

function breakdownContributions(breakdown: FxkmDecodedBreakdown): ScoreContribution[] {
  const pairs: readonly (readonly [string, bigint])[] = [
    ["layer", breakdown.layerFx10k], ["evidence_grade", breakdown.evidenceGradeFx10k],
    ["support", breakdown.supportFx10k], ["distinct_context", breakdown.distinctContextFx10k],
    ["specificity", breakdown.specificityFx10k], ["freshness", breakdown.freshnessFx10k],
    ["linguistic_match", breakdown.linguisticMatchFx10k], ["logical_counterexample", breakdown.logicalCounterexampleFx10k]
  ];
  return pairs.map(([dimension, val]) => {
    const num = Number(val) / FX10K_SCALE;
    return { dimension, rawValue: num, weight: 1, contribution: num };
  });
}

function makeGoalGap(stepIndex: number, snapshotId: string, proofIdHash: number | bigint, decidedAtMs: number, cycleDetected: boolean, proofTreeId: string, candidateRuleIds: string[]): KnowledgeGap {
  return { id: `gap_${String(stepIndex)}_${proofIdHash.toString(16)}`, kind: cycleDetected ? "precondition_blocked" : "unknown_action_effect", stepIndex, snapshotId, detectedAtMs: decidedAtMs, summary: cycleDetected ? "Rust FXKM runtime detected a cycle with no safe unvisited action." : "Rust FXKM runtime found no eligible rule matching the current view.", proofTreeId, candidateRuleIds };
}
function mapFxkmDecisionToSymbolic(dec: FxkmRuntimeDecision, stepInput: ResolveSymbolicStepInput, modelDigest: string, goal: GoalSpec): SymbolicDecision {
  const decidedAtMs = stepInput.nowMs ?? stepInput.workingMemory.observedAtMs;
  const stepIndex = stepInput.workingMemory.stepIndex;
  const snapshotId = stepInput.workingMemory.snapshotId;
  const goalId = goal.id ?? goal.kind;
  const proofTreeId = `fxkm_${String(stepIndex)}_${dec.proofIdHash.toString(16)}`;
  const winnerRuleId = dec.action?.ruleId || "fxkm.rule";
  const scoreBreakdown: ScoreBreakdown | undefined = dec.action !== undefined ? { formulaVersion: RUST_FORMULA_VERSION, layer: dec.action.ruleLayer, evidenceGrade: dec.action.ruleGrade, totalScore: dec.totalScore, tieBreakerId: winnerRuleId, contributions: breakdownContributions(dec.breakdown), provenance: ZERO_PROVENANCE } : undefined;
  const runnerUps: ContrastiveRunnerUp[] = dec.runnerUps.map((runner) => ({ ruleId: runner.ruleId || `fxkm.rule.${String(runner.ruleIdx)}`, ruleKind: "transition", layer: dec.action?.ruleLayer ?? "l1_global", evidenceGrade: dec.action?.ruleGrade ?? "hypothesis", reason: runner.reason, ...(runner.detail.length > 0 ? { detail: runner.detail } : {}) }));
  const proofTree: ContrastiveProofTree = { id: proofTreeId, snapshotId, modelDigest, stepIndex, decidedAtMs, goalId, ...(dec.action !== undefined && scoreBreakdown !== undefined ? { winner: { ruleId: winnerRuleId, ruleKind: dec.action.ruleKind, layer: dec.action.ruleLayer, evidenceGrade: dec.action.ruleGrade, bindings: {}, scoreBreakdown, action: { action: dec.action.action, ...(dec.action.targetNodeId !== undefined ? { target: { kind: "nodeId" as const, nodeId: dec.action.targetNodeId } } : {}) } }, scoreBreakdown } : {}), derivation: [], runnerUps };
  if (dec.status === "achieved") return { status: "achieved", goalEvaluation: { truth: "true", details: "Goal satisfied by Rust FXKM runtime." }, proofTree };
  if (dec.status === "refuted") return { status: "refuted", goalEvaluation: { truth: "false", details: "Goal refuted by Rust FXKM runtime." }, proofTree };
  if (dec.status === "act" && dec.action !== undefined) {
    return { status: "act", goalEvaluation: { truth: "unknown", details: "Goal unresolved; Rust FXKM selected next action." }, action: { action: dec.action.action, ...(dec.action.targetNodeId !== undefined ? { targetNodeId: dec.action.targetNodeId } : {}), params: dec.action.params, safety: dec.action.safety, requiresPermission: dec.requiresPermission, actionKey: dec.action.actionKey }, requiresPermission: dec.requiresPermission, ...(dec.cycleDetected ? { cycleDetected: true } : {}), proofTree };
  }
  const gap = makeGoalGap(stepIndex, snapshotId, dec.proofIdHash, decidedAtMs, Boolean(dec.cycleDetected), proofTreeId, runnerUps.map((r) => r.ruleId));
  return { status: "knowledge_gap", goalEvaluation: { truth: dec.goalTruth, details: gap.summary }, ...(dec.cycleDetected ? { cycleDetected: true } : {}), proofTree, gap };
}

function buildStepsAndRecordings(environment: Environment, recordings: readonly SymbolicFluxNodeTraceRecording[]): { ok: true; steps: SymbolicRecordedStep[]; offlineRecording: OfflineFlowRecording } | { ok: false; reason: string; failedStepIndex?: number } {
  const steps: SymbolicRecordedStep[] = [];
  const views: EnvironmentView[] = [];
  const dataReturnedByStep: Record<number, JsonValue> = {};

  for (let i = 0; i < recordings.length; i += 1) {
    const rec = recordings[i]!;
    if (rec.stepIndex !== i) {
      return { ok: false, failedStepIndex: rec.stepIndex, reason: `recording_order_mismatch: Expected stepIndex ${String(i)} at position ${String(i)}, found ${String(rec.stepIndex)}.` };
    }
    if (i === 0) views.push(rec.beforeView);
    else {
      const prev = recordings[i - 1]!;
      const rehashedBefore = ingestEnvironmentView({ environment, view: rec.beforeView, viewSequence: i }).stateSignature;
      const rehashedPrevAfter = ingestEnvironmentView({ environment, view: prev.afterView, viewSequence: i - 1 }).stateSignature;
      if (rec.beforeStateSignature !== prev.afterStateSignature || rehashedBefore !== rehashedPrevAfter) {
        return { ok: false, failedStepIndex: i, reason: `recording_continuity_mismatch: Step ${String(i)} before view does not match step ${String(i - 1)} after view.` };
      }
    }
    views.push(rec.afterView);
    if (rec.dispatchResult.data !== undefined) dataReturnedByStep[i] = rec.dispatchResult.data;

    const targetIdentityRecord = rec.action.targetNodeId !== undefined && rec.action.targetNodeAttributes !== undefined
      ? createSymbolicStepIdentityRecord(environment, { ref: "", attributes: toAttributeMap(rec.action.targetNodeAttributes) })
      : undefined;
    const actionDef = Object.hasOwn(environment.actions, rec.action.action) ? environment.actions[rec.action.action] : undefined;
    const targetParamName = targetIdentityRecord !== undefined ? (actionDef !== undefined ? (environmentActionNodeParams(actionDef)[0] ?? "target") : "target") : undefined;
    steps.push({ stepIndex: i, action: rec.action.action, ...(targetIdentityRecord !== undefined ? { targetIdentityRecord } : {}), ...(targetParamName !== undefined ? { targetParamName } : {}), paramsWithoutSecrets: rec.action.params, safety: rec.action.safety, expectedDiff: rec.diff, beforeViewSignature: rec.beforeStateSignature, afterViewSignature: rec.afterStateSignature });
  }
  return { ok: true, steps, offlineRecording: { recordingId: "fluxnode_symbolic_recording", views, ...(Object.keys(dataReturnedByStep).length > 0 ? { dataReturnedByStep } : {}) } };
}

function isLastingCompiledStep<A extends EnvironmentActions>(environment: Environment<A>, step: SymbolicRecordedStep): boolean {
  const actionDef = Object.hasOwn(environment.actions, step.action) ? environment.actions[step.action] : undefined;
  return step.safety === "lasting" || actionDef?.lasting !== undefined;
}

async function authorizeSavedReplayLastingSteps(given: {
  readonly flow: CompiledSymbolicFlow; readonly environment: Environment;
  readonly request: FluxNodeSymbolicRuntimeRequest; readonly hostPermission: SymbolicLastingPermissionPort | undefined;
}): Promise<{ ok: true; allowLasting: boolean } | { ok: false; reason: string }> {
  const lastingSteps = given.flow.steps.filter((step) => isLastingCompiledStep(given.environment, step));
  if (lastingSteps.length === 0) return { ok: true, allowLasting: false };
  const permittedSet = new Set(given.request.permittedConsequences);
  const hasAnyActGrant = given.request.permittedActs.length > 0;
  for (const step of lastingSteps) {
    const actionDef = Object.hasOwn(given.environment.actions, step.action) ? given.environment.actions[step.action] : undefined;
    const lastingClass: SymbolicLastingClass = actionDef?.lasting ?? "lasting";
    const grantedByScope = lastingClass === "lasting"
      ? hasAnyActGrant
      : FLUXNODE_ACT_CONSEQUENCES[lastingClass].every((consequence) => permittedSet.has(consequence));
    if (!grantedByScope) return { ok: false, reason: `Lasting action "${step.action}" (${lastingClass}) is outside this FluxNode's scope.acts grant.` };
    if (given.hostPermission !== undefined) {
      const verdict = await given.hostPermission({ environmentId: given.environment.id, action: step.action, lastingClass, targetIdentity: JSON.stringify(step.targetIdentityRecord?.attributes ?? {}), params: step.paramsWithoutSecrets, safety: "lasting" });
      if (!verdict.allowed) return { ok: false, reason: verdict.reason ?? `Lasting action "${step.action}" requires explicit permission before replay.` };
      continue;
    }
    if (lastingClass === "lasting" || given.request.confirmActsAtStart === true) {
      return { ok: false, reason: `Lasting action "${step.action}" requires confirmation before replay.` };
    }
  }
  return { ok: true, allowLasting: true };
}

/**
 * Builds a reusable production `FluxNodeSymbolicRuntimePort` combining:
 * - Live `LayeredModelDatabase` (`.fxkm`) or pre-compiled `CompiledKnowledgeBase`,
 * - Sub-1ms Rust `createFxkmRuntimeSession` acceleration with transparent TS fallback,
 * - Real `compileSymbolicTraceToFlow` + `verifyCompiledFlowOffline` offline gate,
 * - Real persisted compiled Flow storage and native-speed `replayCompiledSymbolicFlow` replay.
 */
export function createFluxNodeSymbolicHost(options: CreateFluxNodeSymbolicHostOptions): FluxNodeSymbolicHost {
  const flowStore = options.flowStore ?? createMemorySymbolicCompiledFlowStore();
  const log = options.onEngineLog ?? defaultEngineLogger;
  const runTranslatorScope = new AsyncLocalStorage<GoalTranslator>();
  const hostGoalCompiler = createCachedGoalCompiler({
    translator: async (translationReq) => {
      const activeTranslator = runTranslatorScope.getStore();
      if (activeTranslator === undefined) {
        throw new Error("symbolic_goal_translator_unavailable: No active goal translator in scope.");
      }
      return await activeTranslator(translationReq);
    }
  });
  let openedDb: LayeredModelDatabase | undefined;
  let openingDb: Promise<LayeredModelDatabase> | undefined;

  async function ensureOpenedDb(): Promise<LayeredModelDatabase | undefined> {
    if (options.modelDb !== undefined) return options.modelDb;
    if (options.modelDbPaths === undefined) return undefined;
    if (openedDb !== undefined) return openedDb;
    if (openingDb === undefined) {
      openingDb = openLayeredModelDatabase(options.modelDbPaths).then((db) => {
        openedDb = db;
        return db;
      });
    }
    return await openingDb;
  }

  return {
    flowStore,
    async close(): Promise<void> {
      if (openingDb !== undefined && openedDb === undefined) {
        try { await openingDb; } catch { /* best-effort: ignore failed database open during shutdown */ }
      }
      if (openedDb !== undefined) {
        const dbToClose = openedDb;
        openedDb = undefined;
        openingDb = undefined;
        await dbToClose.close();
      }
    },

    async prepare(request: FluxNodeSymbolicRuntimeRequest): Promise<FluxNodeSymbolicRuntimeBinding> {
      const ports = await options.resolveEnvironment(request);
      const { environment } = ports;
      const activeDb = ports.modelDb ?? (await ensureOpenedDb());
      const callerKb = ports.kb ?? options.kb;
      if (activeDb === undefined && callerKb === undefined) {
        throw new Error("symbolic_host.knowledge_source_required: Provide modelDb, modelDbPaths, or kb.");
      }

      const secretNames = fluxNodeSecretInputs(request.spec.inputs).names;
      const nonSecretInputNames = Object.keys(request.inputs);
      const costLedger = createSymbolicLlmCostLedger(request.budgetUsd ?? request.options.budgetUsd);
      const activeCompleter = ports.llmCompleter ?? request.llmCompleter ?? options.llmCompleter;
      const goalTranslatorAdapter = ports.goalTranslator === undefined && options.goalTranslator === undefined && activeCompleter !== undefined
        ? createSymbolicGoalTranslatorAdapter({ completer: activeCompleter, ledger: costLedger, ...(options.goalMaxTokens !== undefined ? { maxTokens: options.goalMaxTokens } : {}) })
        : undefined;
      const teacherAdapter = ports.teacherPort === undefined && options.teacherPort === undefined && activeCompleter !== undefined
        ? createSymbolicTeacherAdapter({ completer: activeCompleter, ledger: costLedger, ...(options.teacherMaxTokens !== undefined ? { maxTokens: options.teacherMaxTokens } : {}) })
        : undefined;
      const activeGoalTranslator = ports.goalTranslator ?? options.goalTranslator ?? goalTranslatorAdapter?.translator;
      const activeTeacherPort = ports.teacherPort ?? options.teacherPort ?? teacherAdapter?.port;
      let goalTranslation: FluxNodeSymbolicGoalTranslationInfo | undefined;
      const effectiveCompileGoal: FluxNodeSymbolicRuntimeBinding["compileGoal"] = async (compileReq) => {
        const symbolicCompiled = activeDb !== undefined
          ? await compilePlainEnglishGoalAsync({
              text: compileReq.goalText,
              kbProvider: createFxkmKbQueryProvider(activeDb),
              environment,
              inputValues: compileReq.inputs
            })
          : compilePlainEnglishGoal({
              text: compileReq.goalText,
              kb: callerKb ?? EMPTY_KB,
              inputValues: compileReq.inputs
            });
        if (symbolicCompiled.ok) return symbolicCompiled.goal;
        const llmEligible = symbolicCompiled.code === "ambiguous" || symbolicCompiled.code === "unsupported_intent";
        if (llmEligible && activeGoalTranslator !== undefined) {
          const compiled = await runTranslatorScope.run(activeGoalTranslator, async () =>
            await hostGoalCompiler.compile({
              goal: compileReq.goalText,
              ...(compileReq.spec.inputs !== undefined ? { inputs: compileReq.spec.inputs } : {}),
              inputValues: compileReq.inputs
            })
          );
          if (compiled.source === "translator" || compiled.source === "cache") {
            goalTranslation = {
              source: compiled.source,
              cacheHit: compiled.cacheHit,
              goalHash: compiled.goalHash,
              cost: costLedger.totals()
            };
          }
          return compiled.goalSpec;
        }
        if (llmEligible && ports.compileGoal !== undefined) return await ports.compileGoal(compileReq);
        throw new Error(`symbolic_goal_compile_failed (${symbolicCompiled.code}): ${symbolicCompiled.reason}`);
      };
      const goalResolution = await resolveSymbolicGoal({
        spec: request.spec, goalText: request.goalText, strippedInputs: request.inputs, secretNames,
        binding: {
          environment, kb: callerKb ?? EMPTY_KB,
          ...(ports.goal !== undefined ? { goal: ports.goal } : {}),
          compileGoal: effectiveCompileGoal,
          getView: ports.getView, dispatch: ports.dispatch
        }
      });

      const resolvedGoal = goalResolution.ok ? goalResolution.goal : undefined;
      const goalId = resolvedGoal !== undefined ? (resolvedGoal.id ?? resolvedGoal.kind) : undefined;
      const flowKey: SymbolicCompiledFlowStoreKey | undefined = goalId !== undefined ? { flowId: request.flowId, environmentId: environment.id, goalId } : undefined;
      const modelDigest = activeDb !== undefined ? (await activeDb.getStats()).combinedDigest : (callerKb?.modelDigest ?? EMPTY_KB.modelDigest);
      const hostPermission = ports.onLastingPermission ?? options.onLastingPermission;
      const clock = ports.clock ?? options.clock;

      let latestCleanView: EnvironmentView | undefined;
      let latestDataReturned: JsonValue | undefined;
      let previousFallbackWm: WorkingMemoryState | undefined;
      let lastVerifiedFlow: CompiledSymbolicFlow | undefined;
      const baseKb: CompiledKnowledgeBase = callerKb ?? (activeDb !== undefined ? buildFieldAliasKb(activeDb.getNativeStore(), environment) : EMPTY_KB);
      let fxkmSession: FxkmRuntimeSessionBridge | undefined;
      let rustDisabled = false;
      let rustLogged = false;
      let tsLogged = false;
      let recordedHistoryCount = 0;
      let pendingActionKey: string | undefined;
      const fallbackKbCache: FallbackKbCache = {};
      const fallbackStepCache = new Map<string, CachedGroundedWmEntry>();
      const fallbackGroundingCaches = new Map<string, WorkingMemoryGroundingCache>();
      const clearGroundingCaches = (): void => {
        for (const cache of fallbackGroundingCaches.values()) cache.clear();
        fallbackGroundingCaches.clear();
      };
      const clearFallbackCaches = (): void => {
        clearFallbackKbCache(fallbackKbCache);
        fallbackStepCache.clear();
        clearGroundingCaches();
      };
      const l25LearningEnabled = (ports.enableL25Learning ?? options.enableL25Learning) !== false;
      const teacherResolutions = new Map<string, Extract<KnowledgeGapResolution, { readonly status: "resolved"; readonly source: "teacher" }>>();
      const wrappedTeacherPort: KnowledgeGapTeacherPort | undefined = activeTeacherPort !== undefined
        ? {
            proposeResolution: async (req) => {
              const res = await activeTeacherPort.proposeResolution(req);
              clearFallbackCaches();
              return res;
            }
          }
        : undefined;
      const wrappedOnGapResolution = l25LearningEnabled || ports.onGapResolution !== undefined
        ? async (resolution: KnowledgeGapResolution): Promise<void> => {
            if (l25LearningEnabled && resolution.status === "resolved" && resolution.source === "teacher") {
              teacherResolutions.set(`${resolution.request.snapshotId}\u0000${String(resolution.request.stepIndex)}\u0000${resolution.actionKey}`, resolution);
            }
            clearFallbackCaches();
            await ports.onGapResolution?.(resolution);
          }
        : undefined;

      const wrappedGetView = async (): Promise<EnvironmentView> => {
        const view = await ports.getView();
        latestCleanView = environmentViewWithoutSecrets(view);
        return view;
      };
      const wrappedDispatch: SymbolicActionDispatchPort = async (dispatchReq: SymbolicActionDispatchRequest) => {
        const result = await ports.dispatch(dispatchReq);
        latestCleanView = result.view !== undefined ? environmentViewWithoutSecrets(result.view) : undefined;
        if (result.data !== undefined) latestDataReturned = result.data;
        return result;
      };
      const replayDispatch = async (call: SymbolicFlowDispatchCall) => {
        const actionDef = Object.hasOwn(environment.actions, call.action) ? environment.actions[call.action] : undefined;
        const nodeParamKey = actionDef !== undefined ? (environmentActionNodeParams(actionDef)[0] ?? "target") : "target";
        const primaryRef = Object.hasOwn(call.params, nodeParamKey) ? call.params[nodeParamKey] : undefined;
        const targetRef = typeof primaryRef === "string" ? primaryRef : (typeof call.params.target === "string" ? call.params.target : undefined);
        const result = await wrappedDispatch({ action: call.action, params: call.params, ...(targetRef !== undefined ? { targetRef } : {}), safety: call.safety });
        return { ok: result.ok, ...(result.view !== undefined ? { view: result.view } : {}), ...(result.data !== undefined ? { data: result.data } : {}), ...(result.error !== undefined ? { error: result.error } : {}) };
      };

      const savedFlow = request.options.mode !== "explore" && flowKey !== undefined ? await flowStore.get(flowKey) : undefined;
      const savedReplay = savedFlow !== undefined && flowKey !== undefined
        ? {
            replay: async (): Promise<SymbolicReplayResult> => {
              const permCheck = await authorizeSavedReplayLastingSteps({ flow: savedFlow, environment, request, hostPermission });
              if (!permCheck.ok) return { ok: false, needsRepair: false, reason: permCheck.reason };
              const replayed = await replayCompiledSymbolicFlow({ flow: savedFlow, environment, allowLasting: permCheck.allowLasting, captureView: wrappedGetView, dispatch: replayDispatch });
              if (replayed.ok && replayed.status === "completed") {
                log({ event: "engine_selected", engine: "compiled_flow_replay", flowId: request.flowId, environmentId: environment.id, goalId: flowKey.goalId, stepsExecuted: replayed.stepsExecuted, reasoningDecisions: replayed.reasoningDecisions });
                return { ok: true, needsRepair: false, dataReturned: replayed.dataReturned, ...(replayed.finalView !== undefined ? { finalView: replayed.finalView } : {}) };
              }
              const reason = replayed.error ?? `Replay ended with status "${replayed.status}".`;
              log({ event: "replay_fallback", engine: "compiled_flow_replay", flowId: request.flowId, environmentId: environment.id, goalId: flowKey.goalId, reason });
              return { ok: false, needsRepair: replayed.status !== "permission_required", reason };
            }
          }
        : undefined;

      const decideStep = (stepInput: ResolveSymbolicStepInput): SymbolicDecision => {
        if (activeDb !== undefined && resolvedGoal !== undefined && !rustDisabled) {
          if (fxkmSession === undefined) {
            const parityGap = findRustParityGap(environment, resolvedGoal);
            if (parityGap !== undefined) {
              rustDisabled = true;
              log({ event: "fallback", engine: "ts_reference", flowId: request.flowId, environmentId: environment.id, goalId, reason: parityGap });
            } else {
              try {
                fxkmSession = createFxkmRuntimeSession({
                  store: activeDb, environment, goal: resolvedGoal,
                  ...(options.enableSpeculative !== undefined ? { enableSpeculative: options.enableSpeculative } : {}),
                  warmHotSet: options.warmHotSet ?? true
                });
                if (!rustLogged) {
                  rustLogged = true;
                  log({ event: "engine_selected", engine: "rust_fxkm", flowId: request.flowId, environmentId: environment.id, goalId });
                }
              } catch (error) {
                rustDisabled = true;
                log({ event: "fallback", engine: "ts_reference", flowId: request.flowId, environmentId: environment.id, goalId, reason: `fxkm_session_open_failed: ${error instanceof Error ? error.message : String(error)}` });
              }
            }
          }
          if (fxkmSession !== undefined && latestCleanView !== undefined) {
            try {
              const historyLen = stepInput.history?.length ?? 0;
              if (historyLen > recordedHistoryCount && pendingActionKey !== undefined) {
                fxkmSession.recordActionAttempt(pendingActionKey);
                recordedHistoryCount = historyLen;
                pendingActionKey = undefined;
              }
              const decisionView = restrictViewToWorkingMemory(latestCleanView, stepInput.workingMemory);
              const rsDecision = fxkmSession.decideStep(decisionView, {
                stepIndex: stepInput.workingMemory.stepIndex, observedAtMs: stepInput.nowMs ?? stepInput.workingMemory.observedAtMs,
                ...(latestDataReturned !== undefined ? { dataReturned: latestDataReturned } : {}),
                ...(options.onEncodedDelta !== undefined ? { onEncodedDelta: options.onEncodedDelta } : {})
              });
              pendingActionKey = rsDecision.action?.actionKey;
              return mapFxkmDecisionToSymbolic(rsDecision, stepInput, modelDigest, resolvedGoal);
            } catch (error) {
              fxkmSession.close();
              fxkmSession = undefined;
              rustDisabled = true;
              log({ event: "fallback", engine: "ts_reference", flowId: request.flowId, environmentId: environment.id, goalId, reason: `fxkm_decide_failed: ${error instanceof Error ? error.message : String(error)}` });
            }
          }
        }

        if (!tsLogged) {
          tsLogged = true;
          log({ event: "engine_selected", engine: "ts_reference", flowId: request.flowId, environmentId: environment.id, goalId });
        }
        if (callerKb !== undefined || activeDb === undefined || resolvedGoal === undefined || latestCleanView === undefined) {
          return decideNextSymbolicStep(stepInput);
        }
        const activeBindings = collectActiveInputBindings(
          stepInput.goal, stepInput.goal !== resolvedGoal ? resolvedGoal.inputBindings : undefined,
          stepInput.trackingState?.latchedStepIndices, stepInput.trackingState?.activeItemId !== undefined
        );
        const fallbackKb = buildTriggeredFallbackKb(activeDb.getNativeStore(), environment, resolvedGoal, stepInput, activeBindings, fallbackKbCache);
        const viewStateSignature = stepInput.workingMemory.stateSignature;
        const cacheKey = `${viewStateSignature}\u0000${fallbackKb.modelDigest}`;
        const activeBindingsKey = activeBindings !== undefined ? JSON.stringify(activeBindings) : "";
        const dataReturnedKey = latestDataReturned !== undefined ? JSON.stringify(latestDataReturned) : "";
        const cached = fallbackStepCache.get(cacheKey);
        const switchedViews = previousFallbackWm !== undefined && previousFallbackWm.stateSignature !== viewStateSignature;

        let groundedWm: WorkingMemoryState;
        let hadStructuralDiff: boolean;
        if (cached !== undefined) {
          const baseWm: WorkingMemoryState = {
            ...cached.groundedWm,
            stepIndex: stepInput.workingMemory.stepIndex,
            observedAtMs: stepInput.workingMemory.observedAtMs,
            snapshotId: stepInput.workingMemory.snapshotId,
            resolveRef: stepInput.workingMemory.resolveRef
          };
          if (switchedViews) {
            const diffFromPrevious = computeViewStateDiff(previousFallbackWm, baseWm, latestDataReturned, { recordedAtMs: stepInput.workingMemory.observedAtMs });
            groundedWm = { ...baseWm, diffFromPrevious };
            hadStructuralDiff = hasStructuralDiff(diffFromPrevious);
          } else if (cached.dataReturnedKey !== dataReturnedKey || cached.hadStructuralDiff) {
            groundedWm = {
              ...baseWm,
              diffFromPrevious: {
                ...(previousFallbackWm !== undefined ? { beforeSnapshotId: previousFallbackWm.snapshotId } : {}),
                afterSnapshotId: stepInput.workingMemory.snapshotId,
                nodesAdded: [], nodesRemoved: [], attrsChanged: [], contextChanged: [],
                ...(latestDataReturned !== undefined ? { dataReturned: latestDataReturned } : {}),
                recordedAtMs: stepInput.workingMemory.observedAtMs
              }
            };
            hadStructuralDiff = false;
          } else if (
            cached.groundedWm.stepIndex !== stepInput.workingMemory.stepIndex ||
            cached.groundedWm.observedAtMs !== stepInput.workingMemory.observedAtMs ||
            cached.groundedWm.resolveRef !== stepInput.workingMemory.resolveRef
          ) {
            groundedWm = baseWm;
            hadStructuralDiff = false;
          } else {
            groundedWm = cached.groundedWm;
            hadStructuralDiff = false;
          }
        } else {
          const lexiconCacheKey = fallbackKb.lexicon.map((entry) => entry.id).join("\u0000");
          const groundingCache = fallbackGroundingCaches.get(lexiconCacheKey) ?? createWorkingMemoryGroundingCache();
          lruSet(fallbackGroundingCaches, lexiconCacheKey, groundingCache, FALLBACK_GROUNDING_CACHE_MAX_LEXICONS);
          const decisionView = restrictViewToWorkingMemory(latestCleanView, stepInput.workingMemory);
          groundedWm = ingestEnvironmentView({
            environment, view: decisionView, lexicon: fallbackKb.lexicon, groundingCache,
            ...(previousFallbackWm !== undefined ? { previous: previousFallbackWm } : {}),
            ...(latestDataReturned !== undefined ? { dataReturned: latestDataReturned } : {}),
            groundText: (g) => groundAttributeText({ ...g, lexicon: fallbackKb.lexicon }),
            viewSequence: stepInput.workingMemory.stepIndex, observedAtMs: stepInput.workingMemory.observedAtMs
          });
          hadStructuralDiff = hasStructuralDiff(groundedWm.diffFromPrevious);
        }
        previousFallbackWm = groundedWm;
        const diffSensitive = kbUsesCausalDiff(fallbackKb);
        const canReuseInf = cached !== undefined && (!diffSensitive || (!hadStructuralDiff && !cached.hadStructuralDiff));
        const cachedInf = canReuseInf ? cached.infByBindings.get(activeBindingsKey) : undefined;
        const fallbackInf = cachedInf ?? runStratifiedInference({
          kb: fallbackKb, workingMemory: groundedWm,
          ...(activeBindings !== undefined ? { inputBindings: activeBindings } : {})
        });
        const entry: CachedGroundedWmEntry = cached ?? { groundedWm, hadStructuralDiff, dataReturnedKey, infByBindings: new Map() };
        if (diffSensitive && (hadStructuralDiff || cached?.hadStructuralDiff)) entry.infByBindings.clear();
        entry.groundedWm = groundedWm;
        entry.hadStructuralDiff = hadStructuralDiff;
        entry.dataReturnedKey = dataReturnedKey;
        if (!diffSensitive || !hadStructuralDiff) lruSet(entry.infByBindings, activeBindingsKey, fallbackInf, FALLBACK_STEP_CACHE_MAX_BINDINGS);
        lruSet(fallbackStepCache, cacheKey, entry, FALLBACK_STEP_CACHE_MAX_VIEWS);
        return decideNextSymbolicStep({ ...stepInput, kb: fallbackKb, workingMemory: groundedWm, inferenceState: fallbackInf });
      };

      const verifyOffline = async (recordings: readonly SymbolicFluxNodeTraceRecording[]): Promise<SymbolicOfflineVerificationResult> => {
        lastVerifiedFlow = undefined;
        if (recordings.length === 0) return { ok: false, reason: "No recordings supplied for offline verification." };
        const built = buildStepsAndRecordings(environment, recordings);
        if (!built.ok) {
          log({ event: "verify_offline", engine: "compiled_flow_verifier", ok: false, flowId: request.flowId, environmentId: environment.id, goalId, reason: built.reason });
          return { ok: false, reason: built.reason, ...(built.failedStepIndex !== undefined ? { failedStepIndex: built.failedStepIndex } : {}) };
        }
        let compiled: CompiledSymbolicFlow;
        try {
          compiled = compileSymbolicTraceToFlow({
            flowId: request.flowId, name: request.spec.name, environment, steps: built.steps,
            ...(nonSecretInputNames.length > 0 ? { inputNames: nonSecretInputNames } : {}),
            ...(secretNames.length > 0 ? { secretParamNames: secretNames } : {})
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          log({ event: "verify_offline", engine: "compiled_flow_verifier", ok: false, flowId: request.flowId, environmentId: environment.id, goalId, reason });
          return { ok: false, reason };
        }
        const verified = verifyCompiledFlowOffline({ flow: compiled, recordings: [built.offlineRecording], environment });
        if (!verified.ok) {
          const reason = verified.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
          log({ event: "verify_offline", engine: "compiled_flow_verifier", ok: false, flowId: request.flowId, environmentId: environment.id, goalId, reason });
          return { ok: false, reason, ...(verified.issues[0]?.stepIndex !== undefined ? { failedStepIndex: verified.issues[0].stepIndex } : {}) };
        }
        lastVerifiedFlow = compiled;
        log({ event: "verify_offline", engine: "compiled_flow_verifier", ok: true, flowId: request.flowId, environmentId: environment.id, goalId, stepsVerified: verified.stepsVerified });
        return { ok: true, checkedSteps: verified.stepsVerified, summary: `Verified ${String(verified.stepsVerified)} compiled symbolic steps offline (${compiled.digest.slice(0, 12)}).` };
      };

      const learningInputBindings = resolvedGoal !== undefined ? collectActiveInputBindings(resolvedGoal, request.inputs) : request.inputs;
      const onExploratoryProgress = l25LearningEnabled
        ? createExploratoryProgressHandler({ activeDb, environment, kb: callerKb ?? baseKb, flowId: request.flowId, goalId, secretInputNames: secretNames, inputBindings: learningInputBindings, onLog: log, onLearned: clearFallbackCaches, ...(clock !== undefined ? { nowMs: clock } : {}) })
        : undefined;

      const onSaveRecording = async (recordings: readonly SymbolicFluxNodeTraceRecording[]): Promise<void> => {
        if (lastVerifiedFlow !== undefined && flowKey !== undefined) await flowStore.set(flowKey, lastVerifiedFlow);
        if (lastVerifiedFlow !== undefined && l25LearningEnabled) {
          const guidedSteps: GuidedDemoStepInput[] = recordings.flatMap((rec) => {
            if (!rec.dispatchResult.ok) return [];
            const res = teacherResolutions.get(`${rec.proofTree.snapshotId}\u0000${String(rec.proofTree.stepIndex)}\u0000${rec.action.actionKey}`);
            if (res === undefined) return [];
            return [{
              beforeView: rec.beforeView, afterView: rec.afterView, proofTree: rec.proofTree, nowMs: rec.recordedAtMs,
              chosenAction: { action: rec.action.action, ...(rec.action.targetNodeId !== undefined ? { targetNodeId: rec.action.targetNodeId } : {}), ...(Object.keys(rec.action.params).length > 0 ? { params: rec.action.params } : {}) },
              source: "default_host.l25_teacher_demo",
              ...(res.rationale !== undefined ? { description: res.rationale } : {}),
              ...(rec.action.safety === "lasting" ? { minSafety: "lasting" as const } : {})
            }];
          });
          await learnToL25FromRecordings({
            activeDb, environment, kb: callerKb ?? baseKb, recordings,
            ...(guidedSteps.length > 0 ? { guidedSteps } : {}),
            flowId: request.flowId, goalId,
            secretInputNames: secretNames, inputBindings: learningInputBindings, onLog: log, onLearned: clearFallbackCaches,
            ...(clock !== undefined ? { nowMs: clock() } : {})
          });
        }
        await ports.onSaveRecording?.(recordings);
        await options.onSaveRecording?.(request, recordings);
      };

      const close = (): void => {
        if (fxkmSession !== undefined) {
          fxkmSession.close();
          fxkmSession = undefined;
        }
        teacherResolutions.clear();
        latestCleanView = undefined;
        fallbackStepCache.clear();
        clearGroundingCaches();
      };

      const binding: FluxNodeSymbolicRuntimeBinding & { readonly onExploratoryProgress?: (sample: ExploratoryProgressSample) => Promise<void> } = {
        environment, kb: baseKb,
        ...(resolvedGoal !== undefined ? { goal: resolvedGoal } : { goalResolutionError: goalResolution.ok ? "symbolic_goal_unavailable: Goal resolution produced no goal." : goalResolution.cause }),
        ...(goalTranslation !== undefined ? { goalTranslation } : {}), getView: wrappedGetView, dispatch: wrappedDispatch,
        ...(savedReplay !== undefined ? { savedReplay } : {}), verifyOffline, onSaveRecording,
        ...(onExploratoryProgress !== undefined ? { onExploratoryProgress } : {}),
        ...(hostPermission !== undefined ? { onLastingPermission: hostPermission } : {}),
        ...(wrappedTeacherPort !== undefined ? { teacherPort: wrappedTeacherPort } : {}),
        ...(ports.gapRecordings !== undefined ? { gapRecordings: ports.gapRecordings } : {}),
        ...(wrappedOnGapResolution !== undefined ? { onGapResolution: wrappedOnGapResolution } : {}),
        getLlmCost: () => costLedger.totals(), decideStep,
        ...(ports.repeatGuardConfig !== undefined ? { repeatGuardConfig: ports.repeatGuardConfig } : {}),
        ...(ports.actScope !== undefined ? { actScope: ports.actScope } : {}),
        ...(clock !== undefined ? { clock } : {}), close
      };
      return binding;
    }
  };
}
