import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION, type PreparedEnvironmentNodeAttribute } from "../../../../target-matching/attribute-comparison/index.ts";
import { CentreBands } from "./centre-bands.ts";
import { columnCeiling, columnSavedValue } from "./column-ceiling.ts";
import { columnKeyOf, columnMaskOf, columnSizeOf, columnTokensOf } from "./column-values.ts";
import { NO_CANDIDATE_HITS, type CandidateHits } from "./hits.ts";
import { TextContainment } from "./text-containment.ts";
import { TokenPostings } from "./token-postings.ts";

/**
 * One saved value asked of a column. `miss` is the most the comparison can give
 * a candidate that `hits` does not find; `hits` finds a superset of the rest.
 * `ceiling` is at least the similarity a candidate of the column gets.
 */
export type CandidateColumnQuery = {
  miss: number;
  hits: () => CandidateHits;
  ceiling: (position: number) => number;
};

/**
 * One weighted attribute's values of one comparison kind across every
 * candidate. Besides the values it keeps what finding candidates without
 * reading them all needs: equal values grouped, tokens listed by candidate,
 * texts indexed for containment, and box centres sorted on each axis.
 */
export class CandidateColumn {
  readonly compare: EnvironmentNodeCompare;
  readonly values: Array<PreparedEnvironmentNodeAttribute | undefined>;
  /** The candidate's equality key as a number; -1 when absent. */
  readonly ids: Int32Array;
  /** How many words, segments, items or pairs the candidate's value holds. */
  readonly sizes: Int32Array;
  /** A text's length and the set of its characters, folded into 31 bits. */
  readonly lengths: Int32Array;
  readonly masks: Int32Array;
  readonly #interned = new Map<string, number>();
  readonly #equal: number[][] = [];
  readonly #tokens = new TokenPostings();
  readonly #texts = new TextContainment();
  readonly #centres = new CentreBands();

  constructor(compare: EnvironmentNodeCompare, length: number) {
    this.compare = compare;
    this.values = new Array<PreparedEnvironmentNodeAttribute | undefined>(length).fill(undefined);
    this.ids = new Int32Array(length).fill(-1);
    this.sizes = new Int32Array(length);
    this.lengths = new Int32Array(length);
    this.masks = new Int32Array(length);
  }

  add(position: number, value: PreparedEnvironmentNodeAttribute): void {
    this.values[position] = value;
    const key = columnKeyOf(value);
    if (key !== undefined) {
      let id = this.#interned.get(key);
      if (id === undefined) {
        id = this.#equal.length;
        this.#interned.set(key, id);
        this.#equal.push([]);
      }
      this.ids[position] = id;
      this.#equal[id]?.push(position);
    }
    const size = columnSizeOf(value);
    this.sizes[position] = size;
    this.#tokens.add(position, columnTokensOf(value, "held"), value.compare === "pairs" ? value.held.size : size);
    if (value.compare === "text") {
      this.lengths[position] = value.normalized.length;
      this.masks[position] = columnMaskOf(value.normalized);
      this.#texts.add(position, value.normalized);
    }
    if (value.compare === "bounds") this.#centres.add(position, value.bounds);
  }

  /** What this column can say about candidates against one saved value of its kind. */
  query(saved: PreparedEnvironmentNodeAttribute): CandidateColumnQuery {
    const key = columnKeyOf(saved);
    const savedId = key === undefined ? -2 : (this.#interned.get(key) ?? -2);
    const savedValue = columnSavedValue(saved, savedId);
    return {
      miss: missOf(saved),
      hits: () => this.#hits(saved, savedId),
      ceiling: (position) => columnCeiling(this, savedValue, position)
    };
  }

  #hits(saved: PreparedEnvironmentNodeAttribute, savedId: number): CandidateHits {
    const equal = this.#equal[savedId] ?? [];
    switch (saved.compare) {
      case "exact":
      case "loose":
        return { cost: equal.length, visit: (found) => equal.forEach(found) };
      case "text":
        return joined([this.#texts.related(saved.normalized), this.#similar(saved.words, CALIBRATION.text.floor)]);
      case "path":
        return joined([{ cost: equal.length, visit: (found) => equal.forEach(found) }, this.#similar(saved.segments, CALIBRATION.path.floor)]);
      case "set":
        return this.#similar(saved.items, CALIBRATION.set.floor);
      case "pairs":
        return this.#tokens.any([...columnTokensOf(saved, "asked")]);
      case "bounds": {
        const { x, y, width, height } = saved.bounds;
        return this.#centres.near(x + width / 2, y + height / 2, Math.max(Math.hypot(width, height), 1));
      }
    }
  }

  /** Candidates whose overlap could reach a floor; with a floor of 0 or less every candidate could. */
  #similar(tokens: ReadonlySet<string>, floor: number): CandidateHits {
    if (floor > 0) return this.#tokens.similar(tokens, floor);
    const everyone = this.values.flatMap((value, position) => (value ? [position] : []));
    return { cost: everyone.length, visit: (found) => everyone.forEach(found) };
  }
}

/**
 * The most a candidate the column's search does not find can score:
 * a different identifier or kind, a text with no containment and too little
 * word overlap, a path or list below its overlap floor, no shared pair, or a
 * centre at least the saved box's diagonal away (only the size share is left).
 */
function missOf(saved: PreparedEnvironmentNodeAttribute): number {
  switch (saved.compare) {
    case "exact":
      return CALIBRATION.exact.contradicted;
    case "loose":
      return CALIBRATION.loose.against;
    case "text":
      return CALIBRATION.text.against;
    case "path":
      return CALIBRATION.path.against;
    case "set":
      return CALIBRATION.set.against;
    case "pairs":
      return 0;
    case "bounds":
      return Math.min(1, Math.max(0, CALIBRATION.bounds.sizeShare));
  }
}

function joined(parts: readonly CandidateHits[]): CandidateHits {
  if (!parts.length) return NO_CANDIDATE_HITS;
  return { cost: parts.reduce((sum, part) => sum + part.cost, 0), visit: (found) => parts.forEach((part) => part.visit(found)) };
}
