import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { ActionSafetyLevel, ViewStateDiff } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { computeStateSignature } from "./state-diff.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "./types.ts";

const ATTR_PREFIX = "attr:";
const CTX_PREFIX = "ctx:";
const NODE_PREFIX = "node:";
const KEY_SEP = "\u0000";

export const DEFAULT_NOISE_CONFIRM_THRESHOLD = 0.7;
export const DEFAULT_NOISE_UNCONFIRM_THRESHOLD = 0.35;
export const DEFAULT_UNCHANGED_DECAY_FACTOR = 0.8;
export const DEFAULT_READ_ONLY_MUTATION_WEIGHT = 0.55;
export const DEFAULT_UNRELATED_ACTION_WEIGHT_2 = 0.4;
export const DEFAULT_UNRELATED_ACTION_WEIGHT_3 = 0.45;
export const DEFAULT_TARGETED_DECAY_FACTOR = 0.5;
export const MAX_TRACKED_CAUSAL_VARIABLES = 4096;

export type CausalVariableKind = "attribute" | "context" | "node";

export type CausalVariableRecord = {
  readonly key: string;
  readonly kind: CausalVariableKind;
  readonly nodeId?: string;
  readonly attribute?: string;
  readonly contextField?: string;
  readonly totalObserved: number;
  readonly totalMutations: number;
  readonly readOnlyObserved: number;
  readonly readOnlyMutated: number;
  readonly nonTargetedMutatingActions: readonly string[];
  readonly controllableActions: readonly string[];
  readonly noiseConfidence: number;
  readonly noiseConfirmed: boolean;
  readonly resetCount: number;
  readonly lastMutatedStep?: number;
};

export type CausalTransitionMeta = {
  readonly actionId: string;
  readonly targetNodeId?: string;
  readonly safety?: ActionSafetyLevel;
  readonly stepIndex?: number;
  readonly diff?: ViewStateDiff;
};

export type CausalVariableTrackerConfig = {
  readonly confirmThreshold?: number;
  readonly unconfirmThreshold?: number;
  readonly unchangedDecayFactor?: number;
  readonly maxTrackedVariables?: number;
};

type ActionVarStats = { observed: number; mutated: number; targetedObserved: number; targetedMutated: number };
type VarIdentity = { readonly nodeId?: string; readonly attribute?: string; readonly contextField?: string };
type MutableCausalVarEntry = VarIdentity & {
  readonly key: string;
  readonly kind: CausalVariableKind;
  totalObserved: number;
  totalMutations: number;
  readOnlyObserved: number;
  readOnlyMutated: number;
  readonly nonTargetedMutatingActions: Set<string>;
  readonly actionStats: Map<string, ActionVarStats>;
  noiseConfidence: number;
  noiseConfirmed: boolean;
  resetCount: number;
  lastMutatedStep?: number;
};

export const nodeAttrVariableKey = (nodeId: string, attribute: string): string => `${ATTR_PREFIX}${nodeId}${KEY_SEP}${attribute}`;
export const contextVariableKey = (field: string): string => `${CTX_PREFIX}${field}`;
export const nodePresenceVariableKey = (nodeId: string): string => `${NODE_PREFIX}${nodeId}`;
const cmp = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const jsonEqual = (left: JsonValue | undefined, right: JsonValue | undefined): boolean =>
  left === right || (left !== undefined && right !== undefined && serializeCanonicalJson(left) === serializeCanonicalJson(right));
const isControllableStat = (entry: MutableCausalVarEntry, s: ActionVarStats): boolean =>
  !entry.noiseConfirmed && s.mutated > 0 && (s.targetedMutated >= 1 || (s.mutated / Math.max(1, s.observed) >= 0.5 && entry.nonTargetedMutatingActions.size <= 2));

/** Deterministic SAS+-style state-variable tracker separating exogenous noise from controllable variables and frame invariants. */
export class CausalVariableTracker {
  readonly #confirmThreshold: number;
  readonly #unconfirmThreshold: number;
  readonly #unchangedDecayFactor: number;
  readonly #maxTrackedVariables: number;
  readonly #entries = new Map<string, MutableCausalVarEntry>();
  readonly #confirmedNoiseKeys = new Set<string>();
  #noiseVersion = 0;

