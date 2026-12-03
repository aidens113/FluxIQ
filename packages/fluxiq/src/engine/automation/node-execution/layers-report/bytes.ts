// The size, in bytes of JSON, of what a dispatch payload reports as `clearedLayers` and `obstruction`.

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/**
 * The bytes of the payload's `clearedLayers` (each entry in turn) and `obstruction`. Measuring stops once the
 * total passes `stopAfter`, so a report far past a bound costs no more to refuse than a report just past it.
 */
export function automationStudioLayersReportBytes(payload: unknown, stopAfter: number): number {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return 0;
  const { clearedLayers, obstruction } = payload as { clearedLayers?: unknown; obstruction?: unknown };
  let bytes = 0;
  if (Array.isArray(clearedLayers)) {
    for (const entry of clearedLayers) {
      bytes += jsonBytes(entry) + 1;
      if (bytes > stopAfter) return bytes;
    }
  }
  return obstruction === undefined ? bytes : bytes + jsonBytes(obstruction);
}
