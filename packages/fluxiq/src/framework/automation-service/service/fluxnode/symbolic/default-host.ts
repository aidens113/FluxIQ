// Reusable production host for FluxNode runs with `reasoner: "symbolic"`.
// Mounts a live `LayeredModelDatabase` (`.fxkm` zero-copy mmap) or a pre-compiled
// `CompiledKnowledgeBase`, accelerates decisions via Rust `createFxkmRuntimeSession`
// with automatic fallback to `decideNextSymbolicStep`, compiles and offline-verifies
// exploration recordings with zero stubs, and persists compiled Flows for native-speed
// `replayCompiledSymbolicFlow` replay with 0 reasoning decisions and 0 model calls.

import { AsyncLocalStorage } from "node:async_hooks";
import { computeKnowledgePackDigest, type ConceptLexiconEntry, type ConnectionRule, type ContrastiveProofTree, type ContrastiveRunnerUp, type GoalSpec, type KnowledgeFact, type KnowledgeGap, type KnowledgeLayer, type KnowledgePack, type KnowledgePackDigestInput, type RuleProvenance, type ScoreBreakdown, type ScoreContribution } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { environmentViewWithoutSecrets, type Environment, type EnvironmentActions, type EnvironmentNodeAttributeMap, type EnvironmentNodeAttributeValue, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { fluxNodeSecretInputs } from "@fluxiq/contracts/fluxnode";
import type { FxkmDecodedBreakdown, NativeFxkmStore } from "@fluxiq/fxkm";
import { analyzeText, compileKnowledgeBase, compilePlainEnglishGoal, compilePlainEnglishGoalAsync, compileSymbolicTraceToFlow, createCachedGoalCompiler, createSymbolicStepIdentityRecord, decideNextSymbolicStep, groundAttributeText, ingestEnvironmentView, replayCompiledSymbolicFlow, runStratifiedInference, verifyCompiledFlowOffline, type CompiledKnowledgeBase, type CompiledSymbolicFlow, type GoalTranslator, type KnowledgeGapResolution, type KnowledgeGapTeacherPort, type OfflineFlowRecording, type ResolveSymbolicStepInput, type SymbolicActScope, type SymbolicActionDispatchPort, type SymbolicActionDispatchRequest, type SymbolicDecision, type SymbolicFlowDispatchCall, type SymbolicFluxNodeTraceRecording, type SymbolicLastingClass, type SymbolicLastingPermissionPort, type SymbolicOfflineVerificationResult, type SymbolicRecordedStep, type SymbolicRepeatGuardConfig, type SymbolicReplayResult, type WorkingMemoryState } from "../../../../../runtime/connections/index.ts";
import { createFxkmKbQueryProvider, createFxkmRuntimeSession, decodeFactFromFxkm, decodeLexiconFromFxkm, decodeRuleFromFxkm, openLayeredModelDatabase, type FxkmRuntimeDecision, type FxkmRuntimeSessionBridge, type LayeredModelDatabase, type OpenLayeredModelDatabaseInput } from "../../../../persistence/automation/connections/model-db/index.ts";
import { FLUXNODE_ACT_CONSEQUENCES } from "../act-consequences.ts";
import { createSymbolicGoalTranslatorAdapter } from "./goal-translator-adapter.ts";
import { resolveSymbolicGoal, type FluxNodeSymbolicGoalTranslationInfo, type FluxNodeSymbolicRuntimeBinding, type FluxNodeSymbolicRuntimePort, type FluxNodeSymbolicRuntimeRequest } from "./symbolic-run.ts";
import { createSymbolicLlmCostLedger, createSymbolicTeacherAdapter, type SymbolicLlmCompleter } from "./teacher-adapter.ts";

const EMPTY_KB: CompiledKnowledgeBase = compileKnowledgeBase([]);
const FX10K_SCALE = 10_000;
const RUST_ACTION_MASK_BITS = 64;
const RUST_FORMULA_VERSION = "fxkm-v1";
const LAYER_ORDER: readonly KnowledgeLayer[] = ["l1_global", "l2_environment", "l2_5_workspace", "l3_task"];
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
  readonly event: "engine_selected" | "fallback" | "replay_fallback" | "verify_offline";
  readonly engine: FluxNodeSymbolicEngineKind;
  readonly flowId: string;
  readonly environmentId: string;
  readonly goalId?: string | undefined;
  readonly reason?: string | undefined;
  readonly ok?: boolean | undefined;
  readonly stepsExecuted?: number | undefined;
  readonly stepsVerified?: number | undefined;
  readonly reasoningDecisions?: number | undefined;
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
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v !== "string") return undefined;
      record[k] = v;
    }
    return record;
  }
  return undefined;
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
    for (const step of goal.steps) { const nested = findGoalRustParityGap(step); if (nested !== undefined) return nested; }
    return undefined;
  }
  if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) { const nested = findGoalRustParityGap(alt); if (nested !== undefined) return nested; }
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

