import { NO_CANDIDATE_HITS, type CandidateHits } from "./hits.ts";

/** Allowance for floating-point error in a required overlap, so rounding can only widen a search. */
const EPSILON = 1e-9;

/**
 * Which candidates hold each token (a word, segment, item or pair), listed by
 * how many distinct tokens the candidate holds in all.
 *
 * `similar` finds every candidate whose token set has an overlap (shared over
 * union) of at least a threshold with a given set, by prefix filtering: for a
 * candidate of `c` tokens against a given set of `s`, an overlap of at least
 * `t` needs at least `o = ceil(t (s + c) / (1 + t))` shared tokens, so it shares
 * at least one of any `s - o + 1` of the given tokens. Those are taken rarest
 * first, and only candidates of that size listed under them are visited. The
 * result is a superset of the candidates that reach the threshold.
 */
export class TokenPostings {
  readonly #lists = new Map<string, Map<number, number[]>>();
  readonly #counts = new Map<string, number>();
  readonly #sizes = new Set<number>();

  add(position: number, tokens: Iterable<string>, size: number): void {
    if (size <= 0) return;
    this.#sizes.add(size);
    for (const token of tokens) {
      let bySize = this.#lists.get(token);
      if (!bySize) {
        bySize = new Map();
        this.#lists.set(token, bySize);
      }
      const list = bySize.get(size);
      if (list) list.push(position);
      else bySize.set(size, [position]);
      this.#counts.set(token, (this.#counts.get(token) ?? 0) + 1);
    }
  }

  /** Every candidate holding at least one of the tokens. */
  any(tokens: readonly string[]): CandidateHits {
    const lists = tokens.flatMap((token) => [...(this.#lists.get(token)?.values() ?? [])]);
    return listedHits(lists);
  }

  /**
   * A superset of the candidates whose overlap with `tokens` is at least
   * `threshold`, which must be above 0: an overlap needs a shared token then.
   */
  similar(tokens: ReadonlySet<string>, threshold: number): CandidateHits {
    const given = tokens.size;
    if (!given) return NO_CANDIDATE_HITS;
    const rarest = [...tokens].sort((left, right) => (this.#counts.get(left) ?? 0) - (this.#counts.get(right) ?? 0) || (left < right ? -1 : left > right ? 1 : 0));
    const lists: number[][] = [];
    for (const size of this.#sizes) {
      const needed = Math.max(1, Math.ceil((threshold * (given + size)) / (1 + threshold) - EPSILON));
      if (needed > Math.min(given, size)) continue;
      for (let rank = 0; rank <= given - needed; rank += 1) {
        const list = this.#lists.get(rarest[rank] ?? "")?.get(size);
        if (list) lists.push(list);
      }
    }
    return listedHits(lists);
  }
}

function listedHits(lists: readonly (readonly number[])[]): CandidateHits {
  let cost = 0;
  for (const list of lists) cost += list.length;
  return {
    cost,
    visit: (found) => {
      for (const list of lists) for (const position of list) found(position);
    }
  };
}
