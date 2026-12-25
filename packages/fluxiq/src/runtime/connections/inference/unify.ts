import { k3And, k3OrAll } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { collectCandidateAssertions } from "./assertions.ts";
import type { CandidateAssertion } from "./assertions.ts";
import {
  buildAtomKey,
  compareBindings,
  factTermsEqual,
  isGroundAtom,
  sortBindings,
  substituteAtom,
  termMatchesValueType
} from "./terms.ts";
import type {
  Bindings,
  ClauseBindingMatch,
  ClauseEvaluationResult,
  MutableBindings,
  UnificationContext
} from "./types.ts";

type GroundTruthBucket = {
  readonly bindings: Bindings;
  readonly assertions: CandidateAssertion[];
};

/** Attempts to unify a pattern FactAtom's arguments against a concrete candidate atom's arguments. */
export function unifyAtomArgs(
  patternArgs: readonly FactTerm[],
  candidateArgs: readonly FactTerm[],
  initialBindings: Bindings,
  isSubtypeOf: (child: string, ancestor: string) => boolean
): Bindings | undefined {
  if (patternArgs.length !== candidateArgs.length) return undefined;

  const next: MutableBindings = { ...initialBindings };
  for (let index = 0; index < patternArgs.length; index += 1) {
    const patternTerm = patternArgs[index];
    const candidateTerm = candidateArgs[index];
    if (patternTerm === undefined || candidateTerm === undefined) return undefined;

    if (patternTerm.kind === "variable") {
      const bound = next[patternTerm.name];
      if (bound !== undefined) {
        if (!factTermsEqual(bound, candidateTerm)) return undefined;
      } else {
        if (!termMatchesValueType(candidateTerm, patternTerm.valueType, isSubtypeOf)) {
          return undefined;
        }
        next[patternTerm.name] = candidateTerm;
      }
      continue;
    }

    if (candidateTerm.kind === "variable") return undefined;
    if (!factTermsEqual(patternTerm, candidateTerm)) return undefined;
  }

  return sortBindings(next);
}

function effectiveTruthForBucket(assertions: readonly CandidateAssertion[]): TruthValue {
  let sawTrue = false;
  for (const assertion of assertions) {
    if (assertion.truth === "false") return "false";
    if (assertion.truth === "true") sawTrue = true;
  }
  return sawTrue ? "true" : "unknown";
}

function selectRepresentativeAssertion(
  assertions: readonly CandidateAssertion[],
  targetTruth: TruthValue
): CandidateAssertion | undefined {
  const matching = assertions
    .filter((entry) => entry.truth === targetTruth)
    .sort((left, right) => compareCodeUnits(left.id, right.id));
  return matching[0];
}

function evaluateClauseForMatch(
  clause: ConditionClause,
  context: UnificationContext,
  incoming: ClauseBindingMatch
): { readonly truth: TruthValue; readonly nextMatches: readonly ClauseBindingMatch[] } {
  const substituted = substituteAtom(clause.atom, incoming.bindings);
  const expectedTruth: TruthValue = clause.expectedTruth ?? "true";
  const assertions = collectCandidateAssertions(substituted, context);

  const bucketsByGroundKey = new Map<string, GroundTruthBucket>();
  for (const assertion of assertions) {
    const unified = unifyAtomArgs(
      substituted.args,
      assertion.atom.args,
      incoming.bindings,
      context.kb.isSubtypeOf
    );
    if (unified === undefined) continue;
    const groundKey = buildAtomKey(assertion.atom);
    const existing = bucketsByGroundKey.get(groundKey);
    if (existing !== undefined) {
      existing.assertions.push(assertion);
    } else {
      bucketsByGroundKey.set(groundKey, { bindings: unified, assertions: [assertion] });
    }
  }

  if (expectedTruth === "unknown") {
    for (const bucket of bucketsByGroundKey.values()) {
      if (effectiveTruthForBucket(bucket.assertions) !== "unknown") {
        return { truth: "false", nextMatches: [] };
      }
    }
    const atomIsComplete = context.isAtomComplete?.(substituted) ?? true;
    if (!atomIsComplete) {
      return { truth: "unknown", nextMatches: [] };
    }
    return { truth: "true", nextMatches: [incoming] };
  }

  if (bucketsByGroundKey.size === 0) {
    return { truth: "unknown", nextMatches: [] };
  }

  const nextMatches: ClauseBindingMatch[] = [];
  const branchTruths: TruthValue[] = [];

  for (const groundKey of [...bucketsByGroundKey.keys()].sort(compareCodeUnits)) {
    const bucket = bucketsByGroundKey.get(groundKey);
    if (bucket === undefined) continue;
    const actualTruth = effectiveTruthForBucket(bucket.assertions);
    if (actualTruth === expectedTruth) {
      const rep = selectRepresentativeAssertion(bucket.assertions, actualTruth);
      if (rep === undefined) continue;
      branchTruths.push("true");
      nextMatches.push({
        bindings: bucket.bindings,
        truth: "true",
        derivationSteps: [...incoming.derivationSteps, rep.derivationStep],
        supportingIds: [...incoming.supportingIds, rep.id],
        matchStrengths:
          rep.matchStrength !== undefined
            ? [...incoming.matchStrengths, rep.matchStrength]
            : [...incoming.matchStrengths]
      });
    } else if (actualTruth === "unknown") {
      branchTruths.push("unknown");
    } else {
      branchTruths.push("false");
    }
  }

  return { truth: k3OrAll(branchTruths), nextMatches };
}

