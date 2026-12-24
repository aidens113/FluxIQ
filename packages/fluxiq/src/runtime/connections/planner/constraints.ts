import type {
  FactTerm,
  GoalConstraint,
  GoalSelection
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { analyzeText } from "../grounding/index.ts";
import { substituteTerm } from "../inference/index.ts";
import type { Bindings, InferenceState } from "../inference/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";

function resolveNodeAvailability(
  nodeId: string,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): boolean | undefined {
  const derived = inferenceState.derivedFactsByPredicate.get("item_available") ?? [];
  for (const fact of derived) {
    const arg = fact.args[0];
    if (arg?.kind === "nodeId" && arg.nodeId === nodeId) {
      if (fact.truth === "false") return false;
      if (fact.truth === "true") return true;
    }
  }

  const phrases = workingMemory.observationsByNodeId.get(nodeId) ?? [];
  let sawPositive = false;
  for (const obs of phrases) {
    if (obs.predicate !== "phrase_concept") continue;
    const conceptArg = obs.args[1];
    const polarityArg = obs.args[2];
    if (conceptArg?.kind !== "literal" || conceptArg.value !== "available") continue;
    if (polarityArg?.kind === "literal" && polarityArg.value === "negative") return false;
    if (polarityArg?.kind === "literal" && polarityArg.value === "positive") sawPositive = true;
  }
  return sawPositive ? true : undefined;
}

function resolveNodeFieldValue(
  node: WorkingMemoryNodeSnapshot,
  field: string,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): JsonValue | undefined {
  if (Object.hasOwn(node.attributes, field)) {
    return node.attributes[field];
  }
  if (field === "available") {
    return resolveNodeAvailability(node.nodeId, inferenceState, workingMemory);
  }
  if (field === "price") {
    const prices = inferenceState.derivedFactsByPredicate.get("container_price") ?? [];
    for (const fact of prices) {
      if (
        fact.truth === "true" &&
        fact.args[0]?.kind === "nodeId" &&
        fact.args[0].nodeId === node.nodeId &&
        fact.args[1]?.kind === "literal" &&
        typeof fact.args[1].value === "number"
      ) {
        return fact.args[1].value;
      }
    }
  }
  return undefined;
}

/** Resolves a named field value for constraint/selection checks from bindings or bound nodes. */
export function resolveFieldValueForCandidate(
  field: string,
  bindings: Bindings,
  targetNodeId: string | undefined,
  select: GoalSelection | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): JsonValue | undefined {
  const direct = bindings[field];
  if (direct?.kind === "literal") {
    return direct.value;
  }

  const candidateNodeIds: string[] = [];
  if (select !== undefined) {
    const selectedTerm = bindings[select.targetVar];
    if (selectedTerm?.kind === "nodeId") {
      candidateNodeIds.push(selectedTerm.nodeId);
    }
  }
  const itemTerm = bindings.item;
  if (itemTerm?.kind === "nodeId" && !candidateNodeIds.includes(itemTerm.nodeId)) {
    candidateNodeIds.push(itemTerm.nodeId);
  }
  if (targetNodeId !== undefined && !candidateNodeIds.includes(targetNodeId)) {
    candidateNodeIds.push(targetNodeId);
  }

  for (const nodeId of candidateNodeIds) {
    const node = workingMemory.nodes.get(nodeId);
    if (node === undefined) continue;
    const directAttr = resolveNodeFieldValue(node, field, inferenceState, workingMemory);
    if (directAttr !== undefined) return directAttr;

    if (node.parentId !== undefined) {
      const parent = workingMemory.nodes.get(node.parentId);
      if (parent !== undefined) {
        const parentAttr = resolveNodeFieldValue(parent, field, inferenceState, workingMemory);
        if (parentAttr !== undefined) return parentAttr;
      }
    }
  }

  return undefined;
}

function resolveExpectedConstraintValue(
  term: FactTerm,
  bindings: Bindings,
  inputBindings: Readonly<Record<string, JsonValue>>
): JsonValue | undefined {
  const substituted = substituteTerm(term, bindings);
  if (substituted.kind === "literal") return substituted.value;
  if (substituted.kind === "nodeId") return substituted.nodeId;
  if (Object.hasOwn(inputBindings, substituted.name)) {
    return inputBindings[substituted.name];
  }
  return undefined;
}

function evaluateSingleConstraint(
  constraint: GoalConstraint,
  actual: JsonValue,
  expected: JsonValue,
  isSubtypeOf: (child: string, ancestor: string) => boolean
): boolean {
  switch (constraint.operator) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "contains": {
      if (typeof actual === "string" && typeof expected === "string") {
        const hay = analyzeText(actual);
        const needle = analyzeText(expected);
        return (
          hay.normalized.includes(needle.normalized) ||
          hay.lemmas.join(" ").includes(needle.lemmas.join(" "))
        );
      }
      if (Array.isArray(actual)) {
        return actual.includes(expected);
      }
      return false;
    }
    case "in": {
      if (Array.isArray(expected)) {
        return expected.includes(actual);
      }
      if (typeof actual === "string" && typeof expected === "string") {
        return expected.split(",").map((part) => part.trim()).includes(actual);
      }
      return actual === expected;
    }
    case "matches_concept": {
      if (typeof actual !== "string" || typeof expected !== "string") return false;
      if (isSubtypeOf(actual.toLowerCase(), expected.toLowerCase())) return true;
      const analyzed = analyzeText(actual);
      return analyzed.lemmas.some((lemma) => isSubtypeOf(lemma, expected.toLowerCase()));
    }
  }
}

/**
 * Evaluates `goal.constraints` over a candidate binding set.
 * Returns `{ passed: true }` or `{ passed: false, detail }` when a constraint is violated.
 */
export function evaluateGoalConstraintsForCandidate(
  constraints: readonly GoalConstraint[] | undefined,
  select: GoalSelection | undefined,
  bindings: Bindings,
  targetNodeId: string | undefined,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  inputBindings: Readonly<Record<string, JsonValue>>
): { readonly passed: boolean; readonly detail?: string } {
  if (constraints === undefined || constraints.length === 0) {
    return { passed: true };
  }

  const targetVarBound = select !== undefined && bindings[select.targetVar] !== undefined;
  if (select !== undefined && !targetVarBound) {
    return { passed: true };
  }

  for (const constraint of constraints) {
    const actual = resolveFieldValueForCandidate(
      constraint.field,
      bindings,
      targetNodeId,
      select,
      inferenceState,
      workingMemory
    );
    const expected = resolveExpectedConstraintValue(constraint.value, bindings, inputBindings);
    if (actual === undefined) {
      if (targetVarBound) {
        return {
          passed: false,
          detail: `Constraint "${constraint.field} ${constraint.operator}" missing value on target "${select.targetVar}".`
        };
      }
      continue;
    }
    if (expected === undefined) {
      return {
        passed: false,
        detail: `Constraint "${constraint.field} ${constraint.operator}" has unresolved expected value.`
      };
    }
    if (!evaluateSingleConstraint(constraint, actual, expected, inferenceState.kb.isSubtypeOf)) {
      return {
        passed: false,
        detail: `Constraint failed: ${constraint.field} (${String(actual)}) ${constraint.operator} ${String(expected)}.`
      };
    }
  }

  return { passed: true };
}
