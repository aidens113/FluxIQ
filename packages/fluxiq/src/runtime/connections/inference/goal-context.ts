import type { GoalSpec, KnowledgeFact } from "@fluxiq/contracts/connections";

const EMPTY_EXTRA_FACTS: readonly KnowledgeFact[] = Object.freeze([]);

/** Builds the canonical task-context fact representing the active goal kind. */
export function buildActiveGoalKindFact(kind: GoalSpec["kind"]): KnowledgeFact {
  return {
    id: `goal_context:active_goal_kind:${kind}`,
    predicate: "active_goal_kind",
    args: [{ kind: "literal", value: kind }],
    layer: "l3_task",
    evidenceGrade: "observed_fact",
    source: "planner.goal_context"
  };
}

/** Returns true when `extraFacts` contains exactly one `active_goal_kind` fact matching `targetKind`. */
export function hasExactActiveGoalKindFact(
  extraFacts: readonly KnowledgeFact[],
  targetKind: GoalSpec["kind"]
): boolean {
  let matchCount = 0;
  for (const fact of extraFacts) {
    if (fact.predicate !== "active_goal_kind") continue;
    if (fact.args.length === 1 && fact.args[0]?.kind === "literal" && fact.args[0].value === targetKind) {
      matchCount += 1;
    } else {
      return false;
    }
  }
  return matchCount === 1;
}

/** Removes any `active_goal_kind` facts from `extraFacts`, returning the input when none exist. */
export function stripActiveGoalKindFacts(
  extraFacts: readonly KnowledgeFact[]
): readonly KnowledgeFact[] {
  if (!extraFacts.some((fact) => fact.predicate === "active_goal_kind")) return extraFacts;
  const filtered = extraFacts.filter((fact) => fact.predicate !== "active_goal_kind");
  return filtered.length === 0 ? EMPTY_EXTRA_FACTS : Object.freeze(filtered);
}

/**
 * Separates caller-supplied `extraFacts` into:
 * - `baseExtraFacts`: frozen facts without `active_goal_kind` for invariant cache lookup (preserving ref identity when clean).
 * - `effectiveExtraFacts`: frozen facts including the single authoritative `active_goal_kind(activeGoalKind)` fact.
 */
export function resolveExtraFactsForGoalKind(
  rawExtraFacts: readonly KnowledgeFact[] | undefined,
  activeGoalKind: GoalSpec["kind"] | undefined
): {
  readonly baseExtraFacts: readonly KnowledgeFact[];
  readonly effectiveExtraFacts: readonly KnowledgeFact[];
} {
  const hasAnyExtra = rawExtraFacts !== undefined && rawExtraFacts.length > 0;
  if (activeGoalKind === undefined) {
    const frozen = !hasAnyExtra
      ? EMPTY_EXTRA_FACTS
      : Object.isFrozen(rawExtraFacts)
        ? rawExtraFacts
        : Object.freeze([...rawExtraFacts]);
    return { baseExtraFacts: frozen, effectiveExtraFacts: frozen };
  }
  if (!hasAnyExtra) {
    return {
      baseExtraFacts: EMPTY_EXTRA_FACTS,
      effectiveExtraFacts: Object.freeze([buildActiveGoalKindFact(activeGoalKind)])
    };
  }
  const hasGoalKindFact = rawExtraFacts.some((fact) => fact.predicate === "active_goal_kind");
  if (!hasGoalKindFact) {
    const baseExtraFacts = Object.isFrozen(rawExtraFacts) ? rawExtraFacts : Object.freeze([...rawExtraFacts]);
    return {
      baseExtraFacts,
      effectiveExtraFacts: Object.freeze([...baseExtraFacts, buildActiveGoalKindFact(activeGoalKind)])
    };
  }
  const baseExtraFacts = stripActiveGoalKindFacts(rawExtraFacts);
  if (hasExactActiveGoalKindFact(rawExtraFacts, activeGoalKind)) {
    return {
      baseExtraFacts,
      effectiveExtraFacts: Object.isFrozen(rawExtraFacts) ? rawExtraFacts : Object.freeze([...rawExtraFacts])
    };
  }
  return {
    baseExtraFacts,
    effectiveExtraFacts: Object.freeze([...baseExtraFacts, buildActiveGoalKindFact(activeGoalKind)])
  };
}
