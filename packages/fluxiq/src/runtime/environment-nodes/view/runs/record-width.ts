import type { EnvironmentViewEntry } from "../entry.ts";
import { EnvironmentSiblingLikeness } from "./sibling-likeness.ts";

/** The share of siblings that may be unlike their like (a record of another sort in the list): a calibrated default. */
const EXCEPTIONS = 0.1;

/**
 * How many siblings make one record in a stretch of siblings of one shape: one,
 * unless they are each more like the one `width` places on than any nearer one,
 * as where each record is a title row and a details row. Likeness is the share
 * of their parts that two siblings have in common.
 *
 * It decides only where a collapsed list may be cut: taken wrongly, a cut falls
 * between two parts of a record, and nothing is lost.
 *
 * Each sibling is read once, for the widths at which it is more like the one on
 * than any nearer one (`EnvironmentSiblingLikeness`), no further than the widths
 * still possible. Reading stops once none is.
 */
export function environmentRecordWidth(siblings: readonly EnvironmentViewEntry[]): number {
  const count = siblings.length;
  const widest = Math.floor(count / 2);
  const likeness = new EnvironmentSiblingLikeness(siblings);
  /** How many of the siblings read so far each width is found at; a width found at none has no entry. */
  const found = new Map<number, number>();
  // Of the siblings a width is compared over, those read before `read` that it was not found at.
  const possible = (width: number, read: number): boolean => Math.min(read, count - width) - (found.get(width) ?? 0) <= (count - width) * EXCEPTIONS;
  // Rising widths allow ever fewer exceptions, so the widths found nowhere are possible up to one of them.
  let unfound = widest;
  for (let at = 0; at + 2 < count; at += 1) {
    while (unfound >= 2 && !possible(unfound, at)) unfound -= 1;
    let most = unfound;
    for (const width of found.keys()) {
      if (!possible(width, at)) found.delete(width);
      else if (width > most) most = width;
    }
    if (most < 2) return 1;
    for (const width of likeness.next(most)) if (width >= 2) found.set(width, (found.get(width) ?? 0) + 1);
  }
  for (let width = 2; width <= widest; width += 1) if (possible(width, count)) return width;
  return 1;
}