  constructor(config: CausalVariableTrackerConfig = {}) {
    this.#confirmThreshold = config.confirmThreshold ?? DEFAULT_NOISE_CONFIRM_THRESHOLD;
    this.#unconfirmThreshold = config.unconfirmThreshold ?? DEFAULT_NOISE_UNCONFIRM_THRESHOLD;
    this.#unchangedDecayFactor = config.unchangedDecayFactor ?? DEFAULT_UNCHANGED_DECAY_FACTOR;
    this.#maxTrackedVariables = config.maxTrackedVariables ?? MAX_TRACKED_CAUSAL_VARIABLES;
  }

  get noiseVersion(): number { return this.#noiseVersion; }
  hasConfirmedNoise(): boolean { return this.#confirmedNoiseKeys.size > 0; }
  isNoiseConfirmed(variableKey: string): boolean { return this.#confirmedNoiseKeys.has(variableKey); }
  getConfirmedNoiseKeys(): readonly string[] { return [...this.#confirmedNoiseKeys].sort(cmp); }

  getVariable(variableKey: string): CausalVariableRecord | undefined {
    const entry = this.#entries.get(variableKey);
    return entry !== undefined ? this.#toRecord(entry) : undefined;
  }

  getControllableVariables(actionId: string): readonly string[] {
    const result: string[] = [];
    for (const entry of this.#entries.values()) {
      const stats = entry.actionStats.get(actionId);
      if (stats !== undefined && isControllableStat(entry, stats)) result.push(entry.key);
    }
    return result.sort(cmp);
  }

  getFrameInvariants(actionId: string, minObservations = 1): readonly string[] {
    const result: string[] = [];
    for (const entry of this.#entries.values()) {
      const stats = entry.actionStats.get(actionId);
      if (!entry.noiseConfirmed && stats !== undefined && stats.observed >= minObservations && stats.mutated === 0) {
        result.push(entry.key);
      }
    }
    return result.sort(cmp);
  }

  /** Immediately resets noise flags and suspicion counters so rare slow-changing controls are never permanently ignored. */
  recordExpectationMismatch(variableKeys?: Iterable<string>): void {
    const targets = variableKeys !== undefined ? [...variableKeys] : [...this.#entries.keys()];
    let changed = false;
    for (const key of targets) {
      const entry = this.#entries.get(key);
      if (entry === undefined) continue;
      if (entry.noiseConfirmed) {
        entry.noiseConfirmed = false;
        this.#confirmedNoiseKeys.delete(key);
        changed = true;
      }
      entry.noiseConfidence = 0;
      entry.readOnlyMutated = 0;
      entry.nonTargetedMutatingActions.clear();
      entry.resetCount += 1;
    }
    if (changed) this.#noiseVersion += 1;
  }

  recordDiffExpectationMismatch(params: { readonly diff?: ViewStateDiff; readonly targetNodeId?: string }): void {
    const keys = new Set<string>();
    if (params.diff !== undefined) {
      for (const change of params.diff.attrsChanged) keys.add(nodeAttrVariableKey(change.nodeId, change.attribute));
      for (const change of params.diff.contextChanged) keys.add(contextVariableKey(change.field));
      for (const nodeId of [...params.diff.nodesAdded, ...params.diff.nodesRemoved]) keys.add(nodePresenceVariableKey(nodeId));
    }
    if (params.targetNodeId !== undefined) {
      const attrPrefix = `${ATTR_PREFIX}${params.targetNodeId}${KEY_SEP}`;
      keys.add(nodePresenceVariableKey(params.targetNodeId));
      for (const key of this.#entries.keys()) {
        if (key.startsWith(attrPrefix)) keys.add(key);
      }
    }
    if (keys.size > 0) this.recordExpectationMismatch(keys);
  }

  observeTransition(before: WorkingMemoryState, after: WorkingMemoryState, meta: CausalTransitionMeta): void {
    const allNodeIds = [...new Set([...before.nodes.keys(), ...after.nodes.keys()])].sort(cmp);
    const churnedNodes = new Set<string>();
    for (const nodeId of allNodeIds) {
      if (before.nodes.has(nodeId) !== after.nodes.has(nodeId)) churnedNodes.add(nodeId);
    }
    // Wholesale view replacement (e.g. list <-> detail navigation) is not exogenous noise on a stable view.
    if (churnedNodes.size >= 2 && churnedNodes.size * 2 > allNodeIds.length) return;

    const isReadOnly = meta.safety === "read_only";
    const stepIndex = meta.stepIndex ?? after.stepIndex;

    const sharedNodeIds = [...after.nodes.keys()].filter((id) => before.nodes.has(id)).sort(cmp);
    for (const nodeId of sharedNodeIds) {
      const prevAttrs = before.nodes.get(nodeId)!.attributes;
      const nextAttrs = after.nodes.get(nodeId)!.attributes;
      const targeted = meta.targetNodeId === nodeId;
      for (const attribute of [...new Set([...Object.keys(prevAttrs), ...Object.keys(nextAttrs)])].sort(cmp)) {
        this.#record(nodeAttrVariableKey(nodeId, attribute), "attribute", { nodeId, attribute }, meta.actionId, targeted, isReadOnly, !jsonEqual(prevAttrs[attribute], nextAttrs[attribute]), stepIndex);
      }
    }

    for (const field of [...new Set([...Object.keys(before.context), ...Object.keys(after.context)])].sort(cmp)) {
      this.#record(contextVariableKey(field), "context", { contextField: field }, meta.actionId, false, isReadOnly, before.context[field] !== after.context[field], stepIndex);
    }

    for (const nodeId of churnedNodes) {
      this.#record(nodePresenceVariableKey(nodeId), "node", { nodeId }, meta.actionId, meta.targetNodeId === nodeId, isReadOnly, true, stepIndex);
    }
    // Decay tracked node-presence entries that remained stable on this transition.
    for (const entry of this.#entries.values()) {
      if (entry.kind === "node" && entry.nodeId !== undefined && !churnedNodes.has(entry.nodeId)) {
        this.#record(entry.key, "node", { nodeId: entry.nodeId }, meta.actionId, meta.targetNodeId === entry.nodeId, isReadOnly, false, stepIndex);
      }
    }
  }

  #getOrCreate(key: string, kind: CausalVariableKind, identity: VarIdentity): MutableCausalVarEntry {
    const existing = this.#entries.get(key);
    if (existing !== undefined) return existing;
    if (this.#entries.size >= this.#maxTrackedVariables) {
      const oldestKey = this.#entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.#entries.delete(oldestKey);
        if (this.#confirmedNoiseKeys.delete(oldestKey)) this.#noiseVersion += 1;
      }
    }
    const created: MutableCausalVarEntry = {
      key, kind, ...identity,
      totalObserved: 0, totalMutations: 0, readOnlyObserved: 0, readOnlyMutated: 0,
      nonTargetedMutatingActions: new Set<string>(), actionStats: new Map<string, ActionVarStats>(),
      noiseConfidence: 0, noiseConfirmed: false, resetCount: 0
    };
    this.#entries.set(key, created);
    return created;
  }

  #maybeUnconfirm(entry: MutableCausalVarEntry): void {
    if (entry.noiseConfirmed && entry.noiseConfidence < this.#unconfirmThreshold) {
      entry.noiseConfirmed = false;
      this.#confirmedNoiseKeys.delete(entry.key);
      this.#noiseVersion += 1;
    }
  }

  #record(
    key: string,
    kind: CausalVariableKind,
    identity: VarIdentity,
    actionId: string,
    targeted: boolean,
    isReadOnly: boolean,
    mutated: boolean,
    stepIndex: number
  ): void {
    const entry = this.#getOrCreate(key, kind, identity);
    entry.totalObserved += 1;
    if (isReadOnly) entry.readOnlyObserved += 1;
    const stats = entry.actionStats.get(actionId) ?? { observed: 0, mutated: 0, targetedObserved: 0, targetedMutated: 0 };
    entry.actionStats.set(actionId, stats);
    stats.observed += 1;
    if (targeted) stats.targetedObserved += 1;

    if (!mutated) {
      if (entry.noiseConfidence > 0) {
        entry.noiseConfidence *= this.#unchangedDecayFactor;
        this.#maybeUnconfirm(entry);
      }
      return;
    }

    entry.totalMutations += 1;
    entry.lastMutatedStep = stepIndex;
    stats.mutated += 1;
    if (targeted) stats.targetedMutated += 1;

    if (isReadOnly) {
      entry.readOnlyMutated += 1;
      entry.noiseConfidence = Math.min(1, entry.noiseConfidence + DEFAULT_READ_ONLY_MUTATION_WEIGHT);
    } else if (targeted) {
      entry.noiseConfidence *= DEFAULT_TARGETED_DECAY_FACTOR;
      this.#maybeUnconfirm(entry);
      return;
    } else {
      entry.nonTargetedMutatingActions.add(actionId);
      const distinct = entry.nonTargetedMutatingActions.size;
      const rate = entry.totalMutations / Math.max(1, entry.totalObserved);
      const readOnlyInvariant = entry.readOnlyObserved > 0 && entry.readOnlyMutated === 0;
      if (distinct === 1) entry.noiseConfidence = Math.min(1, entry.noiseConfidence + 0.15);
      else if (distinct === 2 && rate >= 0.75 && !readOnlyInvariant) entry.noiseConfidence = Math.min(1, entry.noiseConfidence + DEFAULT_UNRELATED_ACTION_WEIGHT_2);
      else if (distinct >= 3 && (!readOnlyInvariant || (distinct >= 4 && rate >= 0.8))) entry.noiseConfidence = Math.min(1, entry.noiseConfidence + DEFAULT_UNRELATED_ACTION_WEIGHT_3);
    }

    if (!entry.noiseConfirmed && entry.noiseConfidence >= this.#confirmThreshold) {
      entry.noiseConfirmed = true;
      this.#confirmedNoiseKeys.add(key);
      this.#noiseVersion += 1;
    }
  }

  #toRecord(entry: MutableCausalVarEntry): CausalVariableRecord {
    return {
      key: entry.key, kind: entry.kind,
      ...(entry.nodeId !== undefined ? { nodeId: entry.nodeId } : {}),
      ...(entry.attribute !== undefined ? { attribute: entry.attribute } : {}),
      ...(entry.contextField !== undefined ? { contextField: entry.contextField } : {}),
      totalObserved: entry.totalObserved, totalMutations: entry.totalMutations,
      readOnlyObserved: entry.readOnlyObserved, readOnlyMutated: entry.readOnlyMutated,
      nonTargetedMutatingActions: [...entry.nonTargetedMutatingActions].sort(cmp),
      controllableActions: [...entry.actionStats.entries()].filter(([, s]) => isControllableStat(entry, s)).map(([a]) => a).sort(cmp),
      noiseConfidence: entry.noiseConfidence, noiseConfirmed: entry.noiseConfirmed, resetCount: entry.resetCount,
      ...(entry.lastMutatedStep !== undefined ? { lastMutatedStep: entry.lastMutatedStep } : {})
    };
  }
}

/** Computes a deterministic state signature excluding confirmed exogenous-noise attributes, context fields, and churning nodes. */
export function computeStableStateSignature(workingMemory: WorkingMemoryState, tracker: CausalVariableTracker): string {
  if (!tracker.hasConfirmedNoise()) return workingMemory.stateSignature;
  const noiseNodes = new Set<string>();
  const noiseAttrsByNode = new Map<string, Set<string>>();
  const noiseCtx = new Set<string>();
  for (const key of tracker.getConfirmedNoiseKeys()) {
    if (key.startsWith(ATTR_PREFIX)) {
      const rest = key.slice(ATTR_PREFIX.length);
      const sep = rest.indexOf(KEY_SEP);
      if (sep <= 0) continue;
      const nodeId = rest.slice(0, sep);
      const bucket = noiseAttrsByNode.get(nodeId) ?? new Set<string>();
      bucket.add(rest.slice(sep + 1));
      noiseAttrsByNode.set(nodeId, bucket);
    } else if (key.startsWith(CTX_PREFIX)) noiseCtx.add(key.slice(CTX_PREFIX.length));
    else if (key.startsWith(NODE_PREFIX)) noiseNodes.add(key.slice(NODE_PREFIX.length));
  }
  const context: Record<string, string> = {};
  for (const key of Object.keys(workingMemory.context)) {
    if (!noiseCtx.has(key) && workingMemory.context[key] !== undefined) context[key] = workingMemory.context[key];
  }
  const nodes = new Map<string, WorkingMemoryNodeSnapshot>();
  for (const [nodeId, node] of workingMemory.nodes) {
    if (noiseNodes.has(nodeId)) continue;
    const noiseAttrs = noiseAttrsByNode.get(nodeId);
    const hasNoiseChild = noiseNodes.size > 0 && node.childIds.some((cid) => noiseNodes.has(cid));
    if (noiseAttrs === undefined && !hasNoiseChild) {
      nodes.set(nodeId, node);
      continue;
    }
    const attributes: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(node.attributes)) {
      if (noiseAttrs === undefined || !noiseAttrs.has(k)) attributes[k] = v;
    }
    nodes.set(nodeId, { ...node, childIds: hasNoiseChild ? node.childIds.filter((cid) => !noiseNodes.has(cid)) : node.childIds, attributes });
  }
  return computeStateSignature({ environmentId: workingMemory.environmentId, settled: workingMemory.settled, context, nodes });
}
