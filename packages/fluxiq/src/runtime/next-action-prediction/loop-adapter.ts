import type { JsonObject, JsonValue } from "../../core/index.ts";
import {
  computeCoarseStateSignature,
  computeIntentKey,
  computeSettledStateSignature
} from "./signature.ts";
import type {
  PredictionActionTemplate,
  PredictionController,
  PredictionIntentContext,
  PredictionSafetyInput,
  PredictionSpeculativeCandidate,
  PredictionStateSnapshot,
  PredictionTemplateResolution
} from "./types.ts";

/** Evidence entry shape consumed by prediction snapshot hooks. */
export type PredictionLoopEvidenceEntry = {
  readonly callId: string;
  readonly toolId: string;
  readonly value: JsonValue;
};

/** Tool-call decision shape consumed and produced by the loop prediction adapter. */
export type PredictionLoopToolCall = {
  readonly kind: "tool_call";
  readonly callId: string;
  readonly toolId: string;
  readonly input: JsonObject;
  readonly bound?: JsonObject;
  readonly usage?: { readonly estimatedCostUsd?: number };
};

/** Settled tool execution facts reported to the loop prediction session. */
export type PredictionLoopCallSettlement = {
  readonly evidence: readonly PredictionLoopEvidenceEntry[];
  readonly toolId: string;
  readonly actionId?: string | undefined;
  readonly effect: "observe" | "mutate";
  readonly effectApplied: boolean;
  readonly refusedCall: boolean;
  readonly resultCode?: string | undefined;
  readonly hasFailure: boolean;
  readonly personNeeded: boolean;
  readonly executionValue: JsonValue;
  readonly stateDigests?: { readonly before?: string | undefined; readonly after?: string | undefined } | undefined;
  readonly speculative?: PredictionSpeculativeCandidate | undefined;
};

/** Host-supplied hook bridging the generic step loop with a `PredictionController`. */
export type PredictionLoopHook = {
  readonly controller: PredictionController;
  snapshot(input: {
    readonly evidence: readonly PredictionLoopEvidenceEntry[];
    readonly incomplete?: boolean | undefined;
  }): PredictionStateSnapshot;
  intent?(prior: PredictionIntentContext): PredictionIntentContext;
  templateOf(call: {
    readonly toolId: string;
    readonly input: JsonObject;
    readonly bound?: JsonObject | undefined;
  }): PredictionActionTemplate;
  safetyOf(
    action: PredictionActionTemplate
  ): Omit<PredictionSafetyInput, "stats" | "policy" | "inCooldown"> | undefined;
  resolveTemplate(template: PredictionActionTemplate): PredictionTemplateResolution;
  toToolInput(
    candidate: PredictionSpeculativeCandidate
  ): { readonly toolId: string; readonly input: JsonObject } | undefined;
  secretParamNamesOf?(action: PredictionActionTemplate): readonly string[] | undefined;
  isSecretParamName?(name: string): boolean;
  afterHashesOf?(execution: {
    readonly evidence: JsonValue;
    readonly stateDigests?: { readonly before?: string | undefined; readonly after?: string | undefined } | undefined;
    readonly resultCode?: string | undefined;
  }): { readonly afterCoarseHash?: string | undefined; readonly afterSettledHash?: string | undefined };
};

/** Admission check result required before running a speculative tool call. */
export type PredictionLoopAdmission<TTool> = {
  readonly final: boolean;
  readonly tool?: TTool | undefined;
  readonly signature?: string | undefined;
  readonly answered?: boolean | undefined;
  readonly triedHere?: unknown;
};

/** Speculative call cleared by both prediction safety checks and loop admission checks. */
export type PredictionLoopSpeculativeRun<TTool> = {
  readonly callId: string;
  readonly decision: PredictionLoopToolCall;
  readonly tool: TTool;
  readonly signature: string;
  readonly candidate: PredictionSpeculativeCandidate;
};

/** Stateful per-loop coordinator invoked from `evidence-loop.ts` only when mode is non-`"off"`. */
export type EvidenceLoopPredictionSession = {
  beforeDecision<TTool>(input: {
    readonly iteration: number;
    readonly evidence: readonly PredictionLoopEvidenceEntry[];
    readonly admit: (decision: PredictionLoopToolCall) => PredictionLoopAdmission<TTool>;
    readonly loopCheck: (decision: PredictionLoopToolCall) => unknown;
    readonly unusedCallId: (requested: string) => string;
  }): Promise<PredictionLoopSpeculativeRun<TTool> | undefined>;
  noteDecisionStarted(): void;
  noteDecisionParsed(decision: {
    readonly kind: string;
    readonly toolId?: string | undefined;
    readonly input?: JsonObject | undefined;
    readonly bound?: JsonObject | undefined;
    readonly usage?: { readonly estimatedCostUsd?: number | undefined } | undefined;
  }): void;
  onSpeculativeFailed(candidate: PredictionSpeculativeCandidate): Promise<void>;
  onCallSettled(settlement: PredictionLoopCallSettlement): Promise<void>;
};

