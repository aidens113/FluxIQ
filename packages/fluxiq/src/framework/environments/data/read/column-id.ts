import { AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS } from "@fluxiq/contracts/records";
import { screenAutomationStudioLlmEvidence } from "../../../../runtime/llm/harness/index.ts";

/** Names Core's own evidence and records use for something else, so no column goes by one. */
const RESERVED = ["ref", "attributes", "attrs", "secret"];
/** The longest id a record field may have. The key itself is kept whole, as the column's label. */
const LONGEST = 100;

/**
 * The id a column goes by: its key with everything a record field id cannot
 * hold turned into `_`, or `column_<n>` where nothing readable is left, made
 * different from every id in `taken` and from the names Core reads another way.
 */
export function environmentColumnId(key: string, taken: ReadonlySet<string>, position: number): string {
  const spelled = key.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9_-]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, LONGEST);
  const start = /[A-Za-z0-9]/u.test(spelled) && usable(spelled) ? spelled : `column_${position + 1}`;
  let id = start;
  for (let count = 2; taken.has(id); count += 1) id = `${start.slice(0, LONGEST - 1 - String(count).length)}_${count}`;
  return id;
}

function usable(id: string): boolean {
  if ((AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS.reservedFieldIds as readonly string[]).includes(id)) return false;
  const found = screenAutomationStudioLlmEvidence({ [id]: "" }, RESERVED);
  return !found.deniedKey && !found.secretShaped;
}
