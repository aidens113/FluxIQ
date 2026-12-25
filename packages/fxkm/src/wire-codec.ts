/** Zero-allocation reusable binary encoder/decoder for `FXKD` / `FXKE` / `FXKG` wire frames. */

import type {
  FxkmEvidenceGrade,
  FxkmKnowledgeLayer,
  FxkmRuleKind,
  FxkmTruthValue
} from "./types.ts";

/** Wire constants for `FXKD` / `FXKE` / `FXKG` binary frames. */
export const FXKD = Object.freeze({
  MAGIC: 0x444b5846, // "FXKD" LE
  ENV_MAGIC: 0x454b5846, // "FXKE" LE
  GOAL_MAGIC: 0x474b5846, // "FXKG" LE
  IN_FLAG_FULL_RESET: 1 << 0,
  IN_FLAG_ALLOW_LASTING: 1 << 1,
  IN_FLAG_BLOCK_LASTING: 1 << 2,
  IN_FLAG_NEED_FULL_RUNNERS: 1 << 3,
  IN_FLAG_HAS_DATA_RETURNED: 1 << 4,
  OUT_FLAG_REQUIRES_PERM: 1 << 0,
  OUT_FLAG_CYCLE_DETECTED: 1 << 1,
  OUT_FLAG_UNCHANGED_SHORTCUT: 1 << 2,
  OUT_FLAG_HAS_AUX: 1 << 6,
  NODE_OP_ADD: 1 as const,
  NODE_OP_UPDATE: 2 as const,
  NODE_OP_REMOVE: 3 as const,
  NODE_OP_REPARENT: 4 as const,
  ATTR_VAL_DEL: 0 as const,
  ATTR_VAL_STR: 1 as const,
  ATTR_VAL_F64: 2 as const,
  ATTR_VAL_BOOL: 3 as const,
  ATTR_VAL_NODE_REF: 4 as const,
  ATTR_VAL_STR_ARR: 5 as const,
  ATTR_VAL_RAW: 6 as const,
  NONE_U32: 0xffffffff
});

const IN_HDR_LEN = 36;
const NODE_OP_LEN = 24;
const ATTR_OP_LEN = 16;
const CTX_OP_LEN = 8;
const OUT_HDR_LEN = 40;
const OUT_ACTION_LEN = 16;
const OUT_BREAKDOWN_LEN = 64;
const OUT_DERIV_LEN = 8;
const OUT_RUNNER_LEN = 16;

const LAYERS: readonly FxkmKnowledgeLayer[] = [
  "l1_global",
  "l2_environment",
  "l2_5_workspace",
  "l3_task"
];

const GRADES: readonly FxkmEvidenceGrade[] = [
  "observed_fact",
  "promoted",
  "validated",
  "corroborated",
  "hypothesis",
  "linguistic_hypothesis",
  "needs_refinement",
  "refuted"
];

const RULE_KINDS: readonly FxkmRuleKind[] = ["fact", "transition", "method"];
const TRUTHS: readonly FxkmTruthValue[] = ["true", "false", "unknown"];
const SAFETY_NAMES = ["read_only", "reversible", "lasting"] as const;
const RUNNER_REASONS = [
  "precondition_unknown",
  "outranked",
  "precondition_unknown",
  "precondition_false",
  "blocked_by_safety",
  "cycle_detected",
  "needs_refinement"
] as const;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export type FxkmDecisionStatus = "achieved" | "act" | "knowledge_gap" | "refuted";
export type FxkmSafetyName = (typeof SAFETY_NAMES)[number];
export type FxkmRunnerReasonName = (typeof RUNNER_REASONS)[number];

export interface FxkmEnvActionDef {
  readonly name: string;
  readonly offeredOnShown?: boolean;
  readonly lasting?: boolean;
  readonly returnsData?: boolean;
}

export interface FxkmEnvDefInput {
  readonly envId: string;
  readonly attrVersion?: number;
  readonly actions: readonly FxkmEnvActionDef[];
  readonly attrNames: readonly string[];
  readonly ctxKeys?: readonly string[];
}