type PendingDecision = {
  readonly snapshot: PredictionStateSnapshot;
  readonly intent: PredictionIntentContext;
  readonly toolId: string;
  readonly input: JsonObject;
  readonly bound?: JsonObject | undefined;
  readonly decisionMs?: number | undefined;
  readonly decisionCostUsd?: number | undefined;
};

function updateRunningMean(previous: number, count: number, sample: number | undefined): { value: number; count: number } {
  if (sample === undefined || !Number.isFinite(sample) || sample < 0) return { value: previous, count };
  return { value: (previous * count + sample) / (count + 1), count: count + 1 };
}

/**
 * Creates a loop prediction session when `hook` is active, or returns `undefined`
 * immediately when absent or in `"off"` mode so callers keep zero overhead.
 */
export function createEvidenceLoopPredictionSession(
  hook: PredictionLoopHook | undefined,
  clock: () => number
): EvidenceLoopPredictionSession | undefined {
  if (!hook || hook.controller.effectiveMode === "off") return undefined;

  let lastIntent: PredictionIntentContext = {};
  let lastSnapshot: PredictionStateSnapshot = {};
  let lastDecisionStartedMs: number | undefined;
  let activeSpecIntent: PredictionIntentContext | undefined;
  let pendingDecision: PendingDecision | undefined;
  let avgDecisionMs = 0;
  let decisionLatencySamples = 0;
  let avgDecisionCostUsd = 0;
  let decisionCostSamples = 0;

  async function beforeDecision<TTool>(ctx: {
    readonly iteration: number;
    readonly evidence: readonly PredictionLoopEvidenceEntry[];
    readonly admit: (decision: PredictionLoopToolCall) => PredictionLoopAdmission<TTool>;
    readonly loopCheck: (decision: PredictionLoopToolCall) => unknown;
    readonly unusedCallId: (requested: string) => string;
  }): Promise<PredictionLoopSpeculativeRun<TTool> | undefined> {
    pendingDecision = undefined;
    activeSpecIntent = undefined;
    const snapshot = hook!.snapshot({ evidence: ctx.evidence });
    const intent = hook!.intent ? hook!.intent(lastIntent) : lastIntent;
    lastSnapshot = snapshot;
    lastIntent = intent;
    try {
      await hook!.controller.onStateProgress(snapshot, intent);
    } catch {
      /* best-effort: prediction progress lookup must never disrupt the step loop */
    }
    if (hook!.controller.effectiveMode !== "speculate_exec" || snapshot.incomplete) return undefined;
    const candidate = await hook!.controller.trySpeculate(
      snapshot,
      intent,
      hook!.safetyOf,
      hook!.resolveTemplate
    );
    if (!candidate) return undefined;
    const mapped = hook!.toToolInput(candidate);
    if (!mapped) return undefined;
    const decision: PredictionLoopToolCall = {
      kind: "tool_call",
      callId: ctx.unusedCallId(`spec.${String(ctx.iteration)}`),
      toolId: mapped.toolId,
      input: mapped.input
    };
    const admitted = ctx.admit(decision);
    if (admitted.final || !admitted.tool || admitted.answered) return undefined;
    if (admitted.triedHere || ctx.loopCheck(decision)) return undefined;
    activeSpecIntent = intent;
    return {
      callId: decision.callId,
      decision,
      tool: admitted.tool,
      signature: admitted.signature!,
      candidate
    };
  }

  function noteDecisionStarted(): void {
    lastDecisionStartedMs = clock();
  }

  function noteDecisionParsed(decision: {
    readonly kind: string;
    readonly toolId?: string | undefined;
    readonly input?: JsonObject | undefined;
    readonly bound?: JsonObject | undefined;
    readonly usage?: { readonly estimatedCostUsd?: number | undefined } | undefined;
  }): void {
    const decisionMs =
      lastDecisionStartedMs !== undefined ? Math.max(0, clock() - lastDecisionStartedMs) : undefined;
    lastDecisionStartedMs = undefined;
    const nextLatency = updateRunningMean(avgDecisionMs, decisionLatencySamples, decisionMs);
    avgDecisionMs = nextLatency.value;
    decisionLatencySamples = nextLatency.count;
    const decisionCostUsd = decision.usage?.estimatedCostUsd;
    const nextCost = updateRunningMean(avgDecisionCostUsd, decisionCostSamples, decisionCostUsd);
    avgDecisionCostUsd = nextCost.value;
    decisionCostSamples = nextCost.count;
    if (decision.kind !== "tool_call" || typeof decision.toolId !== "string" || !decision.input) {
      pendingDecision = undefined;
      return;
    }
    pendingDecision = {
      snapshot: lastSnapshot,
      intent: lastIntent,
      toolId: decision.toolId,
      input: decision.input,
      ...(decision.bound !== undefined ? { bound: decision.bound } : {}),
      ...(decisionMs !== undefined ? { decisionMs } : {}),
      ...(decisionCostUsd !== undefined ? { decisionCostUsd } : {})
    };
  }

  async function onSpeculativeFailed(candidate: PredictionSpeculativeCandidate): Promise<void> {
    activeSpecIntent = undefined;
    try {
      await hook!.controller.recordSpeculativeOutcome({
        entryKey: candidate.entryKey,
        succeeded: false
      });
    } catch {
      /* best-effort: prediction outcome persistence must never mask execution failure */
    }
  }

  async function onCallSettled(settlement: PredictionLoopCallSettlement): Promise<void> {
    const afterSnapshot = hook!.snapshot({ evidence: settlement.evidence, incomplete: false });
    const customAfter = hook!.afterHashesOf?.({
      evidence: settlement.executionValue,
      ...(settlement.stateDigests !== undefined ? { stateDigests: settlement.stateDigests } : {}),
      ...(settlement.resultCode !== undefined ? { resultCode: settlement.resultCode } : {})
    });
    const afterCoarseHash = customAfter?.afterCoarseHash ?? computeCoarseStateSignature(afterSnapshot);
    const afterSettledHash = customAfter?.afterSettledHash ?? computeSettledStateSignature(afterSnapshot);
    const isCleanSuccess =
      !settlement.refusedCall &&
      !settlement.hasFailure &&
      !settlement.personNeeded &&
      (settlement.effect !== "mutate" || settlement.effectApplied);
    const baseIntent = settlement.speculative ? (activeSpecIntent ?? lastIntent) : (pendingDecision?.intent ?? lastIntent);
    const priorIntentKey = computeIntentKey(baseIntent);

    if (settlement.speculative) {
      activeSpecIntent = undefined;
      try {
        await hook!.controller.recordSpeculativeOutcome({
          entryKey: settlement.speculative.entryKey,
          succeeded: isCleanSuccess,
          ...(settlement.personNeeded ? { personNeeded: true } : {}),
          afterCoarseHash,
          afterSettledHash,
          ...(isCleanSuccess && decisionLatencySamples > 0 ? { latencySavedMs: avgDecisionMs } : {}),
          ...(isCleanSuccess && decisionCostSamples > 0 ? { costSavedUsd: avgDecisionCostUsd } : {})
        });
      } catch {
        /* best-effort: prediction outcome persistence must never disrupt the step loop */
      }
    } else if (pendingDecision) {
      const pending = pendingDecision;
      pendingDecision = undefined;
      if (isCleanSuccess) {
        const template = hook!.templateOf({
          toolId: pending.toolId,
          input: pending.input,
          ...(pending.bound !== undefined ? { bound: pending.bound } : {})
        });
        const secretParamNames = hook!.secretParamNamesOf?.(template);
        try {
          await hook!.controller.recordActualChoice(
            pending.snapshot,
            pending.intent,
            template,
            "llm",
            pending.decisionMs,
            pending.decisionCostUsd,
            {
              afterCoarseHash,
              afterSettledHash,
              ...(secretParamNames !== undefined ? { secretParamNames } : {}),
              ...(hook!.isSecretParamName !== undefined ? { isSecretParamName: hook!.isSecretParamName } : {})
            }
          );
        } catch {
          /* best-effort: prediction learning must never disrupt the step loop */
        }
      }
    }

    lastIntent = {
      lastToolId: settlement.toolId,
      ...(settlement.actionId !== undefined ? { lastActionId: settlement.actionId } : {}),
      ...(settlement.resultCode !== undefined ? { lastResultCode: settlement.resultCode } : {}),
      lastEffectApplied: settlement.effectApplied,
      priorIntentKey
    };
  }

  return {
    beforeDecision,
    noteDecisionStarted,
    noteDecisionParsed,
    onSpeculativeFailed,
    onCallSettled
  };
}
