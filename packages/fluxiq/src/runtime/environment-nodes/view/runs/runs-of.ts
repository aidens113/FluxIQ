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
  for (let start = 0; start < siblings.length; ) {
    const run = runAt(siblings, start);
    out.push(run);
    start += run.reduce((held, record) => held + record.length, 0);
  }
  return out;
}

function runAt(siblings: readonly EnvironmentViewEntry[], start: number): EnvironmentViewEntry[][] {
  const width = repeatingWidth(siblings, start);
  if (width === undefined) return [[siblings[start]!]];
  let end = start + width;
  while (end < siblings.length && siblings[end]!.shape === siblings[end - width]!.shape) end += 1;
  const stretch = siblings.slice(start, end);
  if (width === 1) return chunks(stretch, environmentRecordWidth(stretch));
  const whole = stretch.length - (stretch.length % width);
  return whole > width ? chunks(stretch.slice(0, whole), width) : [[siblings[start]!]];
}

/** How far on the sibling at `start` has its like again, with one sibling of each shape between them. */
function repeatingWidth(siblings: readonly EnvironmentViewEntry[], start: number): number | undefined {
  const between = new Set<string>();
  for (let at = start + 1; at < siblings.length; at += 1) {
    const { shape } = siblings[at]!;
    if (shape === siblings[start]!.shape) return at - start;
    if (between.has(shape)) return undefined;
    between.add(shape);
  }
  return undefined;
}

function chunks(entries: readonly EnvironmentViewEntry[], width: number): EnvironmentViewEntry[][] {
  const out: EnvironmentViewEntry[][] = [];
  for (let at = 0; at < entries.length; at += width) out.push(entries.slice(at, at + width));
  return out;
}
