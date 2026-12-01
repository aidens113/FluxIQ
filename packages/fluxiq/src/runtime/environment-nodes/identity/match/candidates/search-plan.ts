import type { CandidateHits } from "./hits.ts";

/**
 * Room, in score units, for the rounding a full score goes through (each
 * contribution, the total, the possible score and their ratio are rounded to
 * thousandths): per unit of the saved side's weight, and per shared attribute.
 * It only ever widens a search.
 */
const ALLOWANCE = 0.002;

/** One column the saved side shares with some candidates: its weight, the most a candidate its search misses can score, and its search. */
export type CandidateSearchColumn = { weight: number; miss: number; hits: CandidateHits };

/**
 * Which candidates a search must visit: every member of the `whole` groups, and
 * each candidate a column's search finds whose group is listed for that column
 * in `through`.
 */
export type CandidateSearchPlan = { whole: number[]; through: Map<number, Set<number>> };

/**
 * Chooses the searches that find every candidate able to score `least` or more.
 *
 * A score divides by `savedWeight`, the weight of every weighted attribute the
 * saved side has, and an attribute the candidate lacks adds similarity 0.
 * Candidates are grouped by which columns they have, so a group shares the same
 * columns with the saved side. A candidate reaches `least` only if
 * `sum(weight * similarity) - least * savedWeight` is at least 0, the sum over
 * the shared columns. A candidate a column's search misses scores at most
 * `miss` there, and one it finds at most 1. With every shared column missed that
 * difference is at most `base = sum(weight * miss) - least * savedWeight`;
 * finding it in a column adds at most `gain = weight * (1 - miss)`. A group
 * whose `base` is not below 0 is visited whole. Otherwise columns are set aside,
 * the costliest searches first, while `base` plus the gains set aside stays
 * below 0: a candidate found by none of the remaining columns cannot reach
 * `least`, so only their searches run. A group that cannot reach `least` even
 * when found everywhere is skipped, and so is one that shares no column, which
 * is not in the running at all.
 */
export function candidateSearchPlan(groups: ReadonlyArray<{ readonly columns: readonly number[] }>, columns: ReadonlyMap<number, CandidateSearchColumn>, savedWeight: number, least: number): CandidateSearchPlan {
  const whole: number[] = [];
  const through = new Map<number, Set<number>>();
  groups.forEach((group, groupId) => {
    const shared = group.columns.flatMap((id) => {
      const column = columns.get(id);
      return column ? [{ id, column }] : [];
    });
    if (!shared.length) return;
    let base = -least * savedWeight;
    for (const { column } of shared) base += column.weight * column.miss;
    base += ALLOWANCE * savedWeight + ALLOWANCE * (shared.length + 2);
    if (base >= 0) {
      whole.push(groupId);
      return;
    }
    const gains = shared.map(({ id, column }) => ({ id, gain: column.weight * (1 - column.miss), cost: column.hits.cost }));
    if (base + gains.reduce((sum, entry) => sum + entry.gain, 0) < 0) return;
    gains.sort((left, right) => right.cost - left.cost || left.gain - right.gain);
    for (const { id, gain } of gains) {
      if (base + gain < 0) {
        base += gain;
        continue;
      }
      let listed = through.get(id);
      if (!listed) {
        listed = new Set();
        through.set(id, listed);
      }
      listed.add(groupId);
    }
  });
  return { whole, through };
}
