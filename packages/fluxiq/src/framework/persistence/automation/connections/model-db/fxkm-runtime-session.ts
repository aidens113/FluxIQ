import {
  serializeCanonicalJson,
  type EvidenceGrade,
  type GoalSpec,
  type KnowledgeLayer
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeKeyDigest,
  environmentNodeSecretNames,
  environmentViewWithoutSecrets,
  isAttributeExposedToReasoner,
  isEnvironmentNodeReference,
  type Environment,
  type EnvironmentNode,
  type EnvironmentNodeAttributeDeclaration,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  FXKD,
  FxkdDeltaEncoder,
  decodeStepDecisionFrame,
  encodeEnvironmentBin,
  encodeGoalBin,
  openFxkmSession,
  type FxkmDecisionStatus,
  type FxkmDecodedBreakdown,
  type FxkmDecodedRunnerUp,
  type FxkmDeltaAttrOp,
  type FxkmDeltaCtxOp,
  type FxkmDeltaNodeOp,
  type FxkmSafetyName,
  type FxkmRuleKind,
  type FxkmSessionStats,
  type FxkmTruthValue,
  type NativeFxkmSession,
  type NativeFxkmStore
} from "@fluxiq/fxkm";
import { mintDeterministicNodeId } from "../../../../../runtime/connections/working-memory/index.ts";
import { compareCodeUnits } from "./indexing.ts";
import type { LayeredModelDatabase } from "./types.ts";

/** Private side table ensuring client `ref` values never enter Rust wire bytes or serialized state. */
const SESSION_REF_STORE = new WeakMap<FxkmRuntimeSessionBridge, Map<string, string>>();

/** Resolved action returned by `FxkmRuntimeSessionBridge.decideStep`. */
export interface FxkmPlannedAction {
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly safety: FxkmSafetyName;
  readonly requiresPermission: boolean;
  readonly ruleId: string;
  readonly ruleLayer: KnowledgeLayer;
  readonly ruleGrade: EvidenceGrade;
  readonly ruleKind: FxkmRuleKind;
  readonly actionKey: string;
}

/** High-level decision result decoded from a single zero-copy Rust `StepDecisionFrame`. */
export interface FxkmRuntimeDecision {
  readonly status: FxkmDecisionStatus;
  readonly goalTruth: FxkmTruthValue;
  readonly requiresPermission: boolean;
  readonly cycleDetected: boolean;
  readonly unchangedShortcut: boolean;
  readonly decisionUs: number;
  readonly proofIdHash: bigint;
  readonly stateSigU64: bigint;
  readonly totalScoreFx10k: bigint;
  readonly totalScore: number;
  readonly action?: FxkmPlannedAction;
  readonly breakdown: FxkmDecodedBreakdown;
  readonly runnerUps: readonly FxkmDecodedRunnerUp[];
  readonly encodedDeltaBytes: number;
}

/** Options controlling a single `decideStep` call. */
export interface FxkmDecideStepOptions {
  readonly fullReset?: boolean;
  readonly allowLasting?: boolean;
  readonly blockLasting?: boolean;
  readonly stepIndex?: number;
  readonly observedAtMs?: number;
  readonly dataReturned?: JsonValue;
  /** Optional observer for auditing raw encoded bytes sent across `napi-rs`. */
  readonly onEncodedDelta?: (bytes: Uint8Array) => void;
}

/** Options for opening a `FxkmRuntimeSessionBridge`. */
export interface CreateFxkmRuntimeSessionOptions {
  readonly store: NativeFxkmStore | LayeredModelDatabase;
  readonly environment: Environment;
  readonly goal: GoalSpec;
  readonly enableSpeculative?: boolean;
  readonly warmHotSet?: boolean;
}

interface TrackedAttrValue {
  readonly kind: 1 | 2 | 3 | 4 | 5 | 6;
  readonly strVal?: string;
  readonly f64Val?: number;
  readonly boolVal?: boolean;
  readonly nodeRef?: number;
  readonly sig: string;
}

interface TrackedNode {
  readonly slot: number;
  readonly nodeId: string;
  readonly parentSlot: number;
  readonly actionMask: bigint;
  readonly attrs: Map<number, TrackedAttrValue>;
}

