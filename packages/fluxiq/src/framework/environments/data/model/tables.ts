import type { Environment, EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonPrimitive } from "../../../../core/index.ts";
import type { EnvironmentReadData } from "../read/index.ts";
import { environmentCellForModel } from "./cell.ts";
import type { EnvironmentRowTable } from "./table.ts";

/** The column of a left-out row that says which conditions turned it down, by their places from 1. */
const LEFT_OUT_BY = "leftOutByConditions";

/**
 * The rows a read kept and the rows its conditions left out, as the model may
 * read them: every column it is shown, asked for or not, the asked ones first. A
 * hidden, secret or undeclared column is in neither.
 */
export function environmentRowTables(environment: Environment, data: EnvironmentReadData, held: EnvironmentHeldValues): { rows: EnvironmentRowTable; leftOut: EnvironmentRowTable } {
  const shown = data.columns.filter((column) => column.shown).map((column) => column.id);
  const columns = [...new Set([...data.asked, ...shown])];
  const cells = (row: JsonObject): JsonPrimitive[] => columns.map((id) => environmentCellForModel(environment, Object.hasOwn(row, id) ? row[id] : undefined, held));
  const leftOut = data.conditions?.leftOut ?? [];
  return {
    rows: { columns, total: data.rows.length, cells: (index) => cells(data.rows[index]!) },
    leftOut: { columns: [...columns, LEFT_OUT_BY], total: leftOut.length, cells: (index) => [...cells(leftOut[index]!.row), leftOut[index]!.failed.map((place) => place + 1).join(", ")] }
  };
}
