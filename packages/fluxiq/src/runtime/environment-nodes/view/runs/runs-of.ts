import type { EnvironmentViewEntry } from "../entry.ts";
import { environmentRecordWidth } from "./record-width.ts";

/**
 * Siblings in their order, cut into runs of records. A record is one sibling, or
 * several that the list repeats together: siblings of different shapes in a
 * repeating order (a term and its meaning), or siblings of one shape that
 * alternate in what they are made of (`environmentRecordWidth`). A sibling that
 * is part of no list is a run of one record.
 *
 * Every sibling is in exactly one record, and a record's siblings stand together.
 */
export function environmentViewRunsOf(siblings: readonly EnvironmentViewEntry[]): EnvironmentViewEntry[][][] {
  const out: EnvironmentViewEntry[][][] = [];
  const repeats = repeatsOf(siblings);
  for (let start = 0; start < siblings.length; ) {
    const run = runAt(siblings, start, repeats[start]);
    out.push(run);
    start += run.reduce((held, record) => held + record.length, 0);
  }
  return out;
}

function runAt(siblings: readonly EnvironmentViewEntry[], start: number, repeat: Repeat | undefined): EnvironmentViewEntry[][] {
  if (repeat === undefined) return [[siblings[start]!]];
  const { width, length } = repeat;
  if (width === 1) {
    const stretch = siblings.slice(start, start + length);
    return chunks(stretch, environmentRecordWidth(stretch));
  }
  const whole = length - (length % width);
  return whole > width ? chunks(siblings.slice(start, start + whole), width) : [[siblings[start]!]];
}

/**
 * How far on a sibling has its like again, with one sibling of each shape between
 * them (`width`), and how long the stretch from it is in which every sibling is
 * of the shape of the one `width` before it (`length`).
 */
type Repeat = { width: number; length: number };

/** What repeats from each sibling, or nothing where it has no like on or a shape comes twice before it. Read once, from the last sibling back. */
function repeatsOf(siblings: readonly EnvironmentViewEntry[]): (Repeat | undefined)[] {
  const out = new Array<Repeat | undefined>(siblings.length).fill(undefined);
  const nextOfShape = new Map<string, number>();
  /** Where the first shape comes a second time among the siblings past the one read. */
  let firstTwice = Infinity;
  /** The gap to the next like of the sibling after the one read, and how many siblings on from it have that same gap. */
  let gapAfter = 0;
  let sameGap = 0;
  for (let at = siblings.length - 1; at >= 0; at -= 1) {
    const next = nextOfShape.get(siblings[at]!.shape);
    const gap = next === undefined ? 0 : next - at;
    sameGap = gap === 0 ? 0 : gap === gapAfter ? sameGap + 1 : 1;
    gapAfter = gap;
    if (next !== undefined && firstTwice >= next) out[at] = { width: gap, length: gap + sameGap };
    if (next !== undefined) firstTwice = Math.min(firstTwice, next);
    nextOfShape.set(siblings[at]!.shape, at);
  }
  return out;
}

function chunks(entries: readonly EnvironmentViewEntry[], width: number): EnvironmentViewEntry[][] {
  const out: EnvironmentViewEntry[][] = [];
  for (let at = 0; at < entries.length; at += width) out.push(entries.slice(at, at + width));
  return out;
}
