import { k3And, k3OrAll } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { AGGREGATE_BUILTIN_PREDICATES } from "./aggregate-builtins.ts";
import { collectCandidateAssertions } from "./assertions.ts";
import { COMPUTE_BUILTIN_PREDICATES } from "./compute-builtins.ts";
import {
  fastAtomKey,
  fastTermKey,
  getOrCreateFactIndex,
  isBuiltinPredicate
} from "./fact-index.ts";
import type { FactIndex } from "./fact-index.ts";
import { FUZZY_BUILTIN_PREDICATES } from "./fuzzy-builtins.ts";
import {
  compareBindings,
  factTermsEqual,
  isGroundAtom,
  sortBindings,
  substituteAtom,
  termMatchesValueType
} from "./terms.ts";
import type {
  Bindings,
  CandidateAssertion,
  ClauseBindingMatch,
  ClauseEvaluationResult,
  MutableBindings,
  UnificationContext
} from "./types.ts";

const EMPTY_VAR_SET: ReadonlySet<string> = Object.freeze(new Set<string>());

type GroundTruthBucket = {
  readonly bindings: Bindings;
  rep: CandidateAssertion;
  truth: TruthValue;
  extra?: CandidateAssertion[];
};

function unifyAtomArgsInternal(
  patternArgs: readonly FactTerm[],
  candidateArgs: readonly FactTerm[],
  initialBindings: Bindings,
  isSubtypeOf: (child: string, ancestor: string) => boolean,
  canonicalize: boolean
): Bindings | undefined {
  if (patternArgs.length !== candidateArgs.length) return undefined;

  let next: MutableBindings | undefined;
  for (let index = 0; index < patternArgs.length; index += 1) {
    const patternTerm = patternArgs[index];
    const candidateTerm = candidateArgs[index];
    if (patternTerm === undefined || candidateTerm === undefined) return undefined;

    if (patternTerm.kind === "variable") {
      const bound = next !== undefined ? next[patternTerm.name] : initialBindings[patternTerm.name];
      if (bound !== undefined) {
        if (!factTermsEqual(bound, candidateTerm)) return undefined;
      } else {
        if (!termMatchesValueType(candidateTerm, patternTerm.valueType, isSubtypeOf)) {
          return undefined;
        }
        if (next === undefined) {
          next = { ...initialBindings };
        }
        next[patternTerm.name] = candidateTerm;
      }
      continue;
    }

    if (candidateTerm.kind === "variable") return undefined;
    if (!factTermsEqual(patternTerm, candidateTerm)) return undefined;
  }

  if (next === undefined) {
    return canonicalize ? sortBindings(initialBindings) : initialBindings;
  }
  return canonicalize ? sortBindings(next) : next;
}

/** Attempts to unify a pattern FactAtom's arguments against a concrete candidate atom's arguments. */
export function unifyAtomArgs(
  patternArgs: readonly FactTerm[],
  candidateArgs: readonly FactTerm[],
  initialBindings: Bindings,
  isSubtypeOf: (child: string, ancestor: string) => boolean
): Bindings | undefined {
  return unifyAtomArgsInternal(patternArgs, candidateArgs, initialBindings, isSubtypeOf, true);
}

function mergeBucketTruth(current: TruthValue, incoming: TruthValue): TruthValue {
  if (current === "false" || incoming === "false") return "false";
  if (current === "true" || incoming === "true") return "true";
  return "unknown";
}

function selectRepresentativeAssertion(
  assertions: readonly CandidateAssertion[],
  targetTruth: TruthValue
): CandidateAssertion | undefined {
  let best: CandidateAssertion | undefined;
  for (const entry of assertions) {
    if (entry.truth !== targetTruth) continue;
    if (best === undefined || compareCodeUnits(entry.id, best.id) < 0) {
      best = entry;
    }
  }
  return best;
}

function isIndexedAssertion(
  entry: CandidateAssertion
): entry is CandidateAssertion & { readonly groundKey: string } {
  return typeof (entry as { readonly groundKey?: unknown }).groundKey === "string";
}