function mapFxkmDecisionToSymbolic(dec: FxkmRuntimeDecision, stepInput: ResolveSymbolicStepInput, modelDigest: string, goal: GoalSpec): SymbolicDecision {
  const decidedAtMs = stepInput.nowMs ?? stepInput.workingMemory.observedAtMs;
  const stepIndex = stepInput.workingMemory.stepIndex;
  const snapshotId = stepInput.workingMemory.snapshotId;
  const goalId = goal.id ?? goal.kind;
  const proofTreeId = `fxkm_${String(stepIndex)}_${dec.proofIdHash.toString(16)}`;
  const winnerRuleId = dec.action?.ruleId || "fxkm.rule";
  const scoreBreakdown: ScoreBreakdown | undefined = dec.action !== undefined
    ? { formulaVersion: RUST_FORMULA_VERSION, layer: dec.action.ruleLayer, evidenceGrade: dec.action.ruleGrade, totalScore: dec.totalScore, tieBreakerId: winnerRuleId, contributions: breakdownContributions(dec.breakdown), provenance: ZERO_PROVENANCE }
    : undefined;
  const runnerUps: ContrastiveRunnerUp[] = dec.runnerUps.map((runner) => ({
    ruleId: runner.ruleId || `fxkm.rule.${String(runner.ruleIdx)}`,
    ruleKind: "transition", layer: dec.action?.ruleLayer ?? "l1_global", evidenceGrade: dec.action?.ruleGrade ?? "hypothesis",
    reason: runner.reason, ...(runner.detail.length > 0 ? { detail: runner.detail } : {})
  }));
  const proofTree: ContrastiveProofTree = {
    id: proofTreeId, snapshotId, modelDigest, stepIndex, decidedAtMs, goalId,
    ...(dec.action !== undefined && scoreBreakdown !== undefined
      ? { winner: { ruleId: winnerRuleId, ruleKind: dec.action.ruleKind, layer: dec.action.ruleLayer, evidenceGrade: dec.action.ruleGrade, bindings: {}, scoreBreakdown, action: { action: dec.action.action, ...(dec.action.targetNodeId !== undefined ? { target: { kind: "nodeId" as const, nodeId: dec.action.targetNodeId } } : {}) } }, scoreBreakdown }
      : {}),
    derivation: [], runnerUps
  };

  if (dec.status === "achieved") return { status: "achieved", goalEvaluation: { truth: "true", details: "Goal satisfied by Rust FXKM runtime." }, proofTree };
  if (dec.status === "refuted") return { status: "refuted", goalEvaluation: { truth: "false", details: "Goal refuted by Rust FXKM runtime." }, proofTree };
  if (dec.status === "act" && dec.action !== undefined) {
    return {
      status: "act", goalEvaluation: { truth: "unknown", details: "Goal unresolved; Rust FXKM selected next action." },
      action: { action: dec.action.action, ...(dec.action.targetNodeId !== undefined ? { targetNodeId: dec.action.targetNodeId } : {}), params: dec.action.params, safety: dec.action.safety, requiresPermission: dec.requiresPermission, actionKey: dec.action.actionKey },
      requiresPermission: dec.requiresPermission, ...(dec.cycleDetected ? { cycleDetected: true } : {}), proofTree
    };
  }
  const gap: KnowledgeGap = {
    id: `gap_${String(stepIndex)}_${dec.proofIdHash.toString(16)}`,
    kind: dec.cycleDetected ? "precondition_blocked" : "unknown_action_effect",
    stepIndex, snapshotId, detectedAtMs: decidedAtMs,
    summary: dec.cycleDetected ? "Rust FXKM runtime detected a cycle with no safe unvisited action." : "Rust FXKM runtime found no eligible rule matching the current view.",
    proofTreeId, candidateRuleIds: runnerUps.map((r) => r.ruleId)
  };
  return { status: "knowledge_gap", goalEvaluation: { truth: dec.goalTruth, details: gap.summary }, ...(dec.cycleDetected ? { cycleDetected: true } : {}), proofTree, gap };
}

