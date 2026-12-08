/** This UTC month as `YYYY-MM`, the key the usage routes take. */
export function currentMonthKey(nowMs: number): string {
  const now = new Date(nowMs);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
