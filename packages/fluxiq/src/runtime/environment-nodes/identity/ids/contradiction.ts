import type { EnvironmentNodeEvidence } from "./node-evidence.ts";

/**
 * Whether two nodes are told apart by the environment itself, so that no score
 * can make them one node: a weighted attribute compared exactly (declared
 * `exact`, or a value whose own kind is `exact`) holds a value on both sides,
 * and the two differ as compared; or an `idFrom` attribute that carries no
 * weight holds a different value on both sides. An attribute present on one
 * side only says nothing. Symmetric.
 */
export function environmentNodesContradict(left: EnvironmentNodeEvidence, right: EnvironmentNodeEvidence): boolean {
  for (const [name, mine] of left.prepared) {
    const theirs = right.prepared.get(name);
    if (!theirs || (mine.compare !== "exact" && theirs.compare !== "exact")) continue;
    // A value of another kind is a different value, unless both read as the same text.
    if (!("normalized" in mine) || !("normalized" in theirs) || mine.normalized !== theirs.normalized) return true;
  }
  const count = Math.min(left.unscored.length, right.unscored.length);
  for (let at = 0; at < count; at += 1) {
    const mine = left.unscored[at];
    const theirs = right.unscored[at];
    if (mine && theirs && mine !== theirs) return true;
  }
  return false;
}
