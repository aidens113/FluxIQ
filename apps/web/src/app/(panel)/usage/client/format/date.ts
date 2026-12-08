/** A date for a person, in their language and zone: "3 Jan 2027". */
export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
