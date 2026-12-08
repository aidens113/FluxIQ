/** "2027-01" in words: "January 2027". */
export function formatMonth(month: string): string {
  const [year, index] = month.split("-").map(Number);
  if (year === undefined || index === undefined || Number.isNaN(year) || Number.isNaN(index)) return month;
  return new Date(Date.UTC(year, index - 1, 1)).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
}
