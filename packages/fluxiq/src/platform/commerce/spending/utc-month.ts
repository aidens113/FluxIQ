/** The UTC calendar month of an instant, as `YYYY-MM`. */
export function spendingMonthOf(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new TypeError("Invalid spending clock");
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