function evaluateClauseForMatch(
  clause: ConditionClause,
  context: UnificationContext,
  factIndex: FactIndex,
  incoming: ClauseBindingMatch,
  sortOutput: boolean
): { readonly truth: TruthValue; readonly nextMatches: readonly ClauseBindingMatch[] } {
  const substituted = substituteAtom(clause.atom, incoming.bindings);
  const expectedTruth: TruthValue = clause.expectedTruth ?? "true";
  const assertions = isBuiltinPredicate(substituted.predicate)
    ? collectCandidateAssertions(substituted, context)
    : factIndex.lookupCandidates(substituted);

  if (expectedTruth === "unknown") {
    for (const assertion of assertions) {
      const unified = unifyAtomArgsInternal(
        substituted.args,
        assertion.atom.args,
        incoming.bindings,
        context.kb.isSubtypeOf,
        false
      );
      if (unified === undefined) continue;
      if (assertion.truth !== "unknown") {
        return { truth: "false", nextMatches: [] };
      }
    }
    const atomIsComplete = context.isAtomComplete?.(substituted) ?? true;
    if (!atomIsComplete) {
      return { truth: "unknown", nextMatches: [] };
    }
    return { truth: "true", nextMatches: [incoming] };
  }

  if (assertions.length === 0) {
    return { truth: "unknown", nextMatches: [] };
  }

  // Fast path for the common 1-candidate join (no bucket Map allocation).
  if (assertions.length === 1) {
    const assertion = assertions[0]!;
    const unified = unifyAtomArgsInternal(
      substituted.args,
      assertion.atom.args,
      incoming.bindings,
      context.kb.isSubtypeOf,
      sortOutput
    );
    if (unified === undefined) {
      return { truth: "unknown", nextMatches: [] };
    }
    if (assertion.truth !== expectedTruth) {
      return { truth: assertion.truth === "unknown" ? "unknown" : "false", nextMatches: [] };
    }
    return {
      truth: "true",
      nextMatches: [
        {
          bindings: unified,
          truth: "true",
          derivationSteps: [...incoming.derivationSteps, assertion.derivationStep],
          supportingIds: [...incoming.supportingIds, assertion.id],
          matchStrengths:
            assertion.matchStrength !== undefined
              ? [...incoming.matchStrengths, assertion.matchStrength]
              : incoming.matchStrengths
        }
      ]
    };
  }

  const bucketsByGroundKey = new Map<string, GroundTruthBucket>();
  for (const assertion of assertions) {
    const unified = unifyAtomArgsInternal(
      substituted.args,
      assertion.atom.args,
      incoming.bindings,
      context.kb.isSubtypeOf,
      sortOutput
    );
    if (unified === undefined) continue;
    const groundKey = isIndexedAssertion(assertion)
      ? assertion.groundKey
      : fastAtomKey(assertion.atom);
    const existing = bucketsByGroundKey.get(groundKey);
    if (existing !== undefined) {
      if (existing.extra === undefined) {
        existing.extra = [existing.rep, assertion];
      } else {
        existing.extra.push(assertion);
      }
      existing.truth = mergeBucketTruth(existing.truth, assertion.truth);
    } else {
      bucketsByGroundKey.set(groundKey, {
        bindings: unified,
        rep: assertion,
        truth: assertion.truth
      });
    }
  }

  if (bucketsByGroundKey.size === 0) {
    return { truth: "unknown", nextMatches: [] };
  }

  const nextMatches: ClauseBindingMatch[] = [];
  const branchTruths: TruthValue[] = [];

  for (const bucket of bucketsByGroundKey.values()) {
    const actualTruth = bucket.truth;
    if (actualTruth === expectedTruth) {
      const rep =
        bucket.extra !== undefined
          ? selectRepresentativeAssertion(bucket.extra, actualTruth)
          : bucket.rep;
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
            : incoming.matchStrengths
      });
    } else if (actualTruth === "unknown") {
      branchTruths.push("unknown");
    } else {
      branchTruths.push("false");
    }
  }

  return { truth: k3OrAll(branchTruths), nextMatches };
}