interface DiffSnapshot {
  readonly nodes: Map<string, TrackedNode>;
  readonly ctx: Map<number, string>;
  readonly nodeIdToSlot: Map<string, number>;
  readonly slotToNodeId: Map<number, string>;
  readonly nextSlot: number;
  readonly stepIndex: number;
  readonly refs: Map<string, string>;
}

/** Public handle for the incremental zero-copy Rust `FxkmRuntimeSession` bridge. */
export interface FxkmRuntimeSessionBridge {
  decideStep(view: EnvironmentView, options?: FxkmDecideStepOptions): FxkmRuntimeDecision;
  resolveClientRef(nodeId: string): string | undefined;
  checkpoint(): number;
  rollback(cp: number): void;
  recordActionAttempt(actionKey: string): void;
  setPredicateIncomplete(predicate: string, incomplete: boolean): void;
  warmHotSet(includeAllData?: boolean): number;
  getStats(): FxkmSessionStats;
  close(): void;
}

function unwrapNativeStore(store: NativeFxkmStore | LayeredModelDatabase): NativeFxkmStore {
  return "getNativeStore" in store ? store.getNativeStore() : store;
}

function cloneTrackedNode(node: TrackedNode): TrackedNode {
  return {
    slot: node.slot,
    nodeId: node.nodeId,
    parentSlot: node.parentSlot,
    actionMask: node.actionMask,
    attrs: new Map(node.attrs)
  };
}

function isAttrAllowedOnWire(decl: EnvironmentNodeAttributeDeclaration | undefined): boolean {
  return decl !== undefined && isAttributeExposedToReasoner(decl) && decl.showToModel !== false;
}

/**
 * Bridges a mounted `FxkmLayeredStore` + `Environment` + `GoalSpec` onto Rust's
 * zero-copy `FxkmSessionHandle` with strict secret stripping, `WeakMap` client `ref`
 * isolation, incremental delta diffing, and aligned `checkpoint()` / `rollback()`.
 */