function collectGoalSeeds(goal: GoalSpec, preds: Set<string>, concepts: Set<string>): void {
  const visitAtom = (atom: { readonly predicate: string; readonly args: readonly { readonly kind: string; readonly value?: unknown }[] }): void => {
    preds.add(atom.predicate);
    for (const arg of atom.args) if (arg.kind === "literal" && typeof arg.value === "string" && arg.value.length > 0) concepts.add(arg.value);
  };
  if (goal.kind === "achieve_facts") for (const clause of goal.facts) visitAtom(clause.atom);
  else if (goal.kind === "extract_data") {
    if (goal.fromPattern !== undefined) visitAtom(goal.fromPattern);
    for (const field of goal.fields) concepts.add(field);
    if (goal.extraction?.sourceHint !== undefined) concepts.add(goal.extraction.sourceHint);
    if (goal.extraction?.sort?.field !== undefined) concepts.add(goal.extraction.sort.field);
  }
  else if (goal.kind === "sequence") for (const step of goal.steps) collectGoalSeeds(step, preds, concepts);
  else if (goal.kind === "any_of") for (const alt of goal.alternatives) collectGoalSeeds(alt, preds, concepts);
  else {
    collectGoalSeeds(goal.source, preds, concepts);
    collectGoalSeeds(goal.itemGoal, preds, concepts);
  }
  for (const clause of goal.verify ?? []) visitAtom(clause.atom);
}

function buildFieldAliasKb(store: NativeFxkmStore, environment: Environment): CompiledKnowledgeBase {
  const byLayer = new Map<KnowledgeLayer, KnowledgeFact[]>();
  for (const raw of store.lookupFacts("field_alias")) {
    const fact = decodeFactFromFxkm(raw);
    const list = byLayer.get(fact.layer) ?? [];
    list.push(fact);
    byLayer.set(fact.layer, list);
  }
  const packs: KnowledgePack[] = [];
  for (const layer of LAYER_ORDER) {
    const facts = byLayer.get(layer);
    if (facts === undefined || facts.length === 0) continue;
    const payload: KnowledgePackDigestInput = { schemaVersion: "1.0.0", id: `fxkm.field-aliases.${layer}`, version: "0.1.0", name: `FXKM Field Aliases (${layer})`, description: "L1/L2 field_alias slice for symbolic output shaping.", layer, facts, lexicon: [], rules: [] };
    packs.push({ ...payload, digest: computeKnowledgePackDigest(payload) });
  }
  return { ...compileKnowledgeBase(packs, environment), isSubtypeOf: (child, ancestor) => store.isSubtypeOf(child, ancestor) };
}

type FallbackKbCache = { fastKey?: string | undefined; triggerKey?: string | undefined; kb?: CompiledKnowledgeBase | undefined };