export interface FxkmDeltaNodeOp {
  readonly op: 1 | 2 | 3 | 4;
  readonly nodeSlot: number;
  readonly parentSlot?: number;
  readonly actionMask: bigint;
  readonly nodeId?: string;
}

export interface FxkmDeltaAttrOp {
  readonly nodeSlot: number;
  readonly attrId: number;
  readonly kind: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  readonly strVal?: string;
  readonly f64Val?: number;
  readonly boolVal?: boolean;
  readonly nodeRef?: number;
}

export interface FxkmDeltaCtxOp {
  readonly keyId: number;
  readonly value?: string;
}

export interface FxkmStepDeltaInput {
  readonly flags: number;
  readonly envHandle: number;
  readonly goalHandle: number;
  readonly stepIndex: number;
  readonly observedAtMs: number;
  readonly nodeOps: readonly FxkmDeltaNodeOp[];
  readonly attrOps: readonly FxkmDeltaAttrOp[];
  readonly ctxOps: readonly FxkmDeltaCtxOp[];
  readonly dataReturnedJson?: string;
}

export interface FxkmDecodedBreakdown {
  readonly layerFx10k: bigint;
  readonly evidenceGradeFx10k: bigint;
  readonly supportFx10k: bigint;
  readonly distinctContextFx10k: bigint;
  readonly specificityFx10k: bigint;
  readonly freshnessFx10k: bigint;
  readonly linguisticMatchFx10k: bigint;
  readonly logicalCounterexampleFx10k: bigint;
}

export interface FxkmDecodedAction {
  readonly actionId: number;
  readonly targetSlot: number;
  readonly safety: FxkmSafetyName;
  readonly ruleLayer: FxkmKnowledgeLayer;
  readonly ruleGrade: FxkmEvidenceGrade;
  readonly ruleKind: FxkmRuleKind;
  readonly ruleIdx: number;
  readonly ruleId: string;
  readonly paramsJson: string;
  readonly actionKey: string;
}

export interface FxkmDecodedRunnerUp {
  readonly ruleIdx: number;
  readonly ruleId: string;
  readonly scoreFx10k: bigint;
  readonly score: number;
  readonly reason: FxkmRunnerReasonName;
  readonly failedClauseIdx: number;
  readonly detail: string;
}

export interface FxkmStepDecisionFrame {
  readonly status: FxkmDecisionStatus;
  readonly goalTruth: FxkmTruthValue;
  readonly flags: number;
  readonly requiresPermission: boolean;
  readonly cycleDetected: boolean;
  readonly unchangedShortcut: boolean;
  readonly decisionUs: number;
  readonly proofIdHash: bigint;
  readonly stateSigU64: bigint;
  readonly totalScoreFx10k: bigint;
  readonly totalScore: number;
  readonly action?: FxkmDecodedAction;
  readonly breakdown: FxkmDecodedBreakdown;
  readonly runnerUps: readonly FxkmDecodedRunnerUp[];
}

function encodeFramedJson(magic: number, obj: unknown): Uint8Array {
  const payload = utf8Encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(12 + payload.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, magic, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, payload.byteLength, true);
  out.set(payload, 12);
  return out;
}

/** Encodes a session `Environment` definition once into an `FXKE` envelope. */
export function encodeEnvironmentBin(env: FxkmEnvDefInput): Uint8Array {
  return encodeFramedJson(FXKD.ENV_MAGIC, {
    envId: env.envId,
    attrVersion: env.attrVersion ?? 1,
    actions: env.actions.map((a) => ({
      name: a.name,
      offeredOnShown: a.offeredOnShown === true,
      lasting: a.lasting === true,
      returnsData: a.returnsData === true
    })),
    attrNames: [...env.attrNames],
    ctxKeys: [...(env.ctxKeys ?? [])]
  });
}

/** Encodes a `GoalSpec` once into an `FXKG` envelope. */
export function encodeGoalBin(goal: unknown): Uint8Array {
  return encodeFramedJson(FXKD.GOAL_MAGIC, goal);
}

