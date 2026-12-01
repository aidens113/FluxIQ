import {
  comparePreparedEnvironmentNodeAttributes,
  ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION,
  environmentNodeOverlapOfShared,
  floorEnvironmentNodeSimilarity,
  type PreparedEnvironmentNodeAttribute
} from "../../../../target-matching/attribute-comparison/index.ts";
import type { CandidateColumn } from "./candidate-column.ts";
import { columnMaskOf, columnSizeOf } from "./column-values.ts";

/**
 * A saved value as a column reads it: `id` is its equality key in the column (a
 * number no candidate has when none shares it), `size` how many words,
 * segments, items or asked pairs it holds, `mask` its text's characters.
 */
export type ColumnSavedValue = { value: PreparedEnvironmentNodeAttribute; id: number; size: number; mask: number };

export function columnSavedValue(value: PreparedEnvironmentNodeAttribute, id: number): ColumnSavedValue {
  return { value, id, size: columnSizeOf(value), mask: value.compare === "text" ? columnMaskOf(value.normalized) : 0 };
}

/**
 * The most one candidate of a column could score against a saved value, from a
 * few reads: `exact`, `loose`, `path`, `set`, `pairs` and `bounds` exactly, and
 * `text` exactly except that containment is assumed wherever the shorter text's
 * length and characters allow it.
 */
export function columnCeiling(column: CandidateColumn, savedValue: ColumnSavedValue, position: number): number {
  const value = column.values[position];
  if (!value) return 0;
  const { value: saved, size: savedSize, mask: savedMask } = savedValue;
  const same = column.ids[position] === savedValue.id;
  switch (saved.compare) {
    case "exact":
      return same ? 1 : CALIBRATION.exact.contradicted;
    case "loose":
      return same ? 1 : CALIBRATION.loose.against;
    case "text": {
      if (same) return 1;
      const overlap = environmentNodeOverlapOfShared(sharedCount(saved, value), savedSize, column.sizes[position] ?? 0);
      const contains = mayContain(saved.normalized.length, savedMask, column.lengths[position] ?? 0, column.masks[position] ?? 0);
      return floorEnvironmentNodeSimilarity("text", contains ? Math.max(overlap, CALIBRATION.text.containment) : overlap);
    }
    case "path":
      return same ? 1 : floorEnvironmentNodeSimilarity("path", environmentNodeOverlapOfShared(sharedCount(saved, value), savedSize, column.sizes[position] ?? 0));
    case "set":
      return floorEnvironmentNodeSimilarity("set", environmentNodeOverlapOfShared(sharedCount(saved, value), savedSize, column.sizes[position] ?? 0));
    case "pairs":
      return savedSize ? sharedCount(saved, value) / savedSize : 0;
    default:
      return comparePreparedEnvironmentNodeAttributes(saved, value) ?? 0;
  }
}

/** How many of the saved value's words, segments, items or asked pairs the candidate holds. */
function sharedCount(saved: PreparedEnvironmentNodeAttribute, candidate: PreparedEnvironmentNodeAttribute): number {
  if (saved.compare === "pairs" && candidate.compare === "pairs") return saved.asked.filter(([key, item]) => candidate.held.get(key) === item).length;
  const [left, right] = [tokenSet(saved), tokenSet(candidate)];
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let shared = 0;
  for (const token of smaller) if (larger.has(token)) shared += 1;
  return shared;
}

function tokenSet(value: PreparedEnvironmentNodeAttribute): ReadonlySet<string> {
  switch (value.compare) {
    case "text":
      return value.words;
    case "path":
      return value.segments;
    case "set":
      return value.items;
    default:
      return new Set();
  }
}

/** Whether one text could hold the other: the shorter is no longer, and has no character the longer lacks. */
function mayContain(leftLength: number, leftMask: number, rightLength: number, rightMask: number): boolean {
  return (leftLength <= rightLength && (leftMask & ~rightMask) === 0) || (rightLength <= leftLength && (rightMask & ~leftMask) === 0);
}