function collectActiveInputBindings(
  goal: GoalSpec, outerBindings?: Readonly<Record<string, JsonValue>>, latchedStepIndices?: ReadonlySet<number>, activeItemActive?: boolean
): Readonly<Record<string, JsonValue>> | undefined {
  const merged: Record<string, JsonValue> = {};
  let hasAny = false;
  const apply = (bindings: Readonly<Record<string, JsonValue>> | undefined, overwrite = true): void => {
    if (bindings === undefined) return;
    for (const [k, v] of Object.entries(bindings)) if (overwrite || !Object.hasOwn(merged, k)) { merged[k] = v; hasAny = true; }
  };
  apply(outerBindings);
  apply(goal.inputBindings);
  if (goal.kind === "sequence") {
    const activeStep = goal.steps.find((_, i) => latchedStepIndices?.has(i) !== true) ?? goal.steps[goal.steps.length - 1];
    if (activeStep !== undefined) apply(collectActiveInputBindings(activeStep));
  } else if (goal.kind === "for_each") {
    apply(collectActiveInputBindings(activeItemActive ? goal.itemGoal : goal.source));
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) apply(collectActiveInputBindings(alt), false);
  }
  return hasAny ? merged : undefined;
}

function buildTriggeredFallbackKb(
  store: NativeFxkmStore, environment: Environment, goal: GoalSpec, stepInput: ResolveSymbolicStepInput,
  activeBindings: Readonly<Record<string, JsonValue>> | undefined, cache: FallbackKbCache
): CompiledKnowledgeBase {
  const latchedKey = stepInput.trackingState?.latchedStepIndices !== undefined ? [...stepInput.trackingState.latchedStepIndices].sort((a, b) => a - b).join(",") : "";
  const factPreds = new Set<string>(stepInput.workingMemory.observationsByPredicate.keys());
  const factPredsKey = [...factPreds].sort().join(",");
  const activeGoalKey = `${goal.id ?? goal.kind}:${latchedKey}:${stepInput.trackingState?.activeItemId ?? ""}`;
  const fastKey = `${stepInput.workingMemory.stateSignature}\0${activeGoalKey}\0${activeBindings !== undefined ? JSON.stringify(activeBindings) : ""}\0${factPredsKey}`;
  if (cache.fastKey === fastKey && cache.kb !== undefined) return cache.kb;

  const goalPreds = new Set<string>();
  const concepts = new Set<string>();
  collectGoalSeeds(goal, goalPreds, concepts);
  const tokens = new Set<string>();
  const offeredActions = new Set<string>();
  for (const [name, decl] of Object.entries(environment.actions)) if (decl.offeredOn === "shown") offeredActions.add(name);
  const addText = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    if (!/\s/u.test(trimmed)) concepts.add(trimmed);
    const analyzed = analyzeText(trimmed);
    for (const tok of analyzed.tokens) { tokens.add(tok); concepts.add(tok); }
    for (const lemma of analyzed.lemmas) { tokens.add(lemma); concepts.add(lemma); }
  };
  if (activeBindings !== undefined) for (const val of Object.values(activeBindings)) if (typeof val === "string") addText(val);
  for (const node of stepInput.workingMemory.nodes.values()) {
    for (const act of node.actions) offeredActions.add(act);
    for (const val of Object.values(node.attributes)) {
      if (typeof val === "string") addText(val);
      else if (Array.isArray(val)) for (const item of val) if (typeof item === "string") addText(item);
    }
  }
  for (const val of Object.values(stepInput.workingMemory.context)) addText(val);

  const joinSorted = (set: ReadonlySet<string>): string => [...set].sort().join("\u0001");
  const triggerKey = `${joinSorted(goalPreds)}\0${factPredsKey}\0${joinSorted(offeredActions)}\0${joinSorted(tokens)}\0${joinSorted(concepts)}`;
  if (cache.triggerKey === triggerKey && cache.kb !== undefined) { cache.fastKey = fastKey; return cache.kb; }

  const lexiconMap = new Map<string, ConceptLexiconEntry>();
  if (tokens.size > 0) for (const bucket of Object.values(store.lookupLexiconByTokens([...tokens]))) {
    for (const raw of bucket) {
      const entry = decodeLexiconFromFxkm(raw);
      lexiconMap.set(entry.id, entry);
      concepts.add(entry.concept);
      for (const neg of entry.negatesConcepts ?? []) concepts.add(neg);
    }
  }
  const ruleMap = new Map<string, ConnectionRule>();
  for (const raw of store.lookupRulesByTriggers([...goalPreds], [...factPreds], [...offeredActions], [...concepts])) { const r = decodeRuleFromFxkm(raw); ruleMap.set(r.id, r); }
  const factMap = new Map<string, KnowledgeFact>();
  const addFact = (raw: Parameters<typeof decodeFactFromFxkm>[0]): KnowledgeFact => { const f = decodeFactFromFxkm(raw); factMap.set(f.id, f); return f; };
  for (const raw of store.lookupFacts("field_alias")) addFact(raw);
  const safetyConcepts = new Set<string>(offeredActions);
  for (const actionName of offeredActions) for (const raw of store.lookupFacts("action_alias", actionName)) {
    const f = addFact(raw);
    const aliased = f.args[1]?.kind === "literal" && typeof f.args[1].value === "string" ? f.args[1].value : undefined;
    if (aliased !== undefined) safetyConcepts.add(aliased);
  }
  for (const concept of safetyConcepts) for (const raw of store.lookupFacts("action_risk", concept)) addFact(raw);

  const byLayer = new Map<KnowledgeLayer, { facts: KnowledgeFact[]; lexicon: ConceptLexiconEntry[]; rules: ConnectionRule[] }>();
  const ensureLayer = (layer: KnowledgeLayer) => {
    let bucket = byLayer.get(layer);
    if (bucket === undefined) { bucket = { facts: [], lexicon: [], rules: [] }; byLayer.set(layer, bucket); }
    return bucket;
  };
  for (const fact of factMap.values()) ensureLayer(fact.layer).facts.push(fact);
  for (const lex of lexiconMap.values()) ensureLayer(lex.layer).lexicon.push(lex);
  for (const rule of ruleMap.values()) ensureLayer(rule.layer).rules.push(rule);
  const packs: KnowledgePack[] = [];
  for (const layer of LAYER_ORDER) {
    const bucket = byLayer.get(layer);
    if (bucket === undefined) continue;
    const payload: KnowledgePackDigestInput = { schemaVersion: "1.0.0", id: `fxkm.ts-fallback.${layer}`, version: "0.1.0", name: `FXKM TS Fallback (${layer})`, description: "On-demand triggered slice materialized for TS reference fallback.", layer, facts: bucket.facts, lexicon: bucket.lexicon, rules: bucket.rules };
    packs.push({ ...payload, digest: computeKnowledgePackDigest(payload) });
  }
  const result = { ...compileKnowledgeBase(packs, environment), isSubtypeOf: (child: string, ancestor: string) => store.isSubtypeOf(child, ancestor) };
  cache.fastKey = fastKey; cache.triggerKey = triggerKey; cache.kb = result;
  return result;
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
      if (rec.beforeStateSignature !== prev.afterStateSignature || rehashedBefore !== prev.afterStateSignature) {
        return { ok: false, failedStepIndex: i, reason: `recording_continuity_mismatch: Step ${String(i)} before view does not match step ${String(i - 1)} after view.` };
      }
    }
    views.push(rec.afterView);
    if (rec.dispatchResult.data !== undefined) dataReturnedByStep[i] = rec.dispatchResult.data;

    const targetIdentityRecord = rec.action.targetNodeId !== undefined && rec.action.targetNodeAttributes !== undefined
      ? createSymbolicStepIdentityRecord(environment, { ref: "", attributes: toAttributeMap(rec.action.targetNodeAttributes) })
      : undefined;
    steps.push({
      stepIndex: i, action: rec.action.action,
      ...(targetIdentityRecord !== undefined ? { targetIdentityRecord } : {}),
      paramsWithoutSecrets: rec.action.params, safety: rec.action.safety, expectedDiff: rec.diff,
      beforeViewSignature: rec.beforeStateSignature, afterViewSignature: rec.afterStateSignature
    });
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
      const verdict = await given.hostPermission({
        environmentId: given.environment.id, action: step.action, lastingClass,
        targetIdentity: JSON.stringify(step.targetIdentityRecord?.attributes ?? {}),
        params: step.paramsWithoutSecrets, safety: "lasting"
      });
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
        try {
          await openingDb;
        } catch {
          /* best-effort: ignore failed database open during shutdown */
        }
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
      const clearFallbackKbCache = (): void => { fallbackKbCache.fastKey = undefined; fallbackKbCache.triggerKey = undefined; fallbackKbCache.kb = undefined; };
      const wrappedTeacherPort: KnowledgeGapTeacherPort | undefined = activeTeacherPort !== undefined
        ? { proposeResolution: async (req) => { const res = await activeTeacherPort.proposeResolution(req); clearFallbackKbCache(); return res; } }
        : undefined;
      const wrappedOnGapResolution = ports.onGapResolution !== undefined
        ? async (resolution: KnowledgeGapResolution): Promise<void> => { clearFallbackKbCache(); await ports.onGapResolution?.(resolution); }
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
        const targetRef = typeof call.params.target === "string" ? call.params.target : undefined;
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
              const rsDecision = fxkmSession.decideStep(latestCleanView, {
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
        const groundedWm = ingestEnvironmentView({
          environment, view: latestCleanView, lexicon: fallbackKb.lexicon,
          ...(previousFallbackWm !== undefined ? { previous: previousFallbackWm } : {}),
          ...(latestDataReturned !== undefined ? { dataReturned: latestDataReturned } : {}),
          groundText: (g) => groundAttributeText({ ...g, lexicon: fallbackKb.lexicon }),
          viewSequence: stepInput.workingMemory.stepIndex, observedAtMs: stepInput.workingMemory.observedAtMs
        });
        previousFallbackWm = groundedWm;
        const fallbackInf = runStratifiedInference({
          kb: fallbackKb, workingMemory: groundedWm,
          ...(activeBindings !== undefined ? { inputBindings: activeBindings } : {})
        });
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

      const onSaveRecording = async (recordings: readonly SymbolicFluxNodeTraceRecording[]): Promise<void> => {
        if (lastVerifiedFlow !== undefined && flowKey !== undefined) await flowStore.set(flowKey, lastVerifiedFlow);
        await ports.onSaveRecording?.(recordings);
        await options.onSaveRecording?.(request, recordings);
      };

      const close = (): void => {
        if (fxkmSession !== undefined) {
          fxkmSession.close();
          fxkmSession = undefined;
        }
        latestCleanView = undefined;
      };

      return {
        environment, kb: baseKb,
        ...(resolvedGoal !== undefined ? { goal: resolvedGoal } : { goalResolutionError: goalResolution.ok ? "symbolic_goal_unavailable: Goal resolution produced no goal." : goalResolution.cause }),
        ...(goalTranslation !== undefined ? { goalTranslation } : {}),
        getView: wrappedGetView, dispatch: wrappedDispatch,
        ...(savedReplay !== undefined ? { savedReplay } : {}),
        verifyOffline, onSaveRecording,
        ...(hostPermission !== undefined ? { onLastingPermission: hostPermission } : {}),
        ...(wrappedTeacherPort !== undefined ? { teacherPort: wrappedTeacherPort } : {}),
        ...(ports.gapRecordings !== undefined ? { gapRecordings: ports.gapRecordings } : {}),
        ...(wrappedOnGapResolution !== undefined ? { onGapResolution: wrappedOnGapResolution } : {}),
        getLlmCost: () => costLedger.totals(),
        decideStep,
        ...(ports.repeatGuardConfig !== undefined ? { repeatGuardConfig: ports.repeatGuardConfig } : {}),
        ...(ports.actScope !== undefined ? { actScope: ports.actScope } : {}),
        ...(clock !== undefined ? { clock } : {}),
        close
      };
    }
  };
}
