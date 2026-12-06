/**
 * Validates a whole-number server setting. `nullable` settings read `0` as
 * null (disabled). Unset gives the fallback; anything invalid throws, naming
 * the setting key and never its value.
 */
export function parseIntegerSetting(name: string, raw: unknown, fallback: number | null, nullable: boolean): number | null {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isSafeInteger(raw) || raw < 0) {
    throw new Error(`${name} must be a non-negative integer.`);
  }
  if (nullable && raw === 0) return null;
  if (!nullable && raw <= 0) throw new Error(`${name} must be a positive integer.`);
  return raw;
}
