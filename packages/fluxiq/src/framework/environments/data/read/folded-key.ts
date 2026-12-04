/** A key's letters and digits only, lower-cased: the spelling keys are compared by where one that reads alike is the same name. */
export function environmentFoldedKey(key: string): string {
  return key.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
