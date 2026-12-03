import type { EnvironmentNodeIdentityRecord } from "../../../../runtime/environment-nodes/index.ts";
import { environmentSavedNode } from "../saved-node.ts";

/** The identity record a row node holds (`EnvironmentRowNode`), or undefined for any other value, a bare record among them. */
export function environmentRowNodeRecord(value: unknown): EnvironmentNodeIdentityRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === "rowNode" ? environmentSavedNode((value as { rowNode: unknown }).rowNode) : undefined;
}
