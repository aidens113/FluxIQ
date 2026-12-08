const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** `[fromMs, toMs)` of a `YYYY-MM` month in UTC, or null when `month` is not one. */
export function monthRange(month: string): { fromMs: number; toMs: number } | null {
  const match = MONTH.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { fromMs: Date.UTC(year, index, 1), toMs: Date.UTC(year, index + 1, 1) };
}
