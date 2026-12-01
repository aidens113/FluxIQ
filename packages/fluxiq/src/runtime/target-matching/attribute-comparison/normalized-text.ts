/** Trimmed, inner whitespace collapsed to one space, lower case: the form two texts are compared in. */
export function normalizeEnvironmentNodeText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}
