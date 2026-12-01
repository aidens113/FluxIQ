/**
 * A key as the projection compares it: its letters and digits only, lower-cased,
 * so `Attributes`, `ATTRIBUTES` and `attri_butes` all read as `attributes`.
 */
export function environmentKeyName(key: string): string {
  return key.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