/**
 * Reusable zero-copy binary encoder writing `FXKD` `StepDeltaFrame` bytes into
 * an owned resizable `Uint8Array` (zero heap reallocations on steady-state ticks).
 */
export class FxkdDeltaEncoder {
  private buf: Uint8Array;
  private view: DataView;
  private strBuf: Uint8Array;
  private strLen = 0;

  constructor(initialBytes = 8192) {
    this.buf = new Uint8Array(initialBytes);
    this.view = new DataView(this.buf.buffer);
    this.strBuf = new Uint8Array(4096);
  }

  private ensureMain(needed: number): void {
    if (needed <= this.buf.byteLength) return;
    let next = this.buf.byteLength * 2;
    while (next < needed) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buf);
    this.buf = grown;
    this.view = new DataView(this.buf.buffer);
  }

  private intern(text: string): { off: number; len: number } {
    if (text.length === 0) return { off: 0, len: 0 };
    const utf8CapacityNeeded = text.length * 3;
    if (this.strLen + utf8CapacityNeeded > this.strBuf.byteLength) {
      let next = this.strBuf.byteLength * 2;
      while (next < this.strLen + utf8CapacityNeeded) next *= 2;
      const grown = new Uint8Array(next);
      grown.set(this.strBuf.subarray(0, this.strLen));
      this.strBuf = grown;
    }
    const off = this.strLen;
    const res = utf8Encoder.encodeInto(text, this.strBuf.subarray(off));
    const len = res.written ?? 0;
    this.strLen = off + len;
    return { off, len };
  }

  encode(input: FxkmStepDeltaInput): Uint8Array {
    this.strLen = 0;
    const nodeBytes = input.nodeOps.length * NODE_OP_LEN;
    const attrBytes = input.attrOps.length * ATTR_OP_LEN;
    const ctxBytes = input.ctxOps.length * CTX_OP_LEN;
    const hdrEnd = IN_HDR_LEN + nodeBytes + attrBytes + ctxBytes;
    this.ensureMain(hdrEnd);

    let pos = IN_HDR_LEN;
    for (const op of input.nodeOps) {
      const ref = op.nodeId !== undefined ? this.intern(op.nodeId) : { off: 0, len: 0 };
      this.buf[pos] = op.op;
      this.buf[pos + 1] = 0;
      this.view.setUint16(pos + 2, ref.len, true);
      this.view.setUint32(pos + 4, op.nodeSlot >>> 0, true);
      this.view.setUint32(pos + 8, (op.parentSlot ?? FXKD.NONE_U32) >>> 0, true);
      this.view.setUint32(pos + 12, ref.off >>> 0, true);
      this.view.setBigUint64(pos + 16, op.actionMask, true);
      pos += NODE_OP_LEN;
    }

    for (const op of input.attrOps) {
      this.view.setUint32(pos, op.nodeSlot >>> 0, true);
      this.view.setUint16(pos + 4, op.attrId & 0xffff, true);
      this.buf[pos + 6] = op.kind;
      this.buf[pos + 7] = 0;
      if (op.kind === FXKD.ATTR_VAL_DEL) {
        this.view.setBigUint64(pos + 8, 0n, true);
      } else if (
        op.kind === FXKD.ATTR_VAL_STR ||
        op.kind === FXKD.ATTR_VAL_STR_ARR ||
        op.kind === FXKD.ATTR_VAL_RAW
      ) {
        const ref = this.intern(op.strVal ?? "");
        const packed = BigInt(ref.off >>> 0) | (BigInt(ref.len >>> 0) << 32n);
        this.view.setBigUint64(pos + 8, packed, true);
      } else if (op.kind === FXKD.ATTR_VAL_F64) {
        this.view.setFloat64(pos + 8, op.f64Val ?? 0, true);
      } else if (op.kind === FXKD.ATTR_VAL_BOOL) {
        this.view.setBigUint64(pos + 8, op.boolVal ? 1n : 0n, true);
      } else {
        this.view.setBigUint64(pos + 8, BigInt((op.nodeRef ?? FXKD.NONE_U32) >>> 0), true);
      }
      pos += ATTR_OP_LEN;
    }

    for (const op of input.ctxOps) {
      this.view.setUint16(pos, op.keyId & 0xffff, true);
      if (op.value === undefined) {
        this.view.setUint16(pos + 2, 0xffff, true);
        this.view.setUint32(pos + 4, 0, true);
      } else {
        const ref = this.intern(op.value);
        this.view.setUint16(pos + 2, ref.len, true);
        this.view.setUint32(pos + 4, ref.off >>> 0, true);
      }
      pos += CTX_OP_LEN;
    }

    const hasData = input.dataReturnedJson !== undefined && input.dataReturnedJson.length > 0;
    const flags = hasData ? input.flags | FXKD.IN_FLAG_HAS_DATA_RETURNED : input.flags;
    const drBytes = hasData ? utf8Encoder.encode(input.dataReturnedJson!) : undefined;
    const totalLen = hdrEnd + this.strLen + (drBytes !== undefined ? 4 + drBytes.byteLength : 0);
    this.ensureMain(totalLen);

    this.buf.set(this.strBuf.subarray(0, this.strLen), hdrEnd);
    if (drBytes !== undefined) {
      this.view.setUint32(hdrEnd + this.strLen, drBytes.byteLength, true);
      this.buf.set(drBytes, hdrEnd + this.strLen + 4);
    }

    this.view.setUint32(0, FXKD.MAGIC, true);
    this.view.setUint16(4, flags & 0xffff, true);
    this.view.setUint16(6, input.envHandle & 0xffff, true);
    this.view.setUint32(8, input.goalHandle >>> 0, true);
    this.view.setUint32(12, input.stepIndex >>> 0, true);
    this.view.setBigInt64(16, BigInt(Math.trunc(input.observedAtMs)), true);
    this.view.setUint16(24, input.nodeOps.length, true);
    this.view.setUint16(26, input.attrOps.length, true);
    this.view.setUint16(28, input.ctxOps.length, true);
    this.view.setUint16(30, 1, true);
    this.view.setUint32(32, this.strLen >>> 0, true);

    return this.buf.subarray(0, totalLen);
  }
}

