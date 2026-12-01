import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../rules/index.ts";
import type { PreparedEnvironmentNodeIdentity } from "../../score/index.ts";
import { CandidateColumn, type CandidateColumnQuery } from "./candidate-column.ts";
import { preparedIdentityKey } from "./identity-key.ts";
import { candidateSearchPlan, type CandidateSearchColumn } from "./search-plan.ts";

/** A weighted attribute, with the column of each comparison kind its candidates' values take. */
type Attribute = { name: string; weight: number; byKind: Map<EnvironmentNodeCompare, number> };

/** Distinct identities holding exactly the same columns. */
type Group = { columns: number[]; members: number[] };

/**
 * Candidates with one identity, which therefore score the same against any
 * saved identity: their positions in ascending order, the most they could
 * total, and the weight of the weighted attributes they and the saved side
 * both have (0 for a candidate not in the running). A score divides by the
 * saved side's whole weight, not by this.
 */
export type EnvironmentNodeCandidateReach = { positions: readonly number[]; total: number; weight: number };

/**
 * A fixed list of prepared candidates, laid out so that a match finds the
 * candidates that could reach a score without reading the rest, and bounds
 * each one's score from a few reads before scoring it in full. Candidates with
 * the same identity are laid out once.
 *
 * A candidate's ceiling is at least the score it gets: `exact`, `loose`,
 * `path`, `set`, `pairs` and `bounds` are measured exactly from interned values
 * and shared-token counts; `text` is exact except that containment is assumed
 * wherever the shorter text's length and characters allow it. An attribute the
 * candidate lacks adds 0 to its ceiling, as it does to its score. The weight
 * both sides share is measured exactly.
 */
export class EnvironmentNodeCandidateIndex {
  readonly candidates: readonly PreparedEnvironmentNodeIdentity[];
  readonly #attributes: Attribute[] = [];
  readonly #columns: CandidateColumn[] = [];
  readonly #columnWeights: number[] = [];
  /** Each distinct identity's positions in `candidates`, ascending. */
  readonly #twins: number[][] = [];
  readonly #groups: Group[] = [];
  readonly #groupOf: number[] = [];
  #stamps = new Int32Array(0);
  #epoch = 0;

  constructor(rules: EnvironmentNodeRules, candidates: readonly PreparedEnvironmentNodeIdentity[]) {
    this.candidates = candidates;
    const distinct = this.#distinct(candidates);
    this.#stamps = new Int32Array(distinct.length);
    const held: number[][] = distinct.map(() => []);
    for (const { name, weight } of environmentNodeWeightedAttributes(rules.attributes)) {
      const byKind = new Map<EnvironmentNodeCompare, number>();
      distinct.forEach((identity, entry) => {
        const value = identity.get(name);
        if (!value) return;
        let id = byKind.get(value.compare);
        if (id === undefined) {
          id = this.#columns.length;
          this.#columns.push(new CandidateColumn(value.compare, distinct.length));
          this.#columnWeights.push(weight);
          byKind.set(value.compare, id);
        }
        this.#columns[id]?.add(entry, value);
        held[entry]?.push(id);
      });
      this.#attributes.push({ name, weight, byKind });
    }
    this.#group(held);
  }

