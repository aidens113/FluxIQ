import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";

/**
 * One `idFrom` value as a key reads it: a canonical string tagged with its type,
 * so that no two values share a spelling; an absent value is the empty string.
 * A map's entries are sorted by name, so their order never matters.
 */
export function canonicalEnvironmentNodeKeyValue(value: EnvironmentNodeAttributeValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "string") return `s:${value}`;
  if (typeof value === "number") return `n:${String(value)}`;
  if (typeof value === "boolean") return `b:${String(value)}`;
  if (Array.isArray(value)) return `l:${JSON.stringify(value)}`;
  const entries = Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `o:${JSON.stringify(entries)}`;
}
