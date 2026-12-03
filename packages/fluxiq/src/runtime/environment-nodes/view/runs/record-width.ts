import type { EnvironmentViewEntry } from "../entry.ts";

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
 */
export function environmentRecordWidth(siblings: readonly EnvironmentViewEntry[]): number {
  for (let width = 2; width * 2 <= siblings.length; width += 1) {
    if (nextAlikeIsAt(siblings, width)) return width;
  }
  return 1;
}

function nextAlikeIsAt(siblings: readonly EnvironmentViewEntry[], width: number): boolean {
  const compared = siblings.length - width;
  let exceptions = 0;
  for (let at = 0; at < compared; at += 1) {
    if (isNextAlike(siblings, at, width)) continue;
    exceptions += 1;
    if (exceptions > compared * EXCEPTIONS) return false;
  }
  return true;
}

function isNextAlike(siblings: readonly EnvironmentViewEntry[], at: number, width: number): boolean {
  const reach = likeness(siblings[at]!, siblings[at + width]!);
  for (let nearer = 1; nearer < width; nearer += 1) {
    if (likeness(siblings[at]!, siblings[at + nearer]!) >= reach) return false;
  }
  return true;
}

function likeness(one: EnvironmentViewEntry, other: EnvironmentViewEntry): number {
  let common = 0;
  for (const part of one.parts) if (other.parts.has(part)) common += 1;
  const all = one.parts.size + other.parts.size - common;
  return all === 0 ? 1 : common / all;
}