function fastBindingKey(bindings: Bindings, sortedVarNames: readonly string[]): string {
  let key = "";
  for (let i = 0; i < sortedVarNames.length; i += 1) {
    const name = sortedVarNames[i]!;
    const term = bindings[name];
    if (term === undefined) continue;
    const termKey = fastTermKey(term) ?? "";
    key += `${name.length}:${name}=${termKey.length}:${termKey}|`;
  }
  return key;
}

function deduplicateMatchesFast(matches: readonly ClauseBindingMatch[]): ClauseBindingMatch[] {
  if (matches.length <= 1) return [...matches];
  const sortedVarNames = Object.keys(matches[0]!.bindings).sort(compareCodeUnits);
  const byKey = new Map<string, ClauseBindingMatch>();

  for (const match of matches) {
    const key = fastBindingKey(match.bindings, sortedVarNames);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, match);
    } else if (compareCodeUnits(match.supportingIds.join(","), existing.supportingIds.join(",")) < 0) {
      byKey.set(key, match);
    }
  }
  return [...byKey.values()];
}

function finalizeMatches(matches: readonly ClauseBindingMatch[]): ClauseBindingMatch[] {
  const canonical: ClauseBindingMatch[] = matches.map((match) => ({
    ...match,
    bindings: sortBindings(match.bindings),
    matchStrengths: [...match.matchStrengths]
  }));
  canonical.sort((left, right) => {
    const bindingOrder = compareBindings(left.bindings, right.bindings);
    if (bindingOrder !== 0) return bindingOrder;
    return compareCodeUnits(left.supportingIds.join(","), right.supportingIds.join(","));
  });
  return canonical;
}

function collectClauseVars(clause: ConditionClause): readonly string[] {
  const vars = new Set<string>();
  for (const arg of clause.atom.args) {
    if (arg.kind === "variable") vars.add(arg.name);
  }
  return [...vars];
}

function isArgBound(term: FactTerm | undefined, boundVars: ReadonlySet<string>): boolean {
  if (term === undefined) return false;
  return term.kind !== "variable" || boundVars.has(term.name);
}

function areInputArgsBound(atom: FactAtom, boundVars: ReadonlySet<string>): boolean {
  const { predicate, args } = atom;
  if (predicate === "context_matches") {
    return args.length === 2 && isArgBound(args[1], boundVars);
  }
  if (predicate === "text_contains" || predicate === "matches_query") {
    return (args.length === 2 || args.length === 3) && isArgBound(args[args.length - 1], boundVars);
  }
  if (predicate === "format_valid" || predicate === "temporal_rel" || FUZZY_BUILTIN_PREDICATES.has(predicate)) {
    return args.every((arg) => isArgBound(arg, boundVars));
  }
  if (COMPUTE_BUILTIN_PREDICATES.has(predicate)) {
    if (predicate === "math_eval" && args[0]?.kind === "literal") {
      const op = args[0].value;
      if (
        op === "gt" ||
        op === "gte" ||
        op === "lt" ||
        op === "lte" ||
        (op === "within_tolerance" && args.length === 4)
      ) {
        return args.every((arg) => isArgBound(arg, boundVars));
      }
    }
    return args.slice(0, -1).every((arg) => isArgBound(arg, boundVars));
  }
  if (AGGREGATE_BUILTIN_PREDICATES.has(predicate)) {
    if (predicate === "set_subset" || predicate === "forall_matching") {
      return args.every((arg) => isArgBound(arg, boundVars));
    }
    return args.slice(0, -1).every((arg) => isArgBound(arg, boundVars));
  }
  return true;
}

