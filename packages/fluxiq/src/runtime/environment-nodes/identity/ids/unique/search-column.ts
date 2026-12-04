import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION, floorEnvironmentNodeSimilarity, type PreparedEnvironmentNodeAttribute } from "../../../../target-matching/attribute-comparison/index.ts";
import { CentreBands, columnKeyOf, columnTokensOf, TextContainment } from "../../match/candidates/index.ts";
import { EntryList, type EntryRange } from "./entry-list.ts";

/** One step of a search: what it reads at most, the visit, and the most a candidate it does not visit can still be alike by what this part searches. */
export type SearchStep = { cost: number; after: number; visit: (found: (entry: number) => boolean) => void };

/** One way a value is alike another, searched step by step. `most` is the most a candidate no step so far visited can be alike that way. */
export type SearchPart = { most: number; next: () => SearchStep | undefined };

/** How much of the way between a saved box's centre and its diagonal each step of a search around it reads. */
const REACHES = [1 / 16, 1 / 4, 1 / 2, 1];

/** One weighted attribute's values of one comparison kind, listed so that those alike a value are found the most alike first. */
export class SearchColumn {
  readonly compare: EnvironmentNodeCompare;
  readonly weight: number;
  /** How many entries hold a value here. */
  held = 0;
  readonly #equal = new Map<string, EntryList>();
  /** The entries each token is held by, how many, and how many tokens each of those holds in all. */
  readonly #tokens = new Map<string, Listed>();
  readonly #texts = new TextContainment();
  readonly #centres = new CentreBands();

  constructor(compare: EnvironmentNodeCompare, weight: number) {
    this.compare = compare;
    this.weight = weight;
  }

  /** Entries are added in rising order. */
  add(entry: number, value: PreparedEnvironmentNodeAttribute): void {
    this.held += 1;
    const key = value.compare === "text" ? undefined : columnKeyOf(value);
    if (key !== undefined) listAt(this.#equal, key).add(entry);
    const tokens = [...columnTokensOf(value, "held")];
    for (const token of tokens) {
      let listed = this.#tokens.get(token);
      if (!listed) {
        listed = { list: new EntryList(), count: 0, sizes: new Set() };
        this.#tokens.set(token, listed);
      }
      listed.list.add(entry);
      listed.count += 1;
      listed.sizes.add(tokens.length);
    }
    if (value.compare === "text") this.#texts.add(entry, value.normalized);
    if (value.compare === "bounds") this.#centres.add(entry, value.bounds);
  }

  /** The most a candidate can be alike when its parts can be alike by these: the greatest, as its kind scores it. */
  likeness(parts: readonly SearchPart[]): number {
    const most = parts.reduce((greatest, part) => Math.max(greatest, part.most), Number.NEGATIVE_INFINITY);
    return floorEnvironmentNodeSimilarity(this.compare, most);
  }

  /** The search for candidates alike `saved`, a value of this kind, past the entries to skip. */
  parts(saved: PreparedEnvironmentNodeAttribute, skip: EntryRange, gone: (entry: number) => boolean): SearchPart[] {
    const through = (list: EntryList | undefined): Pick<SearchStep, "cost" | "visit"> => ({
      cost: list?.cost(skip) ?? 0,
      visit: (found) => list?.visit(skip, gone, found)
    });
    const equal = (after: number): SearchPart => stepped(1, [() => ({ ...through(this.#equal.get(columnKeyOf(saved) ?? "")), after })]);
    switch (saved.compare) {
      case "exact":
        return [equal(CALIBRATION.exact.contradicted)];
      case "loose":
        return [equal(CALIBRATION.loose.against)];
      case "text":
        return [this.#shared(saved, through), stepped(CALIBRATION.text.containment, [() => {
          const related = this.#texts.related(saved.normalized);
          return { cost: related.cost, after: 0, visit: (found) => untilStopped(related.visit, found) };
        }])];
      case "path":
        return saved.segments.size === 0 ? [equal(0)] : [this.#shared(saved, through)];
      case "set":
      case "pairs":
        return [this.#shared(saved, through)];
      case "bounds": {
        const { x, y, width, height } = saved.bounds;
        const diagonal = Math.max(Math.hypot(width, height), 1);
        return [stepped(1, REACHES.map((reach) => () => {
          const near = this.#centres.near(x + width / 2, y + height / 2, diagonal * reach);
          return { cost: near.cost, after: CALIBRATION.bounds.sizeShare + CALIBRATION.bounds.distanceShare * (1 - reach), visit: (found) => untilStopped(near.visit, found) };
        }))];
      }
    }
  }

  /**
   * The value's words, segments, items or pairs, rarest first. A candidate found
   * under none of those read so far shares at most the rest.
   */
  #shared(saved: PreparedEnvironmentNodeAttribute, through: (list: EntryList | undefined) => Pick<SearchStep, "cost" | "visit">): SearchPart {
    const countOf = (token: string): number => this.#tokens.get(token)?.count ?? 0;
    const tokens = [...columnTokensOf(saved, "asked")].sort((one, other) => countOf(one) - countOf(other)).map((token) => this.#tokens.get(token));
    let after: number[] | undefined;
    return stepped(1, tokens.map((listed, rank) => () => ({ ...through(listed?.list), after: (after ??= this.#mostSharing(tokens))[rank]! })));
  }

  /** For each token, the most a candidate that shares only tokens after it can be alike: the greatest share of pairs, else the greatest overlap any size of candidate holding such tokens allows. */
  #mostSharing(tokens: readonly (Listed | undefined)[]): number[] {
    const out = new Array<number>(tokens.length).fill(0);
    /** How many of the tokens after the one read a candidate of each size can hold. */
    const heldBySize = new Map<number, number>();
    let left = 0;
    for (let rank = tokens.length - 1; rank >= 0; rank -= 1) {
      if (this.compare === "pairs") out[rank] = left / tokens.length;
      else for (const [size, held] of heldBySize) out[rank] = Math.max(out[rank]!, Math.min(held, size) / (tokens.length + size - Math.min(held, size)));
      const listed = tokens[rank];
      if (!listed) continue;
      left += 1;
      for (const size of listed.sizes) heldBySize.set(size, (heldBySize.get(size) ?? 0) + 1);
    }
    return out;
  }
}

/** The entries a token is held by, how many, and how many tokens each of those holds in all. */
type Listed = { list: EntryList; count: number; sizes: Set<number> };

/** A part whose steps are made as they are asked for; taking one lowers what is left to find. */
function stepped(most: number, steps: readonly (() => SearchStep)[]): SearchPart {
  let taken = 0;
  let coming: SearchStep | undefined;
  const part: SearchPart = {
    most,
    next: () => {
      if (coming === undefined && taken < steps.length) {
        const step = steps[taken]!();
        coming = {
          ...step,
          visit: (found) => {
            step.visit(found);
            taken += 1;
            coming = undefined;
            part.most = Math.min(part.most, step.after);
          }
        };
      }
      return coming;
    }
  };
  return part;
}

function untilStopped(visit: (found: (entry: number) => void) => void, found: (entry: number) => boolean): void {
  let stopped = false;
  visit((entry) => {
    stopped ||= found(entry);
  });
}

function listAt(lists: Map<string, EntryList>, key: string): EntryList {
  let list = lists.get(key);
  if (!list) {
    list = new EntryList();
    lists.set(key, list);
  }
  return list;
}
