import type { FactAtom } from "@fluxiq/contracts/connections";
import { resolveBuiltinAssertions } from "./builtins.ts";
import { fastAtomKey, getOrCreateFactIndex, isBuiltinPredicate } from "./fact-index.ts";
import type { CandidateAssertion, UnificationContext } from "./types.ts";

export type { CandidateAssertion } from "./types.ts";

/** Collects all deduplicated assertions matching `atom.predicate` using the indexed hash table. */
export function collectCandidateAssertions(
  atom: FactAtom,
  context: UnificationContext
): readonly CandidateAssertion[] {
  const index = getOrCreateFactIndex(context);
  const indexed = index.lookupCandidates(atom);

  if (!isBuiltinPredicate(atom.predicate)) {
    return indexed;
  }

  const builtins = resolveBuiltinAssertions(atom, context);
  if (builtins.length === 0) return indexed;
  if (indexed.length === 0) return builtins;

  const candidates: CandidateAssertion[] = [];
  const seenKey = new Set<string>();

  for (const builtin of builtins) {
    const key = `${fastAtomKey(builtin.atom, builtin.truth)}::${builtin.id}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    candidates.push(builtin);
  }
  for (const entry of indexed) {
    const key = `${entry.groundKey}=${entry.truth}::${entry.id}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    candidates.push(entry);
  }
  return candidates;
}