function hasOtherClauseBindingVars(
  candidateIndex: number,
  unboundVars: readonly string[],
  remaining: readonly number[],
  clauses: readonly ConditionClause[],
  clauseVarsList: readonly (readonly string[])[]
): boolean {
  for (const otherIdx of remaining) {
    if (otherIdx === candidateIndex) continue;
    const otherClause = clauses[otherIdx]!;
    if ((otherClause.expectedTruth ?? "true") === "unknown") continue;
    const otherVars = clauseVarsList[otherIdx]!;
    for (const v of unboundVars) {
      if (otherVars.includes(v)) return true;
    }
  }
  return false;
}

function selectNextClauseIndex(
  remaining: readonly number[],
  clauses: readonly ConditionClause[],
  clauseVarsList: readonly (readonly string[])[],
  boundVars: ReadonlySet<string>,
  seedBindings: Bindings,
  activeMatchCount: number,
  context: UnificationContext,
  factIndex: FactIndex
): number {
  if (remaining.length === 1) return 0;

  let bestPos = 0;
  let bestDeferred = true;
  let bestCost = Number.POSITIVE_INFINITY;
  let bestOrigIdx = Number.POSITIVE_INFINITY;

  for (let pos = 0; pos < remaining.length; pos += 1) {
    const origIdx = remaining[pos]!;
    const clause = clauses[origIdx]!;
    const expectedTruth: TruthValue = clause.expectedTruth ?? "true";
    const vars = clauseVarsList[origIdx]!;
    let deferred = false;
    let cost = 50;

    if (expectedTruth === "unknown") {
      const unbound = vars.filter((v) => !boundVars.has(v));
      if (
        unbound.length > 0 &&
        hasOtherClauseBindingVars(origIdx, unbound, remaining, clauses, clauseVarsList)
      ) {
        deferred = true;
        cost = 10_000;
      } else {
        cost = 0.5;
      }
    } else if (isBuiltinPredicate(clause.atom.predicate)) {
      const pred = clause.atom.predicate;
      if (pred === "input_binding") {
        const keyArg = clause.atom.args[0];
        if (keyArg !== undefined && keyArg.kind === "literal" && typeof keyArg.value === "string") {
          cost = Object.hasOwn(context.inputBindings, keyArg.value) ? 1 : 0;
        } else if (isArgBound(keyArg, boundVars)) {
          cost = 1;
        } else {
          cost = Object.keys(context.inputBindings).length;
        }
      } else if (!areInputArgsBound(clause.atom, boundVars)) {
        deferred = true;
        cost = 10_000;
      } else if (pred === "context_matches") {
        const keyArg = clause.atom.args[0];
        if (keyArg !== undefined && keyArg.kind === "literal" && typeof keyArg.value === "string") {
          if (!Object.hasOwn(context.workingMemory.context, keyArg.value)) {
            cost = 0;
          } else {
            cost = 1;
          }
        } else {
          cost = 1;
        }
      } else if (pred === "text_contains" || pred === "matches_query") {
        cost = isArgBound(clause.atom.args[0], boundVars)
          ? 2
          : 1_000 + context.workingMemory.nodes.size;
      } else if (COMPUTE_BUILTIN_PREDICATES.has(pred)) {
        cost = 1;
      } else if (FUZZY_BUILTIN_PREDICATES.has(pred)) {
        cost = 2;
      } else if (AGGREGATE_BUILTIN_PREDICATES.has(pred)) {
        cost = 3;
      } else {
        const anyBound = clause.atom.args.some((arg) => isArgBound(arg, boundVars));
        if (!anyBound) {
          deferred = true;
          cost = 5_000;
        } else {
          cost = 50;
        }
      }
    } else {
      if (!factIndex.hasAnyAssertions(clause.atom.predicate)) {
        cost = 0;
      } else if (activeMatchCount === 1) {
        const substituted = substituteAtom(clause.atom, seedBindings);
        const est = factIndex.estimateCardinality(substituted, EMPTY_VAR_SET);
        cost = est.count;
      } else {
        const est = factIndex.estimateCardinality(clause.atom, boundVars);
        cost = est.avgFanOut;
      }
    }

    const better =
      (bestDeferred && !deferred) ||
      (bestDeferred === deferred && (cost < bestCost || (cost === bestCost && origIdx < bestOrigIdx)));
    if (better) {
      bestPos = pos;
      bestDeferred = deferred;
      bestCost = cost;
      bestOrigIdx = origIdx;
      if (!deferred && cost === 0) {
        return bestPos;
      }
    }
  }

  return bestPos;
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
 * Evaluates a conjunction of ConditionClauses under Kleene strong K3 truth (`true | false | unknown`)
 * using hash-indexed lookups and selective join ordering, returning deterministic sorted matches.
 */
export function evaluateConditionClauses(
  clauses: readonly ConditionClause[],
  context: UnificationContext,
  initialBindings: Bindings = {}
): ClauseEvaluationResult {
  const seedBindings = sortBindings(initialBindings);
  const seed: ClauseBindingMatch = {
    bindings: seedBindings,
    truth: "true",
    derivationSteps: [],
    supportingIds: [],
    matchStrengths: []
  };

  if (clauses.length === 0) {
    return { truth: "true", matches: [seed], failedConditions: [] };
  }

  const factIndex = getOrCreateFactIndex(context);
  const effectiveContext: UnificationContext =
    context.factIndex === factIndex ? context : { ...context, factIndex };

  let activeMatches: ClauseBindingMatch[] = [seed];
  const failedConditions: ConditionClause[] = [];
  let accumulatedTruth: TruthValue = "true";

  if (clauses.length === 1) {
    const clause = clauses[0]!;
    const outcome = evaluateClauseForMatch(clause, effectiveContext, factIndex, seed, true);
    if (outcome.nextMatches.length === 0) {
      return {
        truth: outcome.truth === "true" ? "unknown" : outcome.truth,
        matches: [],
        failedConditions: [clause]
      };
    }
    return {
      truth: "true",
      matches: finalizeMatches(deduplicateMatchesFast(outcome.nextMatches)),
      failedConditions: []
    };
  }

  const clauseVarsList = clauses.map(collectClauseVars);
  const boundVars = new Set<string>(Object.keys(seedBindings));
  const remaining: number[] = [];
  for (let i = 0; i < clauses.length; i += 1) {
    remaining.push(i);
  }

  while (remaining.length > 0) {
    if (activeMatches.length === 0) {
      remaining.sort((a, b) => a - b);
      for (const origIdx of remaining) {
        const clause = clauses[origIdx]!;
        const substituted = substituteAtom(clause.atom, seedBindings);
        if (isGroundAtom(substituted)) {
          const groundCheck = evaluateClauseForMatch(clause, effectiveContext, factIndex, seed, false);
          if (groundCheck.truth === "false") {
            accumulatedTruth = k3And(accumulatedTruth, "false");
            failedConditions.push(clause);
          } else if (groundCheck.truth === "unknown") {
            failedConditions.push(clause);
          }
        }
      }
      break;
    }

    const pickPos = selectNextClauseIndex(
      remaining,
      clauses,
      clauseVarsList,
      boundVars,
      seedBindings,
      activeMatches.length,
      effectiveContext,
      factIndex
    );
    const origIdx = remaining.splice(pickPos, 1)[0]!;
    const clause = clauses[origIdx]!;

    const nextMatches: ClauseBindingMatch[] = [];
    const clauseTruths: TruthValue[] = [];
    for (const incoming of activeMatches) {
      const outcome = evaluateClauseForMatch(clause, effectiveContext, factIndex, incoming, false);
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
      activeMatches = deduplicateMatchesFast(nextMatches);
      for (const varName of clauseVarsList[origIdx]!) {
        boundVars.add(varName);
      }
    }
  }

  if (activeMatches.length > 0) {
    return { truth: "true", matches: finalizeMatches(activeMatches), failedConditions: [] };
  }
  return {
    truth: accumulatedTruth === "true" ? "unknown" : accumulatedTruth,
    matches: [],
    failedConditions
  };
}
