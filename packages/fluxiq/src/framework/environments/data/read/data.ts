import type { EnvironmentDataCoverage } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentReadColumn } from "./column.ts";

/**
 * One data result as Core holds it: every row, whole, under Core's column ids,
 * with each item node as a row node Core wrote (`environmentRowNode`). No secret
 * value and no ref of a node is anywhere in it.
 */
export type EnvironmentReadData = {
  columns: readonly EnvironmentReadColumn[];
  rows: readonly JsonObject[];
  /** The key of the one record each row keeps its never-shown values in (`environmentCoreRow`). */
  keptId: string;
  /** Absent: the client did not say, as with a bare list of rows. */
  coverage?: EnvironmentDataCoverage;
  list?: { key: string; place?: string };
  /** The ids of the columns the call asked for, in its order. */
  asked: readonly string[];
  /** Names in the call read as another column. Only columns the model is shown. */
  assumptions: readonly { path: string; written: string; column: string; how: "spelling" | "nearest"; score: number }[];
  conditions?: {
    /** In the call's order. `column` is the id of the shown column it tested, when it tested one. */
    tested: readonly { column?: string; keptValues: readonly string[] }[];
    leftOut: readonly { row: JsonObject; failed: readonly number[]; position?: { part: number; item: number }; marks?: readonly { kind: "outside"; said: string; entity?: string }[] }[];
  };
};