function deduplicateMatches(matches: readonly ClauseBindingMatch[]): ClauseBindingMatch[] {
  const sorted = [...matches].sort((left, right) => {
    const bindingOrder = compareBindings(left.bindings, right.bindings);
    if (bindingOrder !== 0) return bindingOrder;
    return compareCodeUnits(left.supportingIds.join(","), right.supportingIds.join(","));
  });

  const deduped: ClauseBindingMatch[] = [];
  const seenBindings = new Set<string>();
  for (const match of sorted) {
    const key = Object.entries(match.bindings)
      .map(
        ([name, term]) =>
          `${name}=${term.kind === "nodeId" ? term.nodeId : term.kind === "literal" ? String(term.value) : term.name}`
      )
      .join("|");
    if (seenBindings.has(key)) continue;
    seenBindings.add(key);
    deduped.push(match);
  }
  return deduped;
}

/**
 * Unifies a single FactAtom against facts (including transitive `is_a`), observations,
 * derived facts, and built-in read-only predicates, returning all deterministic sorted matches.
 */
export function unifyAtom(
  atom: FactAtom,
  context: UnificationContext,
  initialBindings: Bindings = {},
  expectedTruth: TruthValue = "true"
): readonly ClauseBindingMatch[] {
  return evaluateConditionClauses([{ atom, expectedTruth }], context, initialBindings).matches;
}

/**
 * Evaluates a conjunction of ConditionClauses under Kleene strong K3 truth (`true | false | unknown`),
 * returning all deterministic sorted binding sets and any failed conditions.
 */
export function evaluateConditionClauses(
  clauses: readonly ConditionClause[],
  context: UnificationContext,
  initialBindings: Bindings = {}
): ClauseEvaluationResult {
  const seed: ClauseBindingMatch = {
    bindings: sortBindings(initialBindings),
    truth: "true",
    derivationSteps: [],
    supportingIds: [],
    matchStrengths: []
  };

  if (clauses.length === 0) {
    return { truth: "true", matches: [seed], failedConditions: [] };
  }

  let activeMatches: ClauseBindingMatch[] = [seed];
  const failedConditions: ConditionClause[] = [];
  let accumulatedTruth: TruthValue = "true";

  for (const clause of clauses) {
    if (activeMatches.length === 0) {
      const substituted = substituteAtom(clause.atom, seed.bindings);
      if (isGroundAtom(substituted)) {
        const groundCheck = evaluateClauseForMatch(clause, context, seed);
        if (groundCheck.truth === "false") {
          accumulatedTruth = k3And(accumulatedTruth, "false");
          failedConditions.push(clause);
        } else if (groundCheck.truth === "unknown") {
          failedConditions.push(clause);
        }
      }
      continue;
    }

    const nextMatches: ClauseBindingMatch[] = [];
    const clauseTruths: TruthValue[] = [];
    for (const incoming of activeMatches) {
      const outcome = evaluateClauseForMatch(clause, context, incoming);
      clauseTruths.push(outcome.truth);
      for (const match of outcome.nextMatches) {
        nextMatches.push(match);
      }
    }

    accumulatedTruth = k3And(accumulatedTruth, k3OrAll(clauseTruths));
    if (nextMatches.length === 0) {
      failedConditions.push(clause);
      activeMatches = [];
    } else {
      activeMatches = deduplicateMatches(nextMatches);
    }
  }

  if (activeMatches.length > 0) {
    return { truth: "true", matches: activeMatches, failedConditions: [] };
  }
  return {
    truth: accumulatedTruth === "true" ? "unknown" : accumulatedTruth,
    matches: [],
    failedConditions
  };
}
