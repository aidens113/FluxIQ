import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../defaults.ts";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { scorePreparedEnvironmentNode, type EnvironmentNodeScore, type PreparedEnvironmentNodeIdentity } from "../score/index.ts";
import type { EnvironmentNodeCandidateIndex } from "./candidates/index.ts";
import type { PreparedEnvironmentNodeMatch } from "./prepared.ts";
import { environmentNodeScoreLeads } from "./score-lead.ts";

/** Room for floating-point difference between a ceiling and a full score, so a candidate is never skipped by a hair. */
const CEILING_SLACK = 0.002;

/** Ceilings are visited highest first in buckets this many to a unit of normalized score. */
const BUCKETS = 100;

/**
 * `matchPreparedEnvironmentNode` over the eligible candidates of an index, with
 * the same answer. Candidates are scored in full in order of their ceiling, and
 * only while a ceiling could still win or come within `ambiguousWithin` of the
 * best full score so far; the answer is decided on full scores alone. A
 * candidate's ceiling is its most possible total over the saved side's weight,
 * the denominator every score uses, so it bounds its normalized score; one
 * sharing no weight is out of the running, as in the reference. Indexes are
 * positions in `index.candidates`. A `none` carries no `best`. With
 * `allRivals` false the search stops as soon as ambiguity is certain, and an
 * `ambiguous` answer then lists the best and the rivals found so far.
 */
export function matchIndexedEnvironmentNode(rules: EnvironmentNodeRules, saved: PreparedEnvironmentNodeIdentity, index: EnvironmentNodeCandidateIndex, eligible: (position: number) => boolean, options: { allRivals?: boolean } = {}): PreparedEnvironmentNodeMatch {
  const sameNodeAt = rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
  const ambiguousWithin = rules.identity.ambiguousWithin ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.ambiguousWithin;
  if (saved.size === 0) return { status: "none" };
  // Every score divides by the saved side's weight, rounded as the score rounds it: the possible score of any candidate.
  const possible = scorePreparedEnvironmentNode(rules, saved, new Map(), false).possibleScore;
  // Below `sameNodeAt - ambiguousWithin` a candidate can neither reach `sameNodeAt` nor come within
  // the margin of one that does, so only candidates that could reach it are found at all.
  const least = sameNodeAt - ambiguousWithin;
  // Highest ceilings first, by buckets a hundredth wide. Candidates with one identity score the same,
  // so each identity is scored once, by its first eligible position; a second eligible one is an exact tie.
  const buckets = new Map<number, Twins[]>();
  for (const { positions, total, weight } of index.reachable(saved, least)) {
    const reach = weight > 0 ? (possible > 0 ? total / possible : 0) + CEILING_SLACK : Number.NEGATIVE_INFINITY;
    if (reach < least) continue;
    const open = eligibleOf(positions, eligible, 2);
    const first = open[0];
    if (first === undefined) continue;
    const bucket = Math.floor(reach * BUCKETS);
    const twins: Twins = { first, found: open, positions };
    const members = buckets.get(bucket);
    if (members) members.push(twins);
    else buckets.set(bucket, [twins]);
  }

  const scored = new Map<number, Scored>();
  let best = -1;
  for (const bucket of [...buckets.keys()].sort((left, right) => right - left)) {
    const top = (bucket + 1) / BUCKETS;
    const leading = scored.get(best);
    if (leading && top < leading.score.normalizedScore - ambiguousWithin) break;
    // Nothing left can pass the leader, so it is the best; a rival already found settles it.
    if (leading && options.allRivals === false && top <= leading.score.normalizedScore && hasRival(scored, best, ambiguousWithin)) break;
    for (const twins of buckets.get(bucket) ?? []) {
      const position = twins.first;
      const score = scorePreparedEnvironmentNode(rules, saved, index.candidates[position] ?? new Map(), false);
      scored.set(position, { score, twins });
      const current = scored.get(best)?.score;
      if (!current || score.normalizedScore > current.normalizedScore || (score.normalizedScore === current.normalizedScore && (score.totalScore > current.totalScore || (score.totalScore === current.totalScore && position < best)))) best = position;
    }
  }
  const leader = scored.get(best)?.score;
  if (!leader || leader.normalizedScore < sameNodeAt) return { status: "none" };
  const detailed = (position: number) => scorePreparedEnvironmentNode(rules, saved, index.candidates[position] ?? new Map());
  const close = [...scored.values()]
    .filter(({ score }) => !environmentNodeScoreLeads(leader.normalizedScore, score.normalizedScore, ambiguousWithin))
    .flatMap(({ score, twins }) => (options.allRivals === false ? twins.found : eligibleOf(twins.positions, eligible)).map((position) => [position, score] as const))
    .sort(([leftPosition, left], [rightPosition, right]) => right.normalizedScore - left.normalizedScore || right.totalScore - left.totalScore || leftPosition - rightPosition);
  if (close.length > 1) return { status: "ambiguous", indexes: close.map(([position]) => position), scores: close.map(([position]) => detailed(position)) };
  return { status: "matched", index: best, score: detailed(best) };
}

/** Candidates with one identity: the first eligible position, the first two found eligible (two tie exactly), and all their positions. */
type Twins = { first: number; found: readonly number[]; positions: readonly number[] };

type Scored = { score: EnvironmentNodeScore; twins: Twins };

/** The eligible positions among `positions`, in order; with `most`, only the first that many (enough to tell whether there is more than one). */
function eligibleOf(positions: readonly number[], eligible: (position: number) => boolean, most?: number): number[] {
  const open: number[] = [];
  for (const position of positions) {
    if (most !== undefined && open.length >= most) break;
    if (eligible(position)) open.push(position);
  }
  return open;
}

/** Whether the best has a rival among the scored: an eligible twin, which ties it exactly, or another identity within the margin. */
function hasRival(scored: ReadonlyMap<number, Scored>, best: number, ambiguousWithin: number): boolean {
  const leader = scored.get(best);
  if (!leader) return false;
  if (leader.twins.found.length > 1) return true;
  for (const [position, { score }] of scored) if (position !== best && !environmentNodeScoreLeads(leader.score.normalizedScore, score.normalizedScore, ambiguousWithin)) return true;
  return false;
}
