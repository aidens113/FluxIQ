/** The entries of both lists, each once, in first-seen order. */
export function union(existing: readonly string[], added: readonly string[]): string[] {
  return [...new Set([...existing, ...added])];
}
