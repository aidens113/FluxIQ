/**
 * Candidates found by one search of a column: how many visiting them reads at
 * most (what choosing which searches to run weighs), and the visit itself. A
 * position may be visited more than once.
 */
export type CandidateHits = { cost: number; visit: (found: (position: number) => void) => void };

/** A search that finds nothing. */
export const NO_CANDIDATE_HITS: CandidateHits = { cost: 0, visit: () => undefined };
