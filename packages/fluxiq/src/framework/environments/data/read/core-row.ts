import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentReadColumn } from "./column.ts";
import { environmentCoreCell } from "./core-cell.ts";
import { ENVIRONMENT_KEPT_ID } from "./kept-id.ts";

/**
 * One row as Core keeps it, nothing dropped but secrets and refs: each shown
 * column under its id, a `node` column as the row node Core writes of the node
 * the client sent, and everything the model is never shown (a hidden or
 * undeclared column, whatever a node cell held beside its attributes) in one
 * value under `ENVIRONMENT_KEPT_ID`, each under its own key. That
 * value is neither a saved target nor a row node, so no step can act on
 * it, and a model reads of it only that it is there (`{capturedOnly: true}`, `../../evidence/model-text/`).
 */
export function environmentCoreRow(rules: EnvironmentNodeRules, columns: ReadonlyMap<string, EnvironmentReadColumn>, secretKeys: ReadonlySet<string>, row: Readonly<Record<string, unknown>>): JsonObject {
  const cells: [string, JsonValue][] = [];
  const kept = new Map<string, JsonValue>();
  for (const [key, given] of Object.entries(row)) {
    if (secretKeys.has(key) || given === undefined) continue;
    const column = columns.get(key);
    const value = environmentCoreCell(rules, given as JsonValue);
    if (column?.kind === "value") {
      cells.push([column.id, value]);
    } else if (column?.kind === "node" && isRecord(value) && Object.hasOwn(value, "rowNode")) {
      const { rowNode, ...rest } = value;
      cells.push([column.id, { rowNode: rowNode! }]);
      if (Object.keys(rest).length > 0) kept.set(key, rest);
    } else {
      kept.set(key, value);
    }
  }
  if (kept.size > 0) cells.push([ENVIRONMENT_KEPT_ID, { attributes: Object.fromEntries(kept), capturedOnly: true }]);
  return Object.fromEntries(cells);
}

function isRecord(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
