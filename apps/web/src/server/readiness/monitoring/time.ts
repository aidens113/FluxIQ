export function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}
