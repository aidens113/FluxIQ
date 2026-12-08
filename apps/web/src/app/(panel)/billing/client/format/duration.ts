const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** Cloud browser time in plain words: "12 h 30 min", "45 min", "0 min". */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / MINUTE_MS);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(ms / HOUR_MS);
  const rest = Math.round((ms - hours * HOUR_MS) / MINUTE_MS);
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
