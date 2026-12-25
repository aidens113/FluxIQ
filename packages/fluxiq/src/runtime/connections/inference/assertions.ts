import type { DerivationStep, FactAtom, TruthValue } from "@fluxiq/contracts/connections";
import { resolveBuiltinAssertions } from "./builtins.ts";
import { buildAtomKey } from "./terms.ts";
import type { UnificationContext } from "./types.ts";

/** Concrete assertion candidate from KB facts, observations, derived facts, or built-ins. */
export type CandidateAssertion = {
  readonly id: string;
  readonly atom: FactAtom;
  readonly truth: TruthValue;
  readonly derivationStep: DerivationStep;
  readonly matchStrength?: number;
};

/** Collects all deduplicated assertions matching `atom.predicate` from the unification context. */
export function collectCandidateAssertions(
  atom: FactAtom,
  context: UnificationContext
): readonly CandidateAssertion[] {
  const candidates: CandidateAssertion[] = [];
  const seenKey = new Set<string>();

  const pushCandidate = (candidate: CandidateAssertion): void => {
    const key = `${buildAtomKey(candidate.atom, candidate.truth)}::${candidate.id}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    candidates.push(candidate);
  };

  for (const builtin of resolveBuiltinAssertions(atom, context)) {
    pushCandidate(builtin);
  }

  const kbFacts = context.kb.factsByPredicate.get(atom.predicate);
  if (kbFacts !== undefined) {
    for (const fact of kbFacts) {
      const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
      const truth = fact.truth ?? "true";
      pushCandidate({
        id: fact.id,
        atom: factAtom,
        truth,
        derivationStep: {
          id: `drv_fact_${fact.id}`,
          kind: "fact",
          sourceId: fact.id,
          atom: factAtom,
          truth,
          layer: fact.layer,
          evidenceGrade: fact.evidenceGrade
        }
      });
    }
  }

  for (const fact of context.extraFacts) {
    if (fact.predicate !== atom.predicate) continue;
    const factAtom: FactAtom = { predicate: fact.predicate, args: fact.args };
    const truth = fact.truth ?? "true";
    pushCandidate({
      id: fact.id,
      atom: factAtom,
      truth,
      derivationStep: {
        id: `drv_extra_${fact.id}`,
        kind: "fact",
        sourceId: fact.id,
        atom: factAtom,
        truth,
        layer: fact.layer,
        evidenceGrade: fact.evidenceGrade
      }
    });
  }

  const observations = context.workingMemory.observationsByPredicate.get(atom.predicate);
  if (observations !== undefined) {
    for (const obs of observations) {
      const obsAtom: FactAtom = { predicate: obs.predicate, args: obs.args };
      pushCandidate({
        id: obs.id,
        atom: obsAtom,
        truth: obs.truth,
        ...(obs.matchStrength !== undefined ? { matchStrength: obs.matchStrength } : {}),
        derivationStep: {
          id: `drv_obs_${obs.id}`,
          kind: "observation",
          sourceId: obs.id,
          atom: obsAtom,
          truth: obs.truth,
          evidenceGrade: obs.evidenceGrade
        }
      });
    }
  }

  const derived = context.derivedFactsByPredicate.get(atom.predicate);
  if (derived !== undefined) {
    for (const fact of derived) {
      pushCandidate({
        id: fact.id,
        atom: { predicate: fact.predicate, args: [...fact.args] },
        truth: fact.truth,
        ...(fact.matchStrength !== undefined ? { matchStrength: fact.matchStrength } : {}),
        derivationStep: fact.derivationStep
      });
    }
  }

  return candidates;
}