  /**
   * For every candidate, the most it could score against `saved` as a total
   * score (`totals`), and the weight of the weighted attributes it and `saved`
   * both have (`weights`; 0 means not in the running). The score's
   * `possibleScore` is the saved side's weight, the same for every candidate.
   * Reads every candidate; `reachable` reads only those that could matter.
   */
  ceilings(saved: PreparedEnvironmentNodeIdentity): { totals: Float64Array; weights: Float64Array } {
    const totals = new Float64Array(this.candidates.length);
    const weights = new Float64Array(this.candidates.length);
    const { queries } = this.#queries(saved);
    this.#twins.forEach((positions, entry) => {
      const { total, weight } = this.#reach(entry, queries);
      for (const position of positions) {
        totals[position] = total;
        weights[position] = weight;
      }
    });
    return { totals, weights };
  }

  /**
   * Every candidate that could score `least` or more against `saved`, with its
   * ceiling as in `ceilings`, found without reading the others (see
   * `candidateSearchPlan`). Candidates with one identity come as one entry;
   * entries are in order of their first position. It may list more than
   * needed: callers still compare each ceiling with what they need. A
   * candidate sharing no weighted attribute with `saved` is never listed.
   */
  reachable(saved: PreparedEnvironmentNodeIdentity, least: number): EnvironmentNodeCandidateReach[] {
    const { queries, savedWeight } = this.#queries(saved);
    const searched = new Map<number, CandidateSearchColumn>();
    for (const [id, query] of queries) searched.set(id, { weight: this.#columnWeights[id] ?? 0, miss: query.miss, hits: query.hits() });
    const plan = candidateSearchPlan(this.#groups, searched, savedWeight, least);
    this.#epoch += 1;
    const found: number[] = [];
    const take = (entry: number) => {
      if (this.#stamps[entry] === this.#epoch) return;
      this.#stamps[entry] = this.#epoch;
      found.push(entry);
    };
    for (const groupId of plan.whole) this.#groups[groupId]?.members.forEach(take);
    for (const [id, groups] of plan.through) {
      searched.get(id)?.hits.visit((entry) => {
        if (groups.has(this.#groupOf[entry] ?? -1)) take(entry);
      });
    }
    return found.sort((left, right) => left - right).map((entry) => ({ positions: this.#twins[entry] ?? [], ...this.#reach(entry, queries) }));
  }

  #reach(entry: number, queries: ReadonlyMap<number, CandidateColumnQuery>): { total: number; weight: number } {
    let total = 0;
    let weight = 0;
    for (const id of this.#groups[this.#groupOf[entry] ?? -1]?.columns ?? []) {
      const query = queries.get(id);
      if (!query) continue;
      const columnWeight = this.#columnWeights[id] ?? 0;
      total += round(columnWeight * query.ceiling(entry));
      weight += columnWeight;
    }
    return { total, weight };
  }

  /**
   * The column each weighted attribute of `saved` is compared in, in declared
   * order, asked of that value; and `savedWeight`, the weight of every weighted
   * attribute `saved` has, summed as the score sums it, whether or not any
   * candidate holds a value of that kind.
   */
  #queries(saved: PreparedEnvironmentNodeIdentity): { queries: Map<number, CandidateColumnQuery>; savedWeight: number } {
    const queries = new Map<number, CandidateColumnQuery>();
    let savedWeight = 0;
    for (const { name, weight, byKind } of this.#attributes) {
      const value = saved.get(name);
      if (!value) continue;
      savedWeight += weight;
      const id = byKind.get(value.compare);
      const column = id === undefined ? undefined : this.#columns[id];
      if (id !== undefined && column) queries.set(id, column.query(value));
    }
    return { queries, savedWeight };
  }

  /** Each distinct identity once, in order of its first position; its positions go to `#twins`. Entries are numbered in the order returned, which is ascending first position. */
  #distinct(candidates: readonly PreparedEnvironmentNodeIdentity[]): PreparedEnvironmentNodeIdentity[] {
    const byKey = new Map<string, number>();
    const distinct: PreparedEnvironmentNodeIdentity[] = [];
    candidates.forEach((candidate, position) => {
      const key = preparedIdentityKey(candidate);
      const entry = byKey.get(key);
      if (entry !== undefined) {
        this.#twins[entry]?.push(position);
        return;
      }
      byKey.set(key, distinct.length);
      distinct.push(candidate);
      this.#twins.push([position]);
    });
    return distinct;
  }

  #group(held: readonly number[][]): void {
    const bySignature = new Map<string, number>();
    held.forEach((columns, entry) => {
      const signature = columns.join(",");
      let groupId = bySignature.get(signature);
      if (groupId === undefined) {
        groupId = this.#groups.length;
        bySignature.set(signature, groupId);
        this.#groups.push({ columns, members: [] });
      }
      this.#groups[groupId]?.members.push(entry);
      this.#groupOf[entry] = groupId;
    });
  }
}

function round(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}
