/** US dollars as whole millionths, so sums of many small calls never drift. */
export function toMicroUsd(usd: number, what: string): number {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) throw new TypeError(`${what} must be a non-negative number of US dollars`);
  const micro = Math.round(usd * 1_000_000);
  if (!Number.isSafeInteger(micro)) throw new TypeError(`${what} is too large`);
  return micro;
}
