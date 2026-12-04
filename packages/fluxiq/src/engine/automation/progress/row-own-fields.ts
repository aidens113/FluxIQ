import type { JsonValue } from "../../../core/index.ts";
import { automationStudioRowFieldIsMinted } from "./minted-field.ts";

/** A row as its own fields, without what a read mints afresh (`./minted-field.ts`). */
export function automationStudioRowOwnFields(row: unknown): JsonValue {
  if (Array.isArray(row)) return row.map(automationStudioRowOwnFields);
  if (!row || typeof row !== "object") return (row ?? null) as JsonValue;
  const fields: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(row)) if (!automationStudioRowFieldIsMinted(key)) fields[key] = automationStudioRowOwnFields(value);
  return fields;
}