export function createFxkmRuntimeSession(
  options: CreateFxkmRuntimeSessionOptions
): FxkmRuntimeSessionBridge {
  const { environment, goal } = options;
  const nativeStore = unwrapNativeStore(options.store);
  const session: NativeFxkmSession = openFxkmSession(nativeStore, {
    ...(options.enableSpeculative !== undefined
      ? { enableSpeculative: options.enableSpeculative }
      : {})
  });

  if (options.warmHotSet === true) {
    session.warmHotSet(false);
  }

  const actionNames = Object.keys(environment.actions).sort(compareCodeUnits);
  const actionIdByName = new Map<string, number>();
  const actionDefs = actionNames.map((name, idx) => {
    actionIdByName.set(name, idx);
    const decl = environment.actions[name];
    return {
      name,
      offeredOnShown: decl?.offeredOn === "shown",
      lasting: decl?.lasting !== undefined,
      returnsData: decl?.returns === "data"
    };
  });

  // Strictly register ONLY exposed (non-secret, exposeToReasoner !== false, showToModel !== false) attribute names.
  const exposedAttrNames = Object.keys(environment.attributes)
    .filter((name) => isAttrAllowedOnWire(environment.attributes[name]))
    .sort(compareCodeUnits);
  const attrIdByName = new Map<string, number>();
  exposedAttrNames.forEach((name, idx) => {
    attrIdByName.set(name, idx);
  });

  const ctxKeyByName = new Map<string, number>();
  const ctxNames: string[] = [];
  function ensureCtxKey(key: string): number {
    const existing = ctxKeyByName.get(key);
    if (existing !== undefined) return existing;
    const id = ctxNames.length;
    ctxNames.push(key);
    ctxKeyByName.set(key, id);
    return id;
  }

  const envHandle = session.registerEnvironment(
    encodeEnvironmentBin({
      envId: environment.id,
      attrVersion: 1,
      actions: actionDefs,
      attrNames: exposedAttrNames,
      ctxKeys: ctxNames
    })
  );
  const goalHandle = session.registerGoal(encodeGoalBin(goal));
  const encoder = new FxkdDeltaEncoder();

  let prevNodes = new Map<string, TrackedNode>();
  let prevCtx = new Map<number, string>();
  let nodeIdToSlot = new Map<string, number>();
  let slotToNodeId = new Map<number, string>();
  let nextSlot = 0;
  let stepCounter = 0;
  let refMap = new Map<string, string>();
  const checkpoints: DiffSnapshot[] = [];
  const baseNodeIdCache = new Map<string, { readonly baseDigest: string; readonly nodeId: string }>();
  const idFromAttrs = environment.identity.idFrom.filter(
    (name) => !isEnvironmentNodeReference(environment.attributes[name])
  );

  function buildBaseIdParts(node: EnvironmentNode): string[] {
    const parts: string[] = [environment.id];
    for (const attrName of environment.identity.idFrom) {
      const declaration = environment.attributes[attrName];
      if (isEnvironmentNodeReference(declaration)) {
        parts.push(`${attrName}:<ref>`);
        continue;
      }
      const attrValue = node.attributes[attrName];
      if (attrValue === undefined) {
        parts.push(`${attrName}:<absent>`);
        continue;
      }
      parts.push(`${attrName}=${serializeCanonicalJson(attrValue)}`);
    }
    return parts;
  }

  function buildIdCacheKey(node: EnvironmentNode): string {
    let key = "";
    for (let i = 0; i < idFromAttrs.length; i += 1) {
      const attrName = idFromAttrs[i]!;
      const val = node.attributes[attrName];
      if (val === undefined) {
        key += "u;";
      } else if (typeof val === "string") {
        key += `s${String(val.length)}:${val};`;
      } else if (typeof val === "number") {
        key += `n${Number.isFinite(val) ? String(val) : serializeCanonicalJson(val)};`;
      } else if (typeof val === "boolean") {
        key += val ? "t;" : "f;";
      } else {
        const json = serializeCanonicalJson(val);
        key += `j${String(json.length)}:${json};`;
      }
    }
    return key;
  }

  function hasAnyNodeSecret(nodes: readonly EnvironmentNode[]): boolean {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      if (environmentNodeSecretNames(node as unknown as Record<string, unknown>) !== undefined) {
        return true;
      }
      if (node.children !== undefined && node.children.length > 0 && hasAnyNodeSecret(node.children)) {
        return true;
      }
    }
    return false;
  }

  function mintCachedNodeId(
    node: EnvironmentNode,
    baseCounts: Map<string, number>,
    usedIds: Set<string>
  ): string {
    const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
    if (isSecret !== undefined) {
      return mintDeterministicNodeId(environment, node, baseCounts, usedIds);
    }
    const key = buildIdCacheKey(node);
    const cached = baseNodeIdCache.get(key);
    if (cached !== undefined && !baseCounts.has(cached.baseDigest) && !usedIds.has(cached.nodeId)) {
      baseCounts.set(cached.baseDigest, 1);
      usedIds.add(cached.nodeId);
      return cached.nodeId;
    }
    if (cached !== undefined) {
      // Duplicate idFrom or prefix collision: share the view's real baseCounts and usedIds maps.
      return mintDeterministicNodeId(environment, node, baseCounts, usedIds);
    }
    const baseDigest = environmentNodeKeyDigest(buildBaseIdParts(node));
    const prevCount = baseCounts.get(baseDigest) ?? 0;
    const minted = mintDeterministicNodeId(environment, node, baseCounts, usedIds);
    if (prevCount === 0 && minted === `n${baseDigest.slice(0, 8)}`) {
      baseNodeIdCache.set(key, { baseDigest, nodeId: minted });
    }
    return minted;
  }

  function allocSlot(nodeId: string): number {
    const existing = nodeIdToSlot.get(nodeId);
    if (existing !== undefined) return existing;
    const slot = nextSlot;
    nextSlot += 1;
    nodeIdToSlot.set(nodeId, slot);
    slotToNodeId.set(slot, nodeId);
    return slot;
  }

  function computeActionMask(node: EnvironmentNode): bigint {
    let mask = 0n;
    for (const actionName of node.actions ?? []) {
      const aid = actionIdByName.get(actionName);
      if (aid !== undefined && aid < 64) {
        mask |= 1n << BigInt(aid);
      }
    }
    return mask;
  }

  function encodeNodeAttr(
    node: EnvironmentNode,
    attrName: string,
    isSecret: ((name: string) => boolean) | undefined,
    refToSlot: ReadonlyMap<string, number>
  ): TrackedAttrValue | undefined {
    if (isSecret?.(attrName)) return undefined;
    const decl = environment.attributes[attrName];
    if (!isAttrAllowedOnWire(decl)) return undefined;
    const raw = node.attributes[attrName];
    if (raw === undefined) return undefined;

    if (isEnvironmentNodeReference(decl)) {
      if (typeof raw !== "string") return undefined;
      const refSlot = refToSlot.get(raw);
      if (refSlot === undefined) return undefined;
      return {
        kind: FXKD.ATTR_VAL_NODE_REF,
        nodeRef: refSlot,
        sig: `r:${refSlot}`
      };
    }

    if (typeof raw === "string") {
      return { kind: FXKD.ATTR_VAL_STR, strVal: raw, sig: `s:${raw}` };
    }
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) return undefined;
      return { kind: FXKD.ATTR_VAL_F64, f64Val: raw, sig: `n:${raw}` };
    }
    if (typeof raw === "boolean") {
      return { kind: FXKD.ATTR_VAL_BOOL, boolVal: raw, sig: raw ? "b:1" : "b:0" };
    }
    if (Array.isArray(raw)) {
      const json = JSON.stringify(raw);
      return { kind: FXKD.ATTR_VAL_STR_ARR, strVal: json, sig: `a:${json}` };
    }
    const json = JSON.stringify(raw);
    return { kind: FXKD.ATTR_VAL_RAW, strVal: json, sig: `o:${json}` };
  }

  const bridge: FxkmRuntimeSessionBridge = {
    decideStep(view: EnvironmentView, stepOptions: FxkmDecideStepOptions = {}): FxkmRuntimeDecision {
      // Strip secrets deeply whenever any node declares secret fields; otherwise avoid redundant view cloning.
      const cleanView = hasAnyNodeSecret(view.nodes)
        ? environmentViewWithoutSecrets(view)
        : view;
      const isInitial = prevNodes.size === 0 && prevCtx.size === 0;
      const fullReset = stepOptions.fullReset === true || isInitial;

      const baseCounts = new Map<string, number>();
      const usedIds = new Set<string>();
      const refToSlot = new Map<string, number>();
      const nextRefs = new Map<string, string>();

      interface FlatNode {
        readonly nodeId: string;
        readonly slot: number;
        readonly parentSlot: number;
        readonly actionMask: bigint;
        readonly node: EnvironmentNode;
      }
      const flatNodes: FlatNode[] = [];

      function walk(nodes: readonly EnvironmentNode[], parentSlot: number): void {
        for (const node of nodes) {
          if (node.hidden === true) continue;
          const nodeId = mintCachedNodeId(node, baseCounts, usedIds);
          const slot = allocSlot(nodeId);
          // Client `ref` stays strictly inside WeakMap-backed `nextRefs` — never encoded!
          nextRefs.set(nodeId, node.ref);
          if (!refToSlot.has(node.ref)) {
            refToSlot.set(node.ref, slot);
          }
          flatNodes.push({
            nodeId,
            slot,
            parentSlot,
            actionMask: computeActionMask(node),
            node
          });
          if (node.children !== undefined && node.children.length > 0) {
            walk(node.children, slot);
          }
        }
      }
      walk(cleanView.nodes, FXKD.NONE_U32);

      const nodeOps: FxkmDeltaNodeOp[] = [];
      const attrOps: FxkmDeltaAttrOp[] = [];
      const ctxOps: FxkmDeltaCtxOp[] = [];
      const nextNodes = new Map<string, TrackedNode>();
      const effectivePrev = fullReset ? new Map<string, TrackedNode>() : prevNodes;

      // Removed nodes (skipped on FULL_RESET since Rust clears the entire arena).
      if (!fullReset) {
        for (const [oldId, oldNode] of effectivePrev) {
          if (!usedIds.has(oldId)) {
            nodeOps.push({
              op: FXKD.NODE_OP_REMOVE,
              nodeSlot: oldNode.slot,
              parentSlot: FXKD.NONE_U32,
              actionMask: 0n
            });
          }
        }
      }

      for (const fn of flatNodes) {
        const old = effectivePrev.get(fn.nodeId);
        if (old === undefined) {
          nodeOps.push({
            op: FXKD.NODE_OP_ADD,
            nodeSlot: fn.slot,
            parentSlot: fn.parentSlot,
            actionMask: fn.actionMask,
            nodeId: fn.nodeId
          });
        } else {
          if (old.actionMask !== fn.actionMask) {
            nodeOps.push({
              op: FXKD.NODE_OP_UPDATE,
              nodeSlot: fn.slot,
              parentSlot: fn.parentSlot,
              actionMask: fn.actionMask
            });
          }
          if (old.parentSlot !== fn.parentSlot) {
            nodeOps.push({
              op: FXKD.NODE_OP_REPARENT,
              nodeSlot: fn.slot,
              parentSlot: fn.parentSlot,
              actionMask: fn.actionMask
            });
          }
        }

        const isSecret = environmentNodeSecretNames(fn.node as unknown as Record<string, unknown>);
        const nextAttrs = new Map<number, TrackedAttrValue>();
        for (const attrName of exposedAttrNames) {
          const attrId = attrIdByName.get(attrName)!;
          const encoded = encodeNodeAttr(fn.node, attrName, isSecret, refToSlot);
          const prevVal = old?.attrs.get(attrId);
          if (encoded === undefined) {
            if (prevVal !== undefined) {
              attrOps.push({
                nodeSlot: fn.slot,
                attrId,
                kind: FXKD.ATTR_VAL_DEL
              });
            }
            continue;
          }
          nextAttrs.set(attrId, encoded);
          if (prevVal === undefined || prevVal.sig !== encoded.sig) {
            attrOps.push({
              nodeSlot: fn.slot,
              attrId,
              kind: encoded.kind,
              ...(encoded.strVal !== undefined ? { strVal: encoded.strVal } : {}),
              ...(encoded.f64Val !== undefined ? { f64Val: encoded.f64Val } : {}),
              ...(encoded.boolVal !== undefined ? { boolVal: encoded.boolVal } : {}),
              ...(encoded.nodeRef !== undefined ? { nodeRef: encoded.nodeRef } : {})
            });
          }
        }

        nextNodes.set(fn.nodeId, {
          slot: fn.slot,
          nodeId: fn.nodeId,
          parentSlot: fn.parentSlot,
          actionMask: fn.actionMask,
          attrs: nextAttrs
        });
      }

      // Context delta (only changed / deleted keys).
      const nextCtx = new Map<number, string>();
      const effectivePrevCtx = fullReset ? new Map<number, string>() : prevCtx;
      for (const [k, v] of Object.entries(cleanView.context ?? {})) {
        const keyId = ensureCtxKey(k);
        const s = typeof v === "string" ? v : JSON.stringify(v);
        nextCtx.set(keyId, s);
        if (effectivePrevCtx.get(keyId) !== s) {
          ctxOps.push({ keyId, value: s });
        }
      }
      if (!fullReset) {
        for (const oldKeyId of effectivePrevCtx.keys()) {
          if (!nextCtx.has(oldKeyId)) {
            ctxOps.push({ keyId: oldKeyId });
          }
        }
      }

      let flags = 0;
      if (fullReset) flags |= FXKD.IN_FLAG_FULL_RESET;
      if (stepOptions.allowLasting === true) flags |= FXKD.IN_FLAG_ALLOW_LASTING;
      if (stepOptions.blockLasting === true) flags |= FXKD.IN_FLAG_BLOCK_LASTING;

      const stepIndex = stepOptions.stepIndex ?? stepCounter;
      stepCounter = stepIndex + 1;
      const observedAtMs = stepOptions.observedAtMs ?? 0;
      const dataReturnedJson =
        stepOptions.dataReturned !== undefined ? JSON.stringify(stepOptions.dataReturned) : undefined;

      const deltaBytes = encoder.encode({
        flags,
        envHandle,
        goalHandle,
        stepIndex,
        observedAtMs,
        nodeOps,
        attrOps,
        ctxOps,
        ...(dataReturnedJson !== undefined ? { dataReturnedJson } : {})
      });
      stepOptions.onEncodedDelta?.(deltaBytes);

      const rawOut = session.decideStep(deltaBytes);
      const frame = decodeStepDecisionFrame(rawOut);

      prevNodes = nextNodes;
      prevCtx = nextCtx;
      refMap = nextRefs;
      SESSION_REF_STORE.set(bridge, refMap);

      let action: FxkmPlannedAction | undefined;
      if (frame.action !== undefined) {
        const a = frame.action;
        const targetNodeId =
          a.targetSlot !== FXKD.NONE_U32 ? slotToNodeId.get(a.targetSlot) : undefined;
        let params: Record<string, JsonValue> = {};
        if (a.paramsJson.length > 2) {
          try {
            params = JSON.parse(a.paramsJson) as Record<string, JsonValue>;
          } catch {
            params = {};
          }
        }
        action = {
          action: actionNames[a.actionId] ?? "",
          ...(targetNodeId !== undefined ? { targetNodeId } : {}),
          params: Object.freeze(params),
          safety: a.safety,
          requiresPermission: frame.requiresPermission,
          ruleId: a.ruleId,
          ruleLayer: a.ruleLayer,
          ruleGrade: a.ruleGrade,
          ruleKind: a.ruleKind,
          actionKey: a.actionKey
        };
      }

      return {
        status: frame.status,
        goalTruth: frame.goalTruth,
        requiresPermission: frame.requiresPermission,
        cycleDetected: frame.cycleDetected,
        unchangedShortcut: frame.unchangedShortcut,
        decisionUs: frame.decisionUs,
        proofIdHash: frame.proofIdHash,
        stateSigU64: frame.stateSigU64,
        totalScoreFx10k: frame.totalScoreFx10k,
        totalScore: frame.totalScore,
        ...(action !== undefined ? { action } : {}),
        breakdown: frame.breakdown,
        runnerUps: frame.runnerUps,
        encodedDeltaBytes: deltaBytes.byteLength
      };
    },

    resolveClientRef(nodeId: string): string | undefined {
      return SESSION_REF_STORE.get(bridge)?.get(nodeId);
    },

    checkpoint(): number {
      const cp = session.checkpoint();
      const nodesCopy = new Map<string, TrackedNode>();
      for (const [k, v] of prevNodes) {
        nodesCopy.set(k, cloneTrackedNode(v));
      }
      checkpoints[cp] = {
        nodes: nodesCopy,
        ctx: new Map(prevCtx),
        nodeIdToSlot: new Map(nodeIdToSlot),
        slotToNodeId: new Map(slotToNodeId),
        nextSlot,
        stepIndex: stepCounter,
        refs: new Map(refMap)
      };
      return cp;
    },

    rollback(cp: number): void {
      session.rollback(cp);
      const snap = checkpoints[cp];
      if (snap !== undefined) {
        prevNodes = snap.nodes;
        prevCtx = snap.ctx;
        nodeIdToSlot = snap.nodeIdToSlot;
        slotToNodeId = snap.slotToNodeId;
        nextSlot = snap.nextSlot;
        stepCounter = snap.stepIndex;
        refMap = snap.refs;
        SESSION_REF_STORE.set(bridge, refMap);
        checkpoints.length = cp;
      }
    },

    recordActionAttempt(actionKey: string): void {
      session.recordActionAttempt(goalHandle, actionKey);
    },

    setPredicateIncomplete(predicate: string, incomplete: boolean): void {
      session.setPredicateIncomplete(predicate, incomplete);
    },

    warmHotSet(includeAllData?: boolean): number {
      return session.warmHotSet(includeAllData);
    },

    getStats(): FxkmSessionStats {
      return session.getSessionStats();
    },

    close(): void {
      session.close();
      SESSION_REF_STORE.delete(bridge);
    }
  };

  SESSION_REF_STORE.set(bridge, refMap);
  return bridge;
}
