/** Refuses an empty or padded identifier. */
export function assertIdentifier(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) throw new TypeError(`${what} must be a nonempty string`);
  return value;
}