/** Decodes an `FXKD` `StepDecisionFrame` (including optional aux metadata) from Rust. */
export function decodeStepDecisionFrame(bytes: Uint8Array): FxkmStepDecisionFrame {
  if (bytes.byteLength < OUT_HDR_LEN + OUT_ACTION_LEN + OUT_BREAKDOWN_LEN) {
    throw new Error("FXKD decision frame too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== FXKD.MAGIC) {
    throw new Error("Invalid FXKD decision magic");
  }
  const statusCode = bytes[4] ?? 3;
  const status: FxkmDecisionStatus =
    statusCode === 0
      ? "achieved"
      : statusCode === 1
        ? "act"
        : statusCode === 2
          ? "knowledge_gap"
          : "refuted";
  const goalTruth = TRUTHS[bytes[5] ?? 2] ?? "unknown";
  const rawFlags = bytes[6] ?? 0;
  const hasAction = (rawFlags & 0x80) !== 0;
  const hasAux = (rawFlags & FXKD.OUT_FLAG_HAS_AUX) !== 0;
  const flags = rawFlags & 0x3f;
  const decisionUs = view.getUint32(8, true);
  const proofIdHash = view.getBigUint64(12, true);
  const stateSigU64 = view.getBigUint64(20, true);
  const totalScoreFx10k = view.getBigInt64(28, true);
  const runnerCnt = view.getUint16(36, true);
  const derivCnt = view.getUint16(38, true);

  let pos = OUT_HDR_LEN;
  let actionRaw:
    | Omit<FxkmDecodedAction, "ruleId" | "paramsJson" | "actionKey">
    | undefined;
  if (hasAction) {
    const actionId = view.getUint16(pos, true);
    const safetyCode = bytes[pos + 2] ?? 1;
    const packed = bytes[pos + 3] ?? 0;
    const targetSlot = view.getUint32(pos + 4, true);
    const ruleIdx = view.getUint32(pos + 8, true);
    actionRaw = {
      actionId,
      targetSlot,
      safety: SAFETY_NAMES[safetyCode] ?? "reversible",
      ruleLayer: LAYERS[packed & 0x03] ?? "l1_global",
      ruleGrade: GRADES[(packed >> 2) & 0x07] ?? "hypothesis",
      ruleKind: RULE_KINDS[(packed >> 5) & 0x03] ?? "transition",
      ruleIdx
    };
  }
  pos += OUT_ACTION_LEN;

  const breakdown: FxkmDecodedBreakdown = {
    layerFx10k: view.getBigInt64(pos, true),
    evidenceGradeFx10k: view.getBigInt64(pos + 8, true),
    supportFx10k: view.getBigInt64(pos + 16, true),
    distinctContextFx10k: view.getBigInt64(pos + 24, true),
    specificityFx10k: view.getBigInt64(pos + 32, true),
    freshnessFx10k: view.getBigInt64(pos + 40, true),
    linguisticMatchFx10k: view.getBigInt64(pos + 48, true),
    logicalCounterexampleFx10k: view.getBigInt64(pos + 56, true)
  };
  pos += OUT_BREAKDOWN_LEN + derivCnt * OUT_DERIV_LEN;

  const rawRunners: { ruleIdx: number; reason: FxkmRunnerReasonName; failedClauseIdx: number; scoreFx10k: bigint }[] = [];
  for (let i = 0; i < runnerCnt; i += 1) {
    rawRunners.push({
      ruleIdx: view.getUint32(pos, true),
      reason: RUNNER_REASONS[bytes[pos + 4] ?? 0] ?? "precondition_unknown",
      failedClauseIdx: view.getUint16(pos + 6, true),
      scoreFx10k: view.getBigInt64(pos + 8, true)
    });
    pos += OUT_RUNNER_LEN;
  }

  let winnerRuleId = "";
  let winnerParamsJson = "{}";
  let winnerActionKey = "";
  const runnerIds: string[] = [];
  const runnerDetails: string[] = [];

  if (hasAux && pos + 4 <= bytes.byteLength) {
    pos += 4; // skip aux_len
    const readStr = (): string => {
      if (pos + 4 > bytes.byteLength) return "";
      const len = view.getUint32(pos, true);
      pos += 4;
      const slice = bytes.subarray(pos, pos + len);
      pos += len;
      return utf8Decoder.decode(slice);
    };
    winnerRuleId = readStr();
    winnerParamsJson = readStr();
    winnerActionKey = readStr();
    const rc = pos + 4 <= bytes.byteLength ? view.getUint32(pos, true) : 0;
    pos += 4;
    for (let i = 0; i < rc; i += 1) {
      runnerIds.push(readStr());
      runnerDetails.push(readStr());
    }
  }

  const runnerUps: FxkmDecodedRunnerUp[] = rawRunners.map((r, i) => ({
    ruleIdx: r.ruleIdx,
    ruleId: runnerIds[i] ?? "",
    scoreFx10k: r.scoreFx10k,
    score: Number(r.scoreFx10k) / 10_000,
    reason: r.reason,
    failedClauseIdx: r.failedClauseIdx,
    detail: runnerDetails[i] ?? ""
  }));

  return {
    status,
    goalTruth,
    flags,
    requiresPermission: (flags & FXKD.OUT_FLAG_REQUIRES_PERM) !== 0,
    cycleDetected: (flags & FXKD.OUT_FLAG_CYCLE_DETECTED) !== 0,
    unchangedShortcut: (flags & FXKD.OUT_FLAG_UNCHANGED_SHORTCUT) !== 0,
    decisionUs,
    proofIdHash,
    stateSigU64,
    totalScoreFx10k,
    totalScore: Number(totalScoreFx10k) / 10_000,
    ...(actionRaw !== undefined
      ? {
          action: {
            ...actionRaw,
            ruleId: winnerRuleId,
            paramsJson: winnerParamsJson,
            actionKey: winnerActionKey
          }
        }
      : {}),
    breakdown,
    runnerUps
  };
}
