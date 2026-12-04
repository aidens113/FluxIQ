import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../../defaults.ts";
import { environmentNodeScoreLeads, preparedIdentityKey } from "../../match/index.ts";
import { environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../rules/index.ts";
import { scorePreparedEnvironmentNode, type PreparedEnvironmentNodeIdentity } from "../../score/index.ts";
import { environmentNodesContradict } from "../contradiction.ts";
import type { EnvironmentNodeEvidence } from "../node-evidence.ts";
import { EntryList, type EntryRange } from "./entry-list.ts";
import { SameValues } from "./same-values.ts";
import { SearchColumn, type SearchPart, type SearchStep } from "./search-column.ts";

/** A node as it is told from others: its evidence and the key it shares with nodes like it. */
type Keyed = EnvironmentNodeEvidence & { key: string };

/** Candidates that read alike in every weighted and unscored attribute and share their key: any node is as much one as another. */
type Entry = { candidate: Keyed; positions: number[]; first: number; left: number };

/**
 * Room for the rounding a full score goes through (each contribution, the total,
 * the possible score and their ratio are rounded to thousandths), per unit of
 * weight and per attribute. It only ever widens a search.
 */
const ALLOWANCE = 0.002;

/** Few enough to read at once. */
const FEW = 16;

const NOTHING: EntryRange = { from: 0, to: 0 };

/**
 * The candidates one node may be, of which some are taken as others are paired.
 * `find` answers as `matchPreparedEnvironmentNode` would over the candidates
 * left that the environment does not tell apart from the node: the candidate
 * matched, or nothing. It reads the candidates the most alike first and stops as
 * soon as what it has not read can no longer change the answer, so nodes that
 * have little in common are never read against each other.
 */
export class EnvironmentNodeUniqueIndex {
  readonly #rules: EnvironmentNodeRules;
  readonly #sameNodeAt: number;
  readonly #ambiguousWithin: number;
  readonly #entries: Entry[] = [];
  readonly #entryOf: number[] = [];
  readonly #taken: Uint8Array;
  readonly #all = new EntryList();
  readonly #columns = new Map<string, Map<EnvironmentNodeCompare, SearchColumn>>();
  readonly #sameValues = new SameValues();
  /** The entries of each key, which stand together, and how many of them have a candidate left. */
  readonly #keys = new Map<string, { from: number; to: number; left: number }>();
  #left = 0;
  readonly #read: Int32Array;
  #reading = 0;

  constructor(rules: EnvironmentNodeRules, candidates: readonly Keyed[]) {
    this.#rules = rules;
    this.#sameNodeAt = rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt;
    this.#ambiguousWithin = rules.identity.ambiguousWithin ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.ambiguousWithin;
    this.#taken = new Uint8Array(candidates.length);
    const byKey = new Map<string, Map<string, number[]>>();
    candidates.forEach((candidate, position) => {
      let alike = byKey.get(candidate.key);
      if (!alike) {
        alike = new Map();
        byKey.set(candidate.key, alike);
      }
      const identity = JSON.stringify([preparedIdentityKey(candidate.prepared), candidate.unscored]);
      const positions = alike.get(identity);
      if (positions) positions.push(position);
      else alike.set(identity, [position]);
    });
    for (const [key, alike] of byKey) {
      const from = this.#entries.length;
      for (const positions of alike.values()) {
        for (const position of positions) this.#entryOf[position] = this.#entries.length;
        this.#entries.push({ candidate: candidates[positions[0]!]!, positions, first: 0, left: positions.length });
      }
      this.#keys.set(key, { from, to: this.#entries.length, left: this.#entries.length - from });
    }
    this.#left = this.#entries.length;
    this.#read = new Int32Array(this.#entries.length);
    const weighted = environmentNodeWeightedAttributes(rules.attributes);
    this.#entries.forEach(({ candidate }, entry) => {
      this.#all.add(entry);
      this.#sameValues.add(entry, candidate);
      for (const { name, weight } of weighted) {
        const value = candidate.prepared.get(name);
        if (value) this.#column(name, value.compare, weight).add(entry, value);
      }
    });
  }

  /** The candidate at this position is a node already, and never one again. */
  take(position: number): void {
    if (this.#taken[position] === 1) return;
    this.#taken[position] = 1;
    const at = this.#entryOf[position]!;
    const entry = this.#entries[at]!;
    entry.left -= 1;
    if (entry.left > 0) return;
    this.#left -= 1;
    this.#keys.get(entry.candidate.key)!.left -= 1;
  }

  /** The position of the one candidate left that the node is, beyond doubt. With `ofOtherKeys`, only candidates of another key are. */
  find(asked: Keyed, ofOtherKeys: boolean): number | undefined {
    const own = ofOtherKeys ? this.#keys.get(asked.key) : undefined;
    const skip = own ?? NOTHING;
    const left = this.#left - (own?.left ?? 0);
    if (left === 0 || asked.prepared.size === 0) return undefined;
    const gone = (entry: number): boolean => this.#entries[entry]!.left === 0;
    const searched: { column: SearchColumn; parts: SearchPart[] }[] = [];
    let weight = 0;
    for (const attribute of environmentNodeWeightedAttributes(this.#rules.attributes)) {
      const value = asked.prepared.get(attribute.name);
      if (!value) continue;
      weight += attribute.weight;
      const column = this.#columns.get(attribute.name)?.get(value.compare);
      if (column) searched.push({ column, parts: column.parts(value, skip, gone) });
    }
    // A candidate that shares no weighted attribute with the node is not in the running.
    if (searched.length === 0) return undefined;

    const likeness = (column: SearchColumn, parts: readonly SearchPart[]): number => {
      const most = column.likeness(parts);
      return column.held === this.#entries.length ? most : Math.max(most, 0);
    };
    /** The most a candidate not read yet can score. */
    const mostUnread = (): number => searched.reduce((sum, { column, parts }) => sum + column.weight * likeness(column, parts), 0) / weight + ALLOWANCE + (ALLOWANCE * (searched.length + 2)) / weight;

    this.#reading += 1;
    let best: Entry | undefined;
    let bestScore = Number.NEGATIVE_INFINITY;
    let nextScore = Number.NEGATIVE_INFINITY;
    const read = (at: number): void => {
      if (this.#read[at] === this.#reading) return;
      this.#read[at] = this.#reading;
      const entry = this.#entries[at]!;
      if (entry.left === 0 || (at >= skip.from && at < skip.to)) return;
      if (environmentNodesContradict(asked, entry.candidate) || !this.#inTheRunning(asked.prepared, entry.candidate.prepared)) return;
      const score = scorePreparedEnvironmentNode(this.#rules, asked.prepared, entry.candidate.prepared, false).normalizedScore;
      if (score > bestScore) {
        // Candidates that read alike score the same, so one with another left beside it is its own rival.
        nextScore = entry.left > 1 ? score : bestScore;
        best = entry;
        bestScore = score;
      } else if (score > nextScore) nextScore = score;
    };
    /** The answer, where what is not read yet cannot change it. */
    const answer = (unread: number): "matched" | "not" | undefined => {
      if (bestScore < this.#sameNodeAt) return unread < this.#sameNodeAt ? "not" : undefined;
      if (!environmentNodeScoreLeads(bestScore, nextScore, this.#ambiguousWithin)) return unread <= bestScore || unread - bestScore < this.#ambiguousWithin - ALLOWANCE ? "not" : undefined;
      return unread < bestScore && bestScore - unread >= this.#ambiguousWithin + ALLOWANCE ? "matched" : undefined;
    };
    const matched = (said: "matched" | "not"): number | undefined => (said === "matched" ? this.#firstLeft(best!) : undefined);

    const notTold = this.#sameValues.lists(asked);
    const rest = notTold === undefined ? left : Math.min(left, SameValues.cost(notTold, skip));
    for (;;) {
      const unread = mostUnread();
      const said = answer(unread);
      if (said !== undefined) return matched(said);
      const step = rest <= FEW ? undefined : this.#cheapest(searched, likeness);
      if (step === undefined || rest <= step.cost) break;
      let count = 0;
      step.visit((entry) => {
        read(entry);
        count += 1;
        return count % FEW === 0 && answer(unread) !== undefined;
      });
      const saidNow = answer(unread);
      if (saidNow !== undefined) return matched(saidNow);
    }
    const readEach = (entry: number): boolean => {
      read(entry);
      return false;
    };
    if (notTold !== undefined && rest < left) for (const list of notTold) list.visit(skip, gone, readEach);
    else this.#all.visit(skip, gone, readEach);
    return matched(answer(Number.NEGATIVE_INFINITY) ?? "not");
  }

  /** The step that takes most from what a candidate not read yet can score, for what it reads. */
  #cheapest(searched: readonly { column: SearchColumn; parts: SearchPart[] }[], likeness: (column: SearchColumn, parts: readonly SearchPart[]) => number): SearchStep | undefined {
    let cheapest: SearchStep | undefined;
    let least = Number.POSITIVE_INFINITY;
    for (const { column, parts } of searched) {
      const part = parts.reduce((greatest, one) => (one.most > greatest.most ? one : greatest));
      const step = part.next();
      if (step === undefined) continue;
      const after = likeness(column, parts.map((one) => (one === part ? { ...one, most: step.after } : one)));
      const cost = (step.cost + 1) / (column.weight * (likeness(column, parts) - after) + 1e-4);
      if (cost >= least) continue;
      cheapest = step;
      least = cost;
    }
    return cheapest;
  }

  #inTheRunning(asked: PreparedEnvironmentNodeIdentity, candidate: PreparedEnvironmentNodeIdentity): boolean {
    return environmentNodeWeightedAttributes(this.#rules.attributes).some(({ name }) => {
      const value = asked.get(name);
      return value !== undefined && candidate.get(name)?.compare === value.compare;
    });
  }

  #firstLeft(entry: Entry): number | undefined {
    while (entry.first < entry.positions.length && this.#taken[entry.positions[entry.first]!] === 1) entry.first += 1;
    return entry.positions[entry.first];
  }

  #column(name: string, compare: EnvironmentNodeCompare, weight: number): SearchColumn {
    let byCompare = this.#columns.get(name);
    if (!byCompare) {
      byCompare = new Map();
      this.#columns.set(name, byCompare);
    }
    let column = byCompare.get(compare);
    if (!column) {
      column = new SearchColumn(compare, weight);
      byCompare.set(compare, column);
    }
    return column;
  }
}
