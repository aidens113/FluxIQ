import type { JsonValue } from "../../../core/index.ts";
import { automationStudioProgressDigest } from "./digest.ts";
import { automationStudioRowFieldIsMinted } from "./minted-field.ts";

/**
 * One stored row as progress tells it apart (`./index.ts`): by its own fields,
 * without what a read mints afresh (`./minted-field.ts`), so the same row read
 * again is the row it was and stores nothing new. A row none of whose fields is
 * its own has nothing else to be told apart by, and is digested whole.
 */
export function automationStudioStoredRowDigest(row: JsonValue): string {
  const own = row !== null && typeof row === "object" && !Array.isArray(row) && Object.keys(row).some((field) => !automationStudioRowFieldIsMinted(field));
  return own ? automationStudioProgressDigest(row, automationStudioRowFieldIsMinted) : automationStudioProgressDigest(row);
}
