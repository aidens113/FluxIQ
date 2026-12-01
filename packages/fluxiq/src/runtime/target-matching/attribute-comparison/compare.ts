import type { EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { comparePreparedEnvironmentNodeAttributes } from "./compare-prepared.ts";
import { prepareEnvironmentNodeAttribute } from "./prepared-attribute.ts";

/**
 * How alike one attribute is on a saved environment node and a candidate, by the
 * attribute's declared comparison: 1 is the same, 0 is no evidence either way,
 * and a negative value counts against the candidate. `null` when either side
 * has nothing to compare, which adds nothing.
 *
 * - `exact`: a stable identifier; a different one contradicts.
 * - `loose`: a kind or role; a different one counts against, more mildly.
 * - `text`: normalized equality, then containment, then word overlap; low overlap counts against.
 * - `path`: equality, then overlap of path segments (split at whitespace and `separators`, `/` and `.` by default); low overlap counts against.
 * - `set`: overlap of two lists; low overlap counts against.
 * - `pairs`: share of the saved key/value pairs the candidate carries.
 * - `bounds`: closeness of position and size.
 */
export function compareEnvironmentNodeAttribute(compare: EnvironmentNodeCompare, saved: unknown, candidate: unknown, separators?: string): number | null {
  const left = prepareEnvironmentNodeAttribute(compare, saved, separators);
  const right = prepareEnvironmentNodeAttribute(compare, candidate, separators);
  return left && right ? comparePreparedEnvironmentNodeAttributes(left, right) : null;
}
