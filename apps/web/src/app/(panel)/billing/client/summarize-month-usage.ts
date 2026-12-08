import type { BillingAccount } from "./types";

/** This month's cloud browser time and the average data stored, from the metered rows. */
export function summarizeMonthUsage(usage: BillingAccount["usage"]): { browserMs: number; storedBytes: number } {
  let browserMs = 0;
  let byteMs = 0;
  for (const row of usage.rows) {
    if (row.meter === "dedicated-environment") browserMs += row.quantity;
    else if (row.meter === "storage") byteMs += row.quantity;
  }
  const elapsed = Math.max(1, usage.toMs - usage.fromMs);
  return { browserMs, storedBytes: byteMs / elapsed };
}
