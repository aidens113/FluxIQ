import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { AGGREGATE_BUILTIN_PREDICATES, resolveAggregateBuiltin } from "./aggregate-builtins.ts";
import { COMPUTE_BUILTIN_PREDICATES, resolveComputeBuiltin } from "./compute-builtins.ts";
import { FUZZY_BUILTIN_PREDICATES, resolveFuzzyBuiltin } from "./fuzzy-builtins.ts";
import { resolveDisjointExclusionForIsA, resolveRelationalBuiltin } from "./relational-builtins.ts";
import { resolveContextMatches, resolveMatchesQuery, resolveTextContains } from "./text-match.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import type { UnificationContext } from "./types.ts";

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function buildFactStep(id: string, sourceId: string, atom: FactAtom, truth: TruthValue): DerivationStep {
  return {
    id,
    kind: "fact",
    sourceId,
    atom,
    truth,
    layer: "l1_global",
    evidenceGrade: "promoted"
  };
}

function buildObservationStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue
): DerivationStep {
  return {
    id,
    kind: "observation",
    sourceId,
    atom,
    truth,
    evidenceGrade: "observed_fact"
  };
}

function resolveTransitiveIsA(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  if (atom.args.length !== 2) return [];
  const childTerm = atom.args[0];
  const ancestorTerm = atom.args[1];
  if (childTerm === undefined || ancestorTerm === undefined) return [];

  const { kb } = context;
  const results: BuiltinAssertion[] = [];
  const emittedPairs = new Set<string>();

  const emitPair = (child: string, ancestor: string): void => {
    const pairKey = `${child}=>${ancestor}`;
    if (emittedPairs.has(pairKey)) return;
    emittedPairs.add(pairKey);

    const directFact = kb.factsByPredicate
      .get("is_a")
      ?.find(
        (fact) =>
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === child &&
          fact.args[1]?.kind === "literal" &&
          fact.args[1].value === ancestor
      );
    const sourceId = directFact?.id ?? `taxonomy:is_a:${child}:${ancestor}`;
    const groundedAtom: FactAtom = {
      predicate: "is_a",
      args: [literalTerm(child), literalTerm(ancestor)]
    };
    results.push({
      id: sourceId,
      atom: groundedAtom,
      truth: "true",
      derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, "true")
    });
  };

  if (childTerm.kind === "literal" && typeof childTerm.value === "string") {
    const child = childTerm.value;
    if (ancestorTerm.kind === "literal" && typeof ancestorTerm.value === "string") {
      if (kb.isSubtypeOf(child, ancestorTerm.value)) {
        emitPair(child, ancestorTerm.value);
      }
      return results;
    }
    if (ancestorTerm.kind === "variable") {
      const candidates = new Set<string>([child]);
      for (const ancestor of kb.ancestorsOf(child)) {
        candidates.add(ancestor);
      }
      for (const ancestor of [...candidates].sort(compareCodeUnits)) {
        emitPair(child, ancestor);
      }
      return results;
    }
    return results;
  }

  if (ancestorTerm.kind === "literal" && typeof ancestorTerm.value === "string") {
    const ancestor = ancestorTerm.value;
    const allConcepts = new Set<string>([ancestor, ...kb.descendantsOf(ancestor)]);
    for (const concept of [...allConcepts].sort(compareCodeUnits)) {
      emitPair(concept, ancestor);
    }
    return results;
  }

  for (const concept of [...kb.directParentsByConcept.keys()].sort(compareCodeUnits)) {
    for (const ancestor of [...kb.ancestorsOf(concept)].sort(compareCodeUnits)) {
      emitPair(concept, ancestor);
    }
  }
  return results;
}

function resolveInputBinding(atom: FactAtom, context: UnificationContext): readonly BuiltinAssertion[] {
  if (atom.args.length !== 2) return [];
  const keyTerm = atom.args[0];
  if (keyTerm === undefined) return [];

  const keys =
    keyTerm.kind === "literal" && typeof keyTerm.value === "string"
      ? Object.hasOwn(context.inputBindings, keyTerm.value)
        ? [keyTerm.value]
        : []
      : Object.keys(context.inputBindings).sort(compareCodeUnits);

  const results: BuiltinAssertion[] = [];
  for (const key of keys) {
    const raw = context.inputBindings[key];
    if (
      typeof raw !== "string" &&
      typeof raw !== "number" &&
      typeof raw !== "boolean" &&
      raw !== null
    ) {
      continue;
    }
    const sourceId = `input_binding:${key}`;
    const groundedAtom: FactAtom = {
      predicate: "input_binding",
      args: [literalTerm(key), literalTerm(raw)]
    };
    results.push({
      id: sourceId,
      atom: groundedAtom,
      truth: "true",
      derivationStep: buildObservationStep(`drv_${sourceId}`, sourceId, groundedAtom, "true")
    });
  }
  return results;
}

/** Resolves read-only built-in predicates (taxonomy, relational closures, computational built-ins, and text/query matchers). */
export function resolveBuiltinAssertions(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  if (atom.predicate === "is_a") {
    return [
      ...resolveTransitiveIsA(atom, context),
      ...resolveDisjointExclusionForIsA(atom, context)
    ];
  }
  if (atom.predicate === "input_binding") return resolveInputBinding(atom, context);
  if (atom.predicate === "text_contains") return resolveTextContains(atom, context);
  if (atom.predicate === "matches_query") return resolveMatchesQuery(atom, context);
  if (atom.predicate === "context_matches") return resolveContextMatches(atom, context);
  if (COMPUTE_BUILTIN_PREDICATES.has(atom.predicate)) {
    return resolveComputeBuiltin(atom, context);
  }
  if (AGGREGATE_BUILTIN_PREDICATES.has(atom.predicate)) {
    return resolveAggregateBuiltin(atom, context);
  }
  if (FUZZY_BUILTIN_PREDICATES.has(atom.predicate)) {
    return resolveFuzzyBuiltin(atom);
  }
  return resolveRelationalBuiltin(atom, context);
}
