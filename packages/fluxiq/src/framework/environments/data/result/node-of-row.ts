import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { environmentRowNodeRecord } from "../../targets/index.ts";

/** The item a row was read from, as the record Core wrote under a `node` column; undefined where the row holds none there. */
export function environmentNodeOfRow(row: JsonObject, field: string): EnvironmentNodeIdentityRecord | undefined {
  return Object.hasOwn(row, field) ? environmentRowNodeRecord(row[field]) : undefined;
}
