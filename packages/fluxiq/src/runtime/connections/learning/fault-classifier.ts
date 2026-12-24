import type { TransitionRule } from "@fluxiq/contracts/connections";
import { compareCodeUnits, getEvidenceGradeRank } from "../knowledge-base/index.ts";
import type {
  CounterexampleRecord,
  ExecutionOutcomeClassification,
  ObservedTransitionSample
} from "./types.ts";

const ENVIRONMENT_FAULT_ERROR_KINDS = new Set<string>([
  "transport",
  "transport_error",
  "timeout",
  "timed_out",
  "unsettled",
  "view_unsettled",
  "lost_answer",
  "disconnected",
  "connection_lost",
  "connection_reset",
  "channel_closed",
  "gateway_unavailable",
  "ipc_error",
  "transient_fault",
  "aborted"
]);

function normalizeErrorKind(errorKind: string | undefined): string | undefined {
  if (errorKind === undefined) return undefined;
  const trimmed = errorKind.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Returns true when an error kind identifies a transient transport/timing fault rather than a logical mismatch. */
export function isEnvironmentFaultErrorKind(errorKind: string | undefined): boolean {
  const normalized = normalizeErrorKind(errorKind);
  if (normalized === undefined) return false;
  if (ENVIRONMENT_FAULT_ERROR_KINDS.has(normalized)) return true;
  return (
    normalized.includes("transport") ||
    normalized.includes("timeout") ||
    normalized.includes("unsettled") ||
    normalized.includes("lost_answer") ||
    normalized.includes("disconnect")
  );
}

/**
 * Classifies one observed transition outcome strictly separating transient environment faults
 * (`transport`, `timeout`, `unsettled`, `lost_answer`) from clean logical counterexamples.
 */
export function classifyExecutionOutcome(
  sample: Pick<ObservedTransitionSample, "outcome" | "errorKind">
): ExecutionOutcomeClassification {
  if (sample.outcome === "transport_error" || isEnvironmentFaultErrorKind(sample.errorKind)) {
    return "environment_fault";
  }
  if (sample.outcome === "matched") {
    return "positive";
  }
  return "logical_counterexample";
}

export type RecordExecutionSampleOutcomeOptions = {
  readonly counterexampleId?: string;
  readonly reason?: string;
  readonly nowMs?: number;
};

export type RecordExecutionSampleOutcomeResult = {
  readonly classification: ExecutionOutcomeClassification;
  readonly rule: TransitionRule;
  readonly counterexample?: CounterexampleRecord;
};

/**
 * Applies an observed execution outcome to a TransitionRule's provenance:
 * - `environment_fault`: increments `environmentFaultCount` and NEVER refutes or downgrades the rule.
 * - `logical_counterexample`: increments `logicalCounterexampleCount`, appends lineage, and marks `needs_refinement`
 *   when previously stronger so specialization can refine the `when` guard.
 * - `positive`: records support lineage and updates recency.
 */
export function recordExecutionSampleOutcome(
  rule: TransitionRule,
  sample: ObservedTransitionSample,
  options: RecordExecutionSampleOutcomeOptions = {}
): RecordExecutionSampleOutcomeResult {
  const classification = classifyExecutionOutcome(sample);
  const recordedAtMs = options.nowMs ?? sample.observedAtMs ?? rule.provenance.updatedAtMs ?? 0;

  if (classification === "environment_fault") {
    const counterexample: CounterexampleRecord = {
      counterexampleId: options.counterexampleId ?? `fault:${rule.id}:${sample.sampleId}`,
      ruleId: rule.id,
      sampleId: sample.sampleId,
      contextKey: sample.contextKey,
      classification: "environment_fault",
      action: sample.action,
      ...(sample.targetNodeId !== undefined ? { targetNodeId: sample.targetNodeId } : {}),
      reason:
        options.reason ??
        `Transient environment fault (${sample.errorKind ?? sample.outcome}) observed; rule grade preserved without refutation.`,
      beforeObservations: [...sample.beforeObservations],
      afterObservations: [...sample.afterObservations],
      stateDiff: sample.stateDiff,
      recordedAtMs,
      ...(sample.errorKind !== undefined ? { errorKind: sample.errorKind } : {})
    };

    const updatedRule: TransitionRule = {
      ...rule,
      provenance: {
        ...rule.provenance,
        environmentFaultCount: rule.provenance.environmentFaultCount + 1,
        updatedAtMs: recordedAtMs
      }
    };

    return {
      classification,
      rule: updatedRule,
      counterexample
    };
  }

  if (classification === "logical_counterexample") {
    const existingIds = new Set(rule.provenance.logicalCounterexampleIds);
    const alreadyRecorded = existingIds.has(sample.sampleId);
    existingIds.add(sample.sampleId);
    const logicalCounterexampleIds = [...existingIds].sort(compareCodeUnits);

    const nextGrade =
      getEvidenceGradeRank(rule.evidenceGrade) > getEvidenceGradeRank("needs_refinement")
        ? "needs_refinement"
        : rule.evidenceGrade;

    const counterexample: CounterexampleRecord = {
      counterexampleId: options.counterexampleId ?? `cex:${rule.id}:${sample.sampleId}`,
      ruleId: rule.id,
      sampleId: sample.sampleId,
      contextKey: sample.contextKey,
      classification: "logical_counterexample",
      action: sample.action,
      ...(sample.targetNodeId !== undefined ? { targetNodeId: sample.targetNodeId } : {}),
      reason:
        options.reason ??
        `Clean execution of "${sample.action}" produced an unexpected state diff; queued for guard specialization.`,
      beforeObservations: [...sample.beforeObservations],
      afterObservations: [...sample.afterObservations],
      stateDiff: sample.stateDiff,
      recordedAtMs,
      ...(sample.errorKind !== undefined ? { errorKind: sample.errorKind } : {})
    };

    const updatedRule: TransitionRule = {
      ...rule,
      evidenceGrade: nextGrade,
      provenance: {
        ...rule.provenance,
        logicalCounterexampleCount: alreadyRecorded
          ? rule.provenance.logicalCounterexampleCount
          : rule.provenance.logicalCounterexampleCount + 1,
        logicalCounterexampleIds,
        updatedAtMs: recordedAtMs
      }
    };

    return {
      classification,
      rule: updatedRule,
      counterexample
    };
  }

  const supportIdsSet = new Set(rule.provenance.supportIds);
  const isNewSupport = !supportIdsSet.has(sample.sampleId);
  supportIdsSet.add(sample.sampleId);
  const supportIds = [...supportIdsSet].sort(compareCodeUnits);

  const updatedRule: TransitionRule = {
    ...rule,
    provenance: {
      ...rule.provenance,
      supportCount: isNewSupport ? rule.provenance.supportCount + 1 : rule.provenance.supportCount,
      supportIds,
      recencyMs: Math.max(rule.provenance.recencyMs, recordedAtMs),
      updatedAtMs: recordedAtMs
    }
  };

  return {
    classification,
    rule: updatedRule
  };
}
