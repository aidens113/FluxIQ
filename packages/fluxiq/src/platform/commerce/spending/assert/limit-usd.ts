/** A limit is a positive, finite number of US dollars (a limit of nothing is a removed key, not a limit). */
export function assertLimitUsd(usd: number): number {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) throw new TypeError("A monthly limit must be more than 0 US dollars");
  if (!Number.isSafeInteger(Math.round(usd * 1_000_000))) throw new TypeError("A monthly limit is too large");
  return Math.round(usd * 1_000_000) / 1_000_000;
}
