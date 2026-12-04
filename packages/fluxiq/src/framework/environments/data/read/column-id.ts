import { createHash } from "node:crypto";
import { AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS } from "@fluxiq/contracts/records";
import { screenAutomationStudioLlmEvidence } from "../../../../runtime/llm/harness/index.ts";
import { ENVIRONMENT_KEPT_ID } from "./kept-id.ts";

/** Names Core's own evidence, records and rows use for something else, so no column goes by one. */
const RESERVED = ["ref", "attributes", "attrs", "secret", "leftOutByConditions", ENVIRONMENT_KEPT_ID];
/** The longest id a record field may have. The key itself is kept whole, as the column's label. */
const LONGEST = 100;
/** How an id this module digested ends. A key spelled so is digested too, so no key's own spelling is ever another key's digested id. */
const DIGESTED = /_x[0-9a-f]{12}$/u;

/**
 * The id a column goes by, from its key alone: never its place among the
 * columns, nor what the others are called, so a step or a dataset that names a
 * column reads the same key's values in every run, whatever came or went beside
 * it.
 *
 * A key that is an id as it stands is its own id. Any other is spelled with
 * everything a record field id cannot hold turned into `_` (`column` where
 * nothing readable is left), and a short digest of the exact key after it: keys
 * spelled alike, cut at the same length, or named as Core names something else
 * are still different ids.
 */
export function environmentColumnId(key: string): string {
  const spelled = key.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9_-]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, LONGEST);
  if (spelled === key && usable(key) && !DIGESTED.test(key)) return key;
  // Written as JSON first, where no two keys read alike, those that are no well-formed text included.
  const digest = `_x${createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 12)}`;
  const id = `${spelled.slice(0, LONGEST - digest.length)}${digest}`;
  return usable(id) && spelled !== "" ? id : `column${digest}`;
}

function usable(id: string): boolean {
  if (!/[A-Za-z0-9]/u.test(id) || (AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS.reservedFieldIds as readonly string[]).includes(id)) return false;
  const found = screenAutomationStudioLlmEvidence({ [id]: "" }, RESERVED);
  return !found.deniedKey && !found.secretShaped;
}
