/** The UTC month of an instant, `YYYY-MM`. */
export function currentMonth(nowMs: number): string {
  const date = new Date(nowMs);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
