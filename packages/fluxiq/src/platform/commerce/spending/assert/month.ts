/** Refuses anything but a `YYYY-MM` month. */
export function assertSpendingMonth(month: string): string {
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new TypeError("A spending month is YYYY-MM");
  return month;
}
