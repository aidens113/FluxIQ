import type {
  FactTerm,
  GoalConstraint,
  GoalSelection,
  KnowledgeLayer,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { analyzeText } from "../grounding/index.ts";
import { substituteTerm } from "../inference/index.ts";
import type { Bindings, InferenceState } from "../inference/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";

export const FIELD_PROJECTION_PREDICATE = "field_projection";

export const FIELD_PROJECTION_MODES = [
  "truth",
  "truth_or_phrase",
  "number",
  "string",
  "boolean",
  "literal"
] as const;

export type FieldProjectionMode = (typeof FIELD_PROJECTION_MODES)[number];

/** Declarative mapping from a constraint/selection field name to a derived predicate projection. */
export type FieldProjectionSpec = {
  readonly fieldName: string;
  readonly derivedPredicate: string;
  readonly argIndex: number;
  readonly mode: FieldProjectionMode;
};

/** Default L1 projections preserved when no declarative `field_projection` overrides the field. */
export const DEFAULT_FIELD_PROJECTIONS: ReadonlyMap<string, FieldProjectionSpec> = new Map([
  ["available", { fieldName: "available", derivedPredicate: "item_available", argIndex: 0, mode: "truth_or_phrase" }],
  ["price", { fieldName: "price", derivedPredicate: "container_price", argIndex: 1, mode: "number" }],
  ["rating", { fieldName: "rating", derivedPredicate: "container_rating", argIndex: 1, mode: "number" }],
  ["item", { fieldName: "item", derivedPredicate: "item_label", argIndex: 1, mode: "string" }]
]);

const FIELD_PROJECTION_MODE_SET = new Set<string>(FIELD_PROJECTION_MODES);
const LAYER_PRECEDENCE: Readonly<Record<KnowledgeLayer, number>> = {
  l3_task: 4,
  l2_5_workspace: 3,
  l2_environment: 2,
  l1_global: 1
};

type ProjectionCandidateFact = {
  readonly args: readonly FactTerm[];
  readonly truth: TruthValue;
};

function parseFieldProjectionArgs(args: readonly FactTerm[]): FieldProjectionSpec | undefined {
  if (args.length < 4) return undefined;
  const [fieldArg, predicateArg, argIndexArg, modeArg] = args;
  if (fieldArg?.kind !== "literal" || typeof fieldArg.value !== "string" || fieldArg.value.length === 0) return undefined;
  if (predicateArg?.kind !== "literal" || typeof predicateArg.value !== "string" || predicateArg.value.length === 0) return undefined;
  if (argIndexArg?.kind !== "literal" || typeof argIndexArg.value !== "number" || !Number.isInteger(argIndexArg.value) || argIndexArg.value < 0) return undefined;
  if (modeArg?.kind !== "literal" || typeof modeArg.value !== "string" || !FIELD_PROJECTION_MODE_SET.has(modeArg.value)) return undefined;
  return {
    fieldName: fieldArg.value,
    derivedPredicate: predicateArg.value,
    argIndex: argIndexArg.value,
    mode: modeArg.value as FieldProjectionMode
  };
}

/**
 * Resolves declarative `field_projection(fieldName, derivedPredicate, argIndex, mode)` rules
 * from derived facts, extra facts, and KB facts (in `L3 > L2.5 > L2 > L1` order), falling back
 * to `DEFAULT_FIELD_PROJECTIONS` when no declarative projection is defined for `field`.
 */
export function resolveFieldProjections(
  field: string,
  inferenceState: InferenceState
): readonly FieldProjectionSpec[] {
  const declarative: FieldProjectionSpec[] = [];
  const seenKeys = new Set<string>();

  const pushIfMatches = (args: readonly FactTerm[], truth: TruthValue | undefined) => {
    if (truth !== undefined && truth !== "true") return;
    const spec = parseFieldProjectionArgs(args);
    if (spec === undefined || spec.fieldName !== field) return;
    const key = `${spec.derivedPredicate}\u0000${spec.argIndex}\u0000${spec.mode}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    declarative.push(spec);
  };

  for (const derived of inferenceState.derivedFactsByPredicate.get(FIELD_PROJECTION_PREDICATE) ?? []) {
    pushIfMatches(derived.args, derived.truth);
  }

  for (const extra of inferenceState.extraFacts) {
    if (extra.predicate !== FIELD_PROJECTION_PREDICATE) continue;
    pushIfMatches(extra.args, extra.truth);
  }

  const kbProjections = inferenceState.kb.factsByPredicate.get(FIELD_PROJECTION_PREDICATE) ?? [];
  if (kbProjections.length > 0) {
    const ordered = [...kbProjections].sort(
      (a, b) => LAYER_PRECEDENCE[b.layer] - LAYER_PRECEDENCE[a.layer]
    );
    for (const fact of ordered) {
      pushIfMatches(fact.args, fact.truth);
    }
  }

  if (declarative.length > 0) {
    return declarative;
  }

  const fallback = DEFAULT_FIELD_PROJECTIONS.get(field);
  return fallback === undefined ? [] : [fallback];
}

function collectPredicateFacts(
  predicate: string,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): readonly ProjectionCandidateFact[] {
  const derived = inferenceState.derivedFactsByPredicate.get(predicate) ?? [];
  const extras = inferenceState.extraFacts.filter((fact) => fact.predicate === predicate);
  const observations = workingMemory.observationsByPredicate.get(predicate) ?? [];
  if (extras.length === 0 && observations.length === 0) {
    return derived;
  }
  return [
    ...derived,
    ...extras.map((fact) => ({ args: fact.args, truth: fact.truth ?? ("true" as const) })),
    ...observations.map((obs) => ({ args: obs.args, truth: obs.truth }))
  ];
}

function resolvePhraseConceptTruth(
  nodeId: string,
  conceptName: string,
  workingMemory: WorkingMemoryState
): boolean | undefined {
  const observations = workingMemory.observationsByNodeId.get(nodeId) ?? [];
  let sawPositive = false;
  for (const obs of observations) {
    if (obs.predicate !== "phrase_concept") continue;
    const conceptArg = obs.args[1];
    const polarityArg = obs.args[2];
    if (conceptArg?.kind !== "literal" || conceptArg.value !== conceptName) continue;
    if (polarityArg?.kind === "literal" && polarityArg.value === "negative") return false;
    if (polarityArg?.kind === "literal" && polarityArg.value === "positive") sawPositive = true;
  }
  return sawPositive ? true : undefined;
}

function evaluateFieldProjection(
  nodeId: string,
  spec: FieldProjectionSpec,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): JsonValue | undefined {
  const facts = collectPredicateFacts(spec.derivedPredicate, inferenceState, workingMemory);

  if (spec.mode === "truth" || spec.mode === "truth_or_phrase") {
    for (const fact of facts) {
      const targetArg = fact.args[spec.argIndex];
      if (targetArg?.kind === "nodeId" && targetArg.nodeId === nodeId) {
        if (fact.truth === "false") return false;
        if (fact.truth === "true") return true;
      }
    }
    if (spec.mode === "truth_or_phrase") {
      return resolvePhraseConceptTruth(nodeId, spec.fieldName, workingMemory);
    }
    return undefined;
  }

  if (spec.mode === "boolean" && spec.argIndex === 0) {
    for (const fact of facts) {
      const targetArg = fact.args[0];
      if (targetArg?.kind === "nodeId" && targetArg.nodeId === nodeId) {
        if (fact.truth === "false") return false;
        if (fact.truth === "true") return true;
      }
    }
    return undefined;
  }

  for (const fact of facts) {
    if (fact.truth !== "true") continue;
    const nodeArg = fact.args[0];
    if (nodeArg?.kind !== "nodeId" || nodeArg.nodeId !== nodeId) continue;
    const valueArg = fact.args[spec.argIndex];
    if (valueArg?.kind !== "literal") continue;
    const value = valueArg.value;
    if (spec.mode === "number" && typeof value === "number") return value;
    if (spec.mode === "string" && typeof value === "string") return value;
    if (spec.mode === "boolean" && typeof value === "boolean") return value;
    if (spec.mode === "literal") return value;
  }

  return undefined;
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

  const projections = resolveFieldProjections(field, inferenceState);
  for (const spec of projections) {
    const projected = evaluateFieldProjection(node.nodeId, spec, inferenceState, workingMemory);
    if (projected !== undefined) {
      return projected;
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
