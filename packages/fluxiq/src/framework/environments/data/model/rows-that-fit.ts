import type { JsonPrimitive } from "../../../../core/index.ts";
import { estimateEnvironmentDataTokens } from "./estimate.ts";
import type { EnvironmentRowTable } from "./table.ts";

/**
 * The leading rows of a range that fit `allowance` estimated tokens, in order.
 * The first that does not fit ends them, and nothing is cut inside a row. With
 * `atLeastOne` the first row is shown whatever it takes, so a row asked for is
 * always reachable. `estimatedTokens` is never less than the estimate of the
 * rows written together.
 */
export function environmentRowsThatFit(table: EnvironmentRowTable, range: { startIndex: number; endIndexExclusive: number }, allowance: number, atLeastOne = false): { rows: JsonPrimitive[][]; estimatedTokens: number } {
  const rows: JsonPrimitive[][] = [];
  let estimatedTokens = 0;
  for (let index = range.startIndex; index < range.endIndexExclusive; index += 1) {
    const cells = table.cells(index);
    // One token more than the row alone: its separator.
    const cost = estimateEnvironmentDataTokens(cells) + 1;
    if (estimatedTokens + cost > allowance && !(atLeastOne && rows.length === 0)) break;
    estimatedTokens += cost;
    rows.push(cells);
  }
  return { rows, estimatedTokens };
}
