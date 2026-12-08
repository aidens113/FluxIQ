/** A record id: its kind, then each identifier encoded, so no identifier can reach into another's prefix. */
export function recordKey(kind: string, ...parts: string[]): string {
  if (parts.some((part) => typeof part !== "string" || part.length === 0 || part.trim() !== part)) throw new TypeError("Spending record identifiers must be nonempty strings");
  return `${kind}/${parts.map(encodeURIComponent).join("/")}`;
}
