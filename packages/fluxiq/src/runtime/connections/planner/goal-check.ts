import { k3And, k3AndAll, k3OrAll } from "@fluxiq/contracts/connections";
import type { ConditionClause, GoalSpec, TruthValue } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { buildUnificationContext, evaluateConditionClauses } from "../inference/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { GoalEvaluationResult } from "./types.ts";

function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectExtractedRecords(payloads: readonly JsonValue[]): readonly JsonObject[] {
  const records: JsonObject[] = [];
  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      for (const entry of payload) {
        if (isJsonObject(entry)) records.push(entry);
      }
      continue;
    }
    if (!isJsonObject(payload)) continue;
    const rows = payload.rows;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (isJsonObject(row)) records.push(row);
      }
    } else {
      records.push(payload);
    }
  }
  return records;
}

function hasPendingCoverageMore(payloads: readonly JsonValue[]): boolean {
  for (let index = payloads.length - 1; index >= 0; index -= 1) {
    const payload = payloads[index];
    if (payload === undefined || !isJsonObject(payload)) continue;
    const coverage = payload.coverage;
    if (coverage !== undefined && isJsonObject(coverage) && typeof coverage.more === "boolean") {
      return coverage.more;
    }
  }
  return false;
}

function evaluateVerifyClauses(
  verify: readonly ConditionClause[] | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  inputBindings: Readonly<Record<string, JsonValue>>
): TruthValue {
  if (verify === undefined || verify.length === 0) return "true";
  const context = buildUnificationContext(inferenceState, workingMemory, inputBindings);
  return evaluateConditionClauses(verify, context).truth;
}

/**
 * Evaluates GoalSpec satisfaction under Kleene strong K3 (`true | false | unknown`)
 * across `achieve_facts`, `extract_data`, `sequence`, and `any_of` (including `verify`).
 */
export function evaluateGoalSatisfaction(
  goal: GoalSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  dataReturned?: readonly JsonValue[]
): GoalEvaluationResult {
  const goalInputs = goal.inputBindings ?? {};
  const payloads: JsonValue[] = [...(dataReturned ?? [])];
  if (workingMemory.diffFromPrevious?.dataReturned !== undefined && payloads.length === 0) {
    payloads.push(workingMemory.diffFromPrevious.dataReturned);
  }

  const verifyTruth = evaluateVerifyClauses(goal.verify, inferenceState, workingMemory, goalInputs);

  if (goal.kind === "achieve_facts") {
    const context = buildUnificationContext(inferenceState, workingMemory, goalInputs);
    const evaluated = evaluateConditionClauses(goal.facts, context);
    const combinedTruth = k3And(evaluated.truth, verifyTruth);
    if (combinedTruth === "true") {
      return {
        truth: "true",
        details: `All ${String(goal.facts.length)} target fact condition(s) satisfied.`,
        matchedBindings: evaluated.matches.map((match) => match.bindings)
      };
    }
    if (combinedTruth === "false") {
      return {
        truth: "false",
        details: "One or more target fact or verification conditions were explicitly refuted."
      };
    }
    return {
      truth: "unknown",
      details: "Target fact conditions are not yet established."
    };
  }

  if (goal.kind === "extract_data") {
    const records = collectExtractedRecords(payloads);
    const morePending = hasPendingCoverageMore(payloads);
    const allFieldsPresent =
      records.length > 0 &&
      records.every((record) => goal.fields.every((field) => Object.hasOwn(record, field)));

    if (allFieldsPresent && !morePending) {
      const combinedTruth = k3And("true", verifyTruth);
      return {
        truth: combinedTruth,
        details:
          combinedTruth === "true"
            ? `Extracted ${String(records.length)} record(s) containing required field(s): ${goal.fields.join(", ")}.`
            : "Extracted records did not satisfy verification clauses."
      };
    }

    if (verifyTruth === "false") {
      return {
        truth: "false",
        details: "Data extraction verification condition was explicitly refuted."
      };
    }

    return {
      truth: "unknown",
      details: morePending
        ? `Extracted ${String(records.length)} record(s); additional slices remain to be read.`
        : `Required fields (${goal.fields.join(", ")}) have not yet been extracted.`
    };
  }

  if (goal.kind === "sequence") {
    const stepResults = goal.steps.map((step) =>
      evaluateGoalSatisfaction(
        {
          ...step,
          ...(step.inputBindings === undefined && goal.inputBindings !== undefined
            ? { inputBindings: goal.inputBindings }
            : {})
        },
        inferenceState,
        workingMemory,
        payloads
      )
    );

    const sequenceTruth = k3And(k3AndAll(stepResults.map((result) => result.truth)), verifyTruth);
    if (sequenceTruth === "true") {
      return {
        truth: "true",
        details: `All ${String(goal.steps.length)} sequential goal steps satisfied.`
      };
    }
    if (sequenceTruth === "false") {
      return {
        truth: "false",
        details: "A sequential goal step or verification condition was explicitly refuted."
      };
    }

    const firstPendingIndex = stepResults.findIndex((result) => result.truth !== "true");
    const pendingStep = firstPendingIndex >= 0 ? goal.steps[firstPendingIndex] : undefined;
    const pendingResult = firstPendingIndex >= 0 ? stepResults[firstPendingIndex] : undefined;
    const activeSubgoal = pendingResult?.activeSubgoal ?? pendingStep;

    return {
      truth: "unknown",
      details: `Sequential goal pending at step ${String(firstPendingIndex + 1)} of ${String(goal.steps.length)}.`,
      ...(activeSubgoal !== undefined ? { activeSubgoal } : {})
    };
  }

  const altResults = goal.alternatives.map((alternative) =>
    evaluateGoalSatisfaction(
      {
        ...alternative,
        ...(alternative.inputBindings === undefined && goal.inputBindings !== undefined
          ? { inputBindings: goal.inputBindings }
          : {})
      },
      inferenceState,
      workingMemory,
      payloads
    )
  );

  const anyOfTruth = k3And(k3OrAll(altResults.map((result) => result.truth)), verifyTruth);
  if (anyOfTruth === "true") {
    return { truth: "true", details: "At least one alternative goal branch satisfied." };
  }
  if (anyOfTruth === "false") {
    return {
      truth: "false",
      details: "All alternative goal branches or verification clauses were refuted."
    };
  }

  const firstUnknownIndex = altResults.findIndex((result) => result.truth === "unknown");
  const activeSubgoal =
    firstUnknownIndex >= 0
      ? altResults[firstUnknownIndex]?.activeSubgoal ?? goal.alternatives[firstUnknownIndex]
      : undefined;

  return {
    truth: "unknown",
    details: "Alternative goal branches remain open.",
    ...(activeSubgoal !== undefined ? { activeSubgoal } : {})
  };
}
